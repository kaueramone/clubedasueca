// Read-only, opt-in. Sends NTP queries only to the two named public clocks.
// Retain offsets, not addresses, hostnames of devices or local configuration.
'use strict'
const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')
const {clock} = require('./wsl-clock.cjs')
const {probe,instant} = require('./clock-monitor.cjs')
const samples = 5
const thresholdMs = 100 // internal checkpoint, not a laboratory requirement

function readings(raw) {
  const values = Array.from(raw.matchAll(/([+-]\d+[.,]\d+)s\s*$/gmi),m =>
    Math.round(Number(m[1].replace(',','.'))*1e6)/1000)
  assert.equal(values.length,samples,'Incomplete NTP reference')
  assert(values.every(n=>Number.isFinite(n) && Math.abs(n)<=thresholdMs),'NTP offset exceeds internal threshold')
  return {offsetsMs:values,medianMs:[...values].sort((a,b)=>a-b)[2],maxAbsMs:Math.max(...values.map(Math.abs))}
}

function measure() {
  assert.equal(process.platform,'win32')
  const start = Date.now(), elapsed = performance.now()
  const run = (...args) => execFileSync('w32tm.exe',args,{encoding:'utf8',timeout:30000,windowsHide:true})
  const timeSource = run('/query','/source').trim().split(',')[0].toLowerCase()
  assert.equal(timeSource,'time.windows.com','Unexpected Windows time source')
  const references = ['time.windows.com','time.cloudflare.com'].map(name=>({
    name,...readings(run('/stripchart','/computer:'+name,'/samples:'+samples,'/dataonly'))
  }))
  const wsl = probe(clock())
  assert.deepEqual(wsl.alarms,[])
  assert(wsl.maxAbsOffsetMs<=thresholdMs)
  const end = Date.now()
  assert(Math.abs(end-start-(performance.now()-elapsed))<thresholdMs,'Clock changed during measurement')
  return {start:instant(new Date(start).toISOString()),end:instant(new Date(end).toISOString()),
    thresholdMs,timeSource,references,wsl,method:'Windows NTP stripchart and Hyper-V PTP',readOnly:true}
}

if(require.main===module) {
  try {
    if(process.argv[2]==='--test'){
      const input = Array(5).fill('10:20:30, -00,0012345s\r\n')
      assert.equal(readings(input.join('')).medianMs,-1.234)
      assert.throws(()=>readings(input.slice(1).join('')))
      assert.throws(()=>readings(input.join('').replace('-00,0012345','+111.2436964')))
      console.log('PASS reference parser, incomplete sample and excessive drift')
    } else {
      assert.equal(process.argv.length,2)
      console.log(JSON.stringify(measure(),null,2))
    }
  } catch(e) { console.error('Reference check failed',e.name,e.code??'',e.message.split('\n')[0]);process.exitCode=1 }
}
