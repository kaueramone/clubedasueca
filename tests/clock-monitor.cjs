// Read-only consumer of saved evidence or JSON on stdin. No WSL, database,
// network, child process, clock adjustment or environment credentials.
'use strict'
const fs = require('node:fs')
const path = require('node:path')

const limits = Object.freeze({
  offsetMs: 1000, spreadMs: 25, pairs: 11, freshnessMs: 30000,
  periodSeconds: 15, maxJitterSeconds: 7.5, cleanReadingsToRecover: 2,
})
const source = 'hyperv_clocksource_tsc_page'
const formatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Maputo', calendar: 'iso8601', numberingSystem: 'latn',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset',
})

// Keep PostgreSQL's sub-millisecond digits as text. Never accept a timezone
// inferred from the machine or a date that Date.parse silently normalises.
function instant(utc) {
  const parsed = typeof utc === 'string' && /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d{1,6})?Z$/.exec(utc)
  const ms = parsed && Date.parse(utc)
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0,19) !== parsed[1]) {
    throw Error('INVALID_UTC')
  }
  const parts = Object.fromEntries(formatter.formatToParts(ms).map(p=>[p.type,p.value]))
  const offset = parts.timeZoneName.replace(/^GMT/,'')
  const date = [parts.year,parts.month,parts.day].join('-')
  const time = [parts.hour,parts.minute,parts.second].join(':')
  const maputo = date+'T'+time+(parsed[2] || '')+offset
  if (Date.parse(maputo)!==ms || !/^[+-]\d\d:\d\d$/.test(offset)) throw Error('INVALID_MAPUTO')
  return {utc,maputo}
}

function probe(input) {
  if (!input || typeof input!=='object' || Array.isArray(input)) return {alarms:['NO_PROBE']}
  const alarms = new Set()
  let observed
  try { observed = instant(input.observedAt) } catch { alarms.add('INVALID_TIMESTAMP') }
  if (input.source!=='Hyper-V PTP') alarms.add('REFERENCE_MISMATCH')
  if (input.previous?.source!==source || input.activeClocksource!==source) alarms.add('CLOCKSOURCE_MISMATCH')
  if (input.previous?.timesyncdActive!==false || input.timesyncdActive!==false) alarms.add('SYNC_STATE_MISMATCH')
  if (input.adjustedWallClock!==false) alarms.add('READ_ONLY_UNCONFIRMED')
  const points = [input.before,input.after]
  for (const point of points) {
    if (!point || point.samples!==limits.pairs || !Number.isSafeInteger(point.hostEpochMs) ||
        point.hostEpochMs<=0 || !Number.isFinite(point.guestMinusHostMs) ||
        !Number.isFinite(point.spreadMs) || point.spreadMs<0) alarms.add('INVALID_PAIRS')
    if (Number.isFinite(point?.guestMinusHostMs) && Math.abs(point.guestMinusHostMs)>limits.offsetMs) alarms.add('OFFSET')
    if (Number.isFinite(point?.spreadMs) && point.spreadMs>limits.spreadMs) alarms.add('SPREAD')
  }
  const result = {
    observed,
    reference:input.source==='Hyper-V PTP' ? input.source : null,
    activeClocksource:input.activeClocksource===source ? source : null,
    timesyncdActive:typeof input.timesyncdActive==='boolean' ? input.timesyncdActive : null,
  }
  if (!alarms.has('INVALID_PAIRS')) {
    result.maxAbsOffsetMs = Math.max(...points.map(p=>Math.abs(p.guestMinusHostMs)))
    result.maxSpreadMs = Math.max(...points.map(p=>p.spreadMs))
    if (input.after.hostEpochMs<=input.before.hostEpochMs) alarms.add('HOST_NOT_ADVANCING')
    const age = observed && Date.parse(observed.utc)-input.after.hostEpochMs
    if (observed && (age< -10 || age>limits.offsetMs)) alarms.add('HOST_TIMESTAMP_MISMATCH')
  }
  return {...result,alarms:[...alarms]}
}

// A recovered series still fails the run. Never hide an earlier outage behind
// a final healthy measurement. Historical files are isolated spot checks.
function series(values,nowMs) {
  const live = nowMs!==undefined
  if (!Array.isArray(values) || !values.length) values = [null]
  const readings = values.map(probe)
  let lastTime, lastHost, state = 'OK', clean = 0, incidents = 0
  const transitions = []
  for (const [i,reading] of readings.entries()) {
    if (reading.observed) {
      const time = Date.parse(reading.observed.utc)
      if (time<=lastTime) reading.alarms.push('NON_MONOTONIC')
      if (live && time-lastTime>limits.freshnessMs) reading.alarms.push('GAP')
      if (live && (time>nowMs+limits.offsetMs || !Number.isFinite(nowMs))) reading.alarms.push('FUTURE')
      if (live && i===readings.length-1 && nowMs-time>limits.freshnessMs) reading.alarms.push('STALE')
      lastTime = time
    }
    if (reading.maxAbsOffsetMs!==undefined) {
      if (values[i].before.hostEpochMs<=lastHost) reading.alarms.push('HOST_REPLAY')
      lastHost = values[i].after.hostEpochMs
    }
    const old = state
    if (reading.alarms.length) {
      if (state==='OK') incidents++
      state = 'ALARM'
      clean = 0
    } else if (state!=='OK') {
      state = ++clean>=limits.cleanReadingsToRecover ? 'OK' : 'RECOVERING'
    }
    if (state!==old) transitions.push({sample:i+1,state})
  }
  return {mode:live?'supplied-series':'historical-spot-checks',readings,incidents,transitions,lastState:state}
}

