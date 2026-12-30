// Public objects only. Pass the approved manifest on stdin, never in argv or
// a tracked file. No database or API key. Both the archive and restore are in RAM.
const assert=require('node:assert/strict')
const crypto=require('node:crypto')
const {gzipSync,gunzipSync}=require('node:zlib')
const fs=require('node:fs')
const MB=1024*1024
const sha=b=>crypto.createHash('sha256').update(b).digest('hex')
const allowed=new Set(['banners','avatars'])
const keys=o=>Object.keys(o).sort().join(',')
function check(list) {
  assert.ok(Array.isArray(list) && list.length>0 && list.length<=16)
  const paths=new Set()
  let budget=0
  for(const entry of list){
    assert.equal(keys(entry),'bucket,etag,name,size')
    const {bucket,name,etag,size}=entry
    assert.ok(allowed.has(bucket))
    assert.ok(typeof name==='string' && name.length<=220 &&
      name.split('/').every(part=>/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(part)))
    assert.match(etag,/^[a-f0-9]{32}$/)
    assert.ok(Number.isInteger(size) && size>0 && size<=5*MB)
    budget+=size
    const key=bucket+'/'+name
    assert.ok(!paths.has(key))
    paths.add(key)
  }
  assert.ok(budget<=10*MB)
  return budget
}
async function download(ref,item) {
  const {name,bucket,size,etag}=item
  const url='https://'+ref+'.supabase.co/storage/v1/object/public/'+bucket+'/'+name
  const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(20000),headers:{'accept-encoding':'identity'}})
  assert.ok(r.status===200 && r.headers.get('content-type')?.startsWith('image/'))
  assert.equal(r.headers.get('etag')?.replace(/^"|"$/g,''),etag)
  const bytes=Buffer.alloc(size)
  let written=0
  for await (const chunk of r.body) {
    assert.ok(written+chunk.length<=size)
    bytes.set(chunk,written)
    written+=chunk.length
  }
  assert.equal(written,size)
  return bytes
}
function unpack(packed,payloadHash,size) {
  const buffer=gunzipSync(packed,{maxOutputLength:size})
  assert.equal(buffer.length,size)
  assert.equal(sha(buffer),payloadHash)
  return buffer
}
async function rehearsal(list,read) {
  const total=check(list)
  const archive=[]
  const index=[]
  const byBucket={avatars:0,banners:0}
  const time=Date.now()
  for (const item of list) {
    const bytes=await read(item)
    assert.equal(bytes.length,item.size)
    archive.push(gzipSync(bytes,{level:1}))
    index.push(sha(bytes))
    bytes.fill(0)
  }
  const offlineStart=Date.now()
  // The verifier works only from the archive, the inventory and the digests.
  assert.throws(()=>unpack(archive[0].subarray(0,-8),index[0],list[0].size))
  const restored=new Map()
  for (const [i,item] of list.entries()){
    const buffer=unpack(archive[i],index[i],item.size)
    restored.set(item.bucket+'/'+item.name,buffer)
    byBucket[item.bucket]++
  }
  assert.equal(restored.size,list.length)
  for(const [i,item] of list.entries()){
    const bytes=restored.get(item.bucket+'/'+item.name)
    assert.equal(sha(bytes),index[i])
    bytes.fill(0)
    archive[i].fill(0)
  }
  return {at:new Date().toISOString(),target:'public storage, volatile local copy',objects:restored.size,
    byBucket,bytes:total,matchedSourceEtags:list.length,matchedRestoredDigests:list.length,
    truncatedRejected:true,totalMs:Date.now()-time,offlineRestoreMs:Date.now()-offlineStart,
    retainedBytesOnDisk:0,privateReads:0,providerWrites:0}
}
function verify(r) {
  assert.equal(r.target,'public storage, volatile local copy')
  assert.ok(r.bytes>0 && r.bytes<=10*MB)
  assert.ok(r.objects>0 && r.objects<=16)
  assert.equal(r.objects,r.byBucket.avatars+r.byBucket.banners)
  assert.equal(r.objects,r.matchedRestoredDigests)
  assert.equal(r.objects,r.matchedSourceEtags)
  assert.equal(r.truncatedRejected,true)
  for(const k of ['retainedBytesOnDisk','privateReads','providerWrites'])assert.equal(r[k],0)
}
async function main() {
  const args=process.argv.slice(2)
  if (args.length===2 && args[0]==='--live') {
    assert.match(args[1],/^[a-z]{20}$/)
    const input=fs.readFileSync(0,'utf8')
    assert.ok(input.length<6400)
    const report=await rehearsal(JSON.parse(input),item=>download(args[1],item))
    verify(report)
    console.log(JSON.stringify(report,null,2))
    return
  }
  if(args.length===1 && args[0]==='--verify') {
    verify(require('../docs/gli/evidencias/ficheiros-publicos.json'))
  } else assert.equal(args.length,0)
  const item={bucket:'banners',name:'mock/fixture.webp',etag:'0'.repeat(32),size:1200}
  for(const invalid of [{name:'../a'},{name:'%2e%2e/a'},{name:'//x'},{bucket:'private'},
    {size:0},{size:6*MB},{etag:'invalid'},{token:'invalid'}]){
    assert.throws(()=>check([{...item,...invalid}]))
  }
  assert.throws(()=>check([item,item]))
  assert.throws(()=>check([1,2,3].map(n=>({...item,name:String(n),size:4*MB}))))
  const fixture=await rehearsal([item],i=>Promise.resolve(Buffer.alloc(i.size,7)))
  verify(fixture)
  assert.throws(()=>verify({...fixture,privateReads:1}))
  assert.throws(()=>verify({...fixture,matchedRestoredDigests:0}))
  assert.throws(()=>unpack(gzipSync(Buffer.from('a')),sha('b'),1))
  console.log('PASS public storage boundaries, volume, recovery and corrupt archive controls')
}
main().catch(e=>{console.error('FAIL gli-storage-public',e.code??e.name,e.stack?.match(/gli-storage-public\.cjs:(\d+)/)?.[1]??'');process.exitCode=1})
