// Compare offsets in the half-open interval [0, duration). Repeatedly adding
// milliseconds to a fractional performance.now() can create a spurious last tick.
async function scheduled({start,duration,interval,offset,now,at,task}) {
  for(let seq=0;offset<duration;seq++,offset+=interval){
    const t=start+offset
    await at(t)
    await task(seq)
    const elapsed=now()-start
    if(elapsed-offset>interval)offset=elapsed
  }
}
module.exports={scheduled}