// s is elapsed since the live phase, not since the beginning of setup.
// The archived file does not establish a UTC timestamp for each individual row.
function databaseHour(data) {
  const alarms = new Set()
  const rows = Array.isArray(data?.observations) ? data.observations : []
  const expected = 3600/limits.periodSeconds
  if (data?.target!=='local-supabase' || data?.requestedMinutes!==60) alarms.add('RUN_MISMATCH')
  if (rows.length!==expected) alarms.add('SAMPLE_COUNT')
  let start, end, wallMinusElapsedMs
  try {
    start = instant(data?.startedAt)
    end = instant(data?.endedAt)
    const duration = Date.parse(end.utc)-Date.parse(start.utc)
    if (!Number.isFinite(data.totalMs) || data.totalMs<3600000 || duration<=0) throw Error()
    wallMinusElapsedMs = Math.round((duration-data.totalMs)*1000)/1000
    if (Math.abs(wallMinusElapsedMs)>limits.offsetMs) alarms.add('WALL_CLOCK_JUMP')
  } catch { alarms.add('INVALID_RUN_TIMES') }
  let valid = 0, maxAbsOffsetMs = 0, maxRttMs = 0, maxOffsetWithMarginMs = 0
  let previous = -1
  for (const [i,row] of rows.entries()) {
    if (!Number.isFinite(row?.s) || row.s<0 || !Number.isFinite(row?.offsetMs) ||
        !Number.isFinite(row?.rttMs) || row.rttMs<0) {
      alarms.add('INVALID_SAMPLE')
      continue
    }
    if (row.s<=previous || Math.abs(row.s-i*limits.periodSeconds)>limits.maxJitterSeconds) alarms.add('CADENCE')
    previous = row.s
    valid++
    const absolute = Math.abs(row.offsetMs)
    // Unknown request/response asymmetry plus millisecond timestamp rounding.
    const withMargin = absolute+row.rttMs/2+1
    if (absolute>limits.offsetMs) alarms.add('DATABASE_OFFSET')
    else if (withMargin>limits.offsetMs) alarms.add('DATABASE_UNCERTAINTY')
    maxAbsOffsetMs = Math.max(maxAbsOffsetMs,absolute)
    maxRttMs = Math.max(maxRttMs,row.rttMs)
    maxOffsetWithMarginMs = Math.max(maxOffsetWithMarginMs,withMargin)
  }
  return {start,end,wallMinusElapsedMs,expected,valid,alarms:[...alarms],
    ...(valid ? {maxAbsOffsetMs,maxRttMs,maxOffsetWithMarginMs} : {})}
}

function report(ptp,postgres) {
  return {
    status:ptp.incidents || postgres?.alarms.length ? 'ALARM' : 'OK_LOCAL',
    independentUtcVerified:false,restartPersistenceVerified:false,limits,ptp,postgres,
  }
}

function readInput(text,nowMs=Date.now()) {
  let input
  try { input = JSON.parse(text.replace(/^\uFEFF/,'')) } catch { input = null }
  return report(series(Array.isArray(input) ? input : [input],nowMs))
}

function archive() {
  function read(name) {
    try { return JSON.parse(fs.readFileSync(path.join(__dirname,'../docs/gli/evidencias',name+'.json'),'utf8')) }
    catch { return null }
  }
  return report(series(['relogio-ajustado','relogio-final','relogio-fecho'].map(read)),
    databaseHour(read('movel-hour')))
}

if (require.main===module) {
  const args = process.argv.slice(2)
  if (args.length>1 || (args.length && args[0]!=='--stdin')) {
    console.error('Usage: node tests/clock-monitor.cjs [--stdin]')
    process.exitCode = 1
  } else {
    try {
      const result = args.length ? readInput(process.stdin.isTTY ? '' : fs.readFileSync(0,'utf8')) : archive()
      console.log(JSON.stringify(result,null,2))
      if (result.status==='ALARM') process.exitCode = 2
    } catch {
      console.log(JSON.stringify({status:'ALARM',alarms:['INPUT_UNAVAILABLE']}))
      process.exitCode = 2
    }
  }
}
module.exports = {limits,instant,probe,series,databaseHour,readInput,archive}
