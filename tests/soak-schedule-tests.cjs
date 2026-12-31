const assert=require('node:assert/strict')
const {scheduled}=require('./soak-schedule.cjs')
async function test(){
  const start=51765.00002200001
  let legacy=0
  for(let t=start;t<start+3600000;t+=15000)legacy++
  assert.equal(legacy,241)
  for(const initial of [start,0,50000.1,31234.3,1e6+0.12]) {
    const calls=[]
    let t
    await scheduled({start:initial,duration:3600000,interval:15000,offset:0,now:()=>t,
      at:async target=>{t=target},task:async seq=>{calls.push(t);assert.equal(seq,calls.length-1)}})
    assert.deepEqual(calls,Array.from({length:240},(_,n)=>initial+n*15000))
  }
  let t
  const delayed=[]
  await scheduled({start:100.5,duration:50000,interval:15000,offset:1000,now:()=>t,
    at:async target=>{t=target},task:async seq=>{delayed.push(t);if(!seq)t+=20000}})
  assert.deepEqual(delayed,[1100.5,36100.5])
  console.log('PASS fractional start reproduces 241 ticks, offset schedule yields 240, slow task cannot trigger a burst')
}
test().catch(error=>{console.error(error);process.exitCode=1})
