'use strict'
const assert = require('node:assert/strict')
const { instant, probe, series, databaseHour, readInput } = require('./clock-monitor.cjs')

// All readings below are synthetic. Do not start WSL, call a time provider or
// change the process timezone to test calendar boundaries.
const origin = Date.parse('2026-12-31T21:59:55.000Z')
const source = 'hyperv_clocksource_tsc_page'
function sample(seconds=0) {
  const at = origin+seconds*1000
  const point = delta => ({samples:11,hostEpochMs:at-delta,guestMinusHostMs:-0.003,spreadMs:0.004})
  return {
    observedAt:new Date(at).toISOString(),source:'Hyper-V PTP',adjustedWallClock:false,
    previous:{source,timesyncdActive:false},activeClocksource:source,timesyncdActive:false,
    before:point(260),after:point(10),
  }
}
function expectAlarm(change,code) {
  const reading = sample()
  change(reading)
  assert.ok(probe(reading).alarms.includes(code),code)
}
for (const [utc,maputo] of [
  ['2026-12-31T21:59:59.999999Z','2026-12-31T23:59:59.999999+02:00'],
  ['2026-12-31T22:00:00.000001Z','2027-01-01T00:00:00.000001+02:00'],
  ['2024-02-28T22:00:00Z','2024-02-29T00:00:00+02:00'],
  ['2024-02-29T23:00:00.2Z','2024-03-01T01:00:00.2+02:00'],
  ['2026-06-30T22:30:10.004Z','2026-07-01T00:30:10.004+02:00'],
]) assert.deepEqual(instant(utc),{utc,maputo})
for (const invalid of ['2026-02-29T12:00:00Z','2026-04-31T10:00:00Z','2026-12-31T24:00:00Z',
  '2026-12-31T23:59:59','2026-12-31T23:59:59+02:00','2026-12-31T23:59:59.1234567Z','',null,42]) {
  assert.throws(()=>instant(invalid),/INVALID_UTC/)
}
assert.deepEqual(probe(sample()).alarms,[])
for (const sign of [-1,1]) {
  const edge = sample()
  edge.after.guestMinusHostMs = sign*1000
  assert.deepEqual(probe(edge).alarms,[])
  expectAlarm(r=>{r.after.guestMinusHostMs=sign*1000.001},'OFFSET')
}
expectAlarm(r=>{r.before.guestMinusHostMs=108892},'OFFSET')
expectAlarm(r=>{r.source='unexpected'},'REFERENCE_MISMATCH')
expectAlarm(r=>{r.previous.source='tsc'},'CLOCKSOURCE_MISMATCH')
expectAlarm(r=>{r.activeClocksource='unknown'},'CLOCKSOURCE_MISMATCH')
expectAlarm(r=>{r.timesyncdActive=true},'SYNC_STATE_MISMATCH')
expectAlarm(r=>{delete r.previous},'SYNC_STATE_MISMATCH')
expectAlarm(r=>{r.adjustedWallClock=true},'READ_ONLY_UNCONFIRMED')
expectAlarm(r=>{r.after.spreadMs=25.001},'SPREAD')
expectAlarm(r=>{r.before.spreadMs=-1},'INVALID_PAIRS')
expectAlarm(r=>{r.before.samples=10},'INVALID_PAIRS')
expectAlarm(r=>{r.after.guestMinusHostMs='0'},'INVALID_PAIRS')
expectAlarm(r=>{r.after.guestMinusHostMs=Number.NaN},'INVALID_PAIRS')
expectAlarm(r=>{r.before=null},'INVALID_PAIRS')
expectAlarm(r=>{r.before.hostEpochMs=r.after.hostEpochMs},'HOST_NOT_ADVANCING')
expectAlarm(r=>{r.observedAt=sample(2).observedAt},'HOST_TIMESTAMP_MISMATCH')
expectAlarm(r=>{r.observedAt='invalid'},'INVALID_TIMESTAMP')

for (const text of ['', '[]', '{}', 'null', 'truncated text', '{"token":"synthetic-private-value"}']) {
  const result = readInput(text,origin)
  assert.equal(result.status,'ALARM')
  assert.ok(!JSON.stringify(result).includes('synthetic-private-value'))
}
const fresh = readInput(JSON.stringify(sample()),origin)
assert.equal(fresh.status,'OK_LOCAL')
assert.equal(fresh.ptp.readings[0].reference,'Hyper-V PTP')
assert.equal(fresh.ptp.readings[0].activeClocksource,source)
assert.equal(fresh.ptp.readings[0].timesyncdActive,false)
assert.equal(fresh.independentUtcVerified,false)
assert.equal(fresh.restartPersistenceVerified,false)
assert.ok(series([sample()],origin+30001).readings[0].alarms.includes('STALE'))
assert.ok(series([sample(2)],origin).readings[0].alarms.includes('FUTURE'))
assert.ok(series([sample(),sample(31)],origin+31000).readings[1].alarms.includes('GAP'))
const replay = series([sample(),sample()],origin).readings[1].alarms
assert.ok(replay.includes('HOST_REPLAY') && replay.includes('NON_MONOTONIC'))
const interrupted = readInput(JSON.stringify([sample(),null,sample(10),sample(15)]),origin+15000)
assert.deepEqual(interrupted.ptp.transitions,[{sample:2,state:'ALARM'},{sample:3,state:'RECOVERING'},{sample:4,state:'OK'}])
assert.equal(interrupted.ptp.incidents,1)
assert.equal(interrupted.status,'ALARM','recovery must preserve the earlier incident')
assert.equal(series([null,sample(),null,sample(5)],origin+5000).lastState,'RECOVERING')

function hour() {
  return {
    target:'local-supabase',requestedMinutes:60,totalMs:3600000,
    startedAt:sample().observedAt,endedAt:sample(3600).observedAt,
    observations:Array.from({length:240},(_,n)=>({s:n*15,rttMs:4,offsetMs:-2})),
  }
}
const healthy = databaseHour(hour())
assert.deepEqual(healthy.alarms,[])
assert.equal(healthy.maxOffsetWithMarginMs,5)
for (const [change,code] of [
  [h=>{h.observations[20].offsetMs=-1001},'DATABASE_OFFSET'],
  [h=>{h.observations[20].rttMs=2000},'DATABASE_UNCERTAINTY'],
  [h=>{h.observations[15].rttMs=-1},'INVALID_SAMPLE'],
  [h=>{h.observations[15].s=h.observations[14].s},'CADENCE'],
  [h=>{h.observations.splice(100,1)},'SAMPLE_COUNT'],
  [h=>{h.totalMs+=1001},'WALL_CLOCK_JUMP'],
  [h=>{h.startedAt='ambiguous'},'INVALID_RUN_TIMES'],
  [h=>{h.target='wrong'},'RUN_MISMATCH'],
]) {
  const data = hour()
  change(data)
  assert.ok(databaseHour(data).alarms.includes(code),code)
}
assert.ok(databaseHour(null).alarms.includes('SAMPLE_COUNT'))
console.log('PASS clock monitor: UTC and Maputo, source, skew, outage, recovery, gaps and timing uncertainty')
