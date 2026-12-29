// Run the load in another process. A synchronous PTP read must not delay
// WebSocket delivery or the simulated client timers. No clock adjustments.
const {spawn}=require('node:child_process')
const {once}=require('node:events')
const {clock}=require('./wsl-clock.cjs')
const {series,databaseHour,limits}=require('./clock-monitor.cjs')
const path=require('node:path')
async function main() {
  const values=[]
  function sample() {
    try {values.push(clock(false))}
    catch {values.push(null)}
    const status=series(values,Date.now())
    if(status.readings.at(-1).alarms.length)
      console.error('Clock alarm at sample',values.length,status.readings.at(-1).alarms.join(','))
    else if(status.transitions.at(-1)?.sample===values.length)
      console.error('Clock state',status.lastState)
    return status
  }
  if(sample().incidents)throw Error('Local clock control unavailable before start')
  if(!(limits?.periodSeconds===15))throw Error('Unexpected monitoring period')
  const child=spawn(process.execPath,[path.join(__dirname,'mobile-soak.cjs'),'hour'],{
    stdio:['ignore','pipe','inherit'],windowsHide:true})
  const timer=setInterval(sample,limits.periodSeconds*1000)
  const data=[]
  child.stdout.on('data',chunk=>data.push(chunk))
  let code
  try { [code]=await once(child,'close') } finally {clearInterval(timer)}
  const last=values.at(-1)?.observedAt
  if(!last || Date.now()-Date.parse(last)>1000)sample()
  const run=JSON.parse(Buffer.concat(data).toString('utf8'))
  const ptp=series(values,Date.now()), postgres=databaseHour(run)
  const ok=code===0 && ptp.incidents===0 && !postgres.alarms.length
  const monitor={status:ok?'OK_LOCAL':'ALARM',independentUtcVerified:false,
    restartPersistenceVerified:false,limits,ptp,postgres}
  console.log(JSON.stringify({...run,monitor},null,2))
  if(!ok)process.exitCode=code||2
}
main().catch(e=>{console.error('Observed hour failed',e.name);process.exitCode=1})
