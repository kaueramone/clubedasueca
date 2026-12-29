// Local alarm receiver. Stop only the probe process we spawned, never the WSL
// guest or its clock services. No changes to the system clock or system logs.
'use strict'
const {spawn,execFileSync}=require('node:child_process')
const {once}=require('node:events')
const {setTimeout:sleep}=require('node:timers/promises')
const os=require('node:os')
const path=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
const {limits,probe,instant}=require('./clock-monitor.cjs')
const {clock}=require('./wsl-clock.cjs')
const at=()=>instant(new Date().toISOString())
function checkRecord(records){
  let state='OK'
  for(const [index,r] of records.entries()){
    assert.equal(r.sequence,index+1)
    assert.deepEqual(r.when,instant(r.when.utc))
    assert.equal(r.previous,state)
    if(r.reason==='NO_PROBE') {
      assert(r.waitedMs>=limits.freshnessMs)
      assert.equal(r.state,'ALARM')
    } else {
      assert.equal(r.reason,'VALID_PROBE')
      assert.equal(r.state,state==='ALARM'?'RECOVERING':'OK')
      assert(r.absMs>=0 && r.absMs<=limits.offsetMs)
    }
    state=r.state
  }
  return state
}
function receiver(file){
  // A new receiver must see the acknowledged transition before accepting data.
  const read=()=>fs.readFileSync(file,'utf8').trim().split('\n').filter(Boolean).map(r=>JSON.parse(r))
  return {
    receive(event){
      const records=read()
      const record={sequence:records.length+1,when:at(),previous:checkRecord(records),...event}
      checkRecord([...records,record])
      fs.appendFileSync(file,JSON.stringify(record)+'\n',{flush:true})
      assert.deepEqual(read().at(-1),record)
      return record
    },read
  }
}
function sample(){
  const result=probe(clock(false))
  assert.deepEqual(result.alarms,[])
  return result.maxAbsOffsetMs
}
async function run(){
  assert.equal(limits.cleanReadingsToRecover,2)
  const tmp=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'sueca-supervisor-'))
  const journal=path.join(tmp,'alerts.jsonl')
  fs.writeFileSync(journal,'',{flag:'wx',mode:0o600})
  let child
  try{
    const inbox=receiver(journal)
    const started=performance.now()
    const launch=()=>spawn(process.execPath,[__filename,'--probe'],{windowsHide:true,stdio:['ignore','pipe','ignore']})
    child=launch()
    const [line]=await Promise.race([once(require('node:readline').createInterface({input:child.stdout}),'line'),
      once(child,'exit').then(()=>{throw Error('Probe not available')})])
    const baseline=JSON.parse(line)
    const last=performance.now()
    inbox.receive({state:'OK',reason:'VALID_PROBE',absMs:baseline.absMs})
    const done=once(child,'exit')
    assert(child.kill())
    await done
    child=null
    // Monitor monotonic elapsed time, not the clock that is being monitored.
    const ms=()=>performance.now()-last
    while(ms()<=limits.freshnessMs)await sleep(Math.min(250,Math.ceil(limits.freshnessMs+1-ms())))
    assert(ms()<limits.freshnessMs+2000)
    const alarm=inbox.receive({state:'ALARM',reason:'NO_PROBE',waitedMs:Math.floor(ms())})
    // Re-open the durable log in a separate process, not in the original receiver.
    const state=execFileSync(process.execPath,[__filename,'--read-state'],{windowsHide:true,
      encoding:'utf8',input:fs.readFileSync(journal),timeout:5000})
    assert.equal(state.trim(),alarm.state)
    const reopened=receiver(journal)
    for (const state of ['RECOVERING','OK']){
      const point=JSON.parse(execFileSync(process.execPath,[__filename,'--once'],{encoding:'utf8',windowsHide:true,timeout:20000}))
      reopened.receive({state,reason:'VALID_PROBE',absMs:point.absMs})
      if(state==='RECOVERING')await sleep(limits.periodSeconds*1000)
    }
    const records=reopened.read()
    assert.equal(checkRecord(records),'OK')
    assert.throws(()=>checkRecord(records.slice(1)))
    assert.throws(()=>checkRecord([...records,records.at(-1)]))
    return {measuredAt:new Date().toISOString(),target:'local-windows-wsl',elapsedMs:Math.round(performance.now()-started),
      expectedIncidents:1,probeTerminated:true,acknowledgedOnDisk:true,reopenedState:state.trim(),records,
      adjustedClock:false,externalDelivery:false,independentUTC:false,machineRestart:false}
  }finally{
    if(child && child.exitCode===null && child.signalCode===null)child.kill()
    fs.unlinkSync(journal)
    fs.rmdirSync(tmp)
  }
}
if(process.argv[2]==='--read-state'){
  console.log(checkRecord(fs.readFileSync(0,'utf8').trim().split('\n').map(r=>JSON.parse(r))))
}else if(['--probe','--once'].includes(process.argv[2])){
  const send=()=>console.log(JSON.stringify({absMs:sample()}))
  send()
  if(process.argv[2]==='--probe')setInterval(send,limits.periodSeconds*1000)
}else if(require.main===module){
  run().then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error('FAIL',e.name,e.code);process.exitCode=1})
}
