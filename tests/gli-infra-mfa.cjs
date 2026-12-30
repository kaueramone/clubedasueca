// Optional rehearsal for gli-infra.cjs --mfa. Receives only a local test
// account. Never export factor data, codes, request bodies or raw errors.
const { createHmac } = require('node:crypto')
const { setTimeout: wait } = require('node:timers/promises')

function check(ok) { if (!ok) throw Error('local second factor') }
async function data(request) {
  const {data,error} = await request
  check(!error)
  return data
}

// Local test authenticator, as in local-mfa.cjs. Retain the seed only in
// memory, separately from the server backup. Use one fresh time step per login.
function authenticator(secret) {
  check(typeof secret==='string' && /^[A-Z2-7]+=*$/.test(secret))
  const bits = Array.from(secret.replace(/=+$/,''), symbol =>
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(symbol).toString(2).padStart(5,'0')).join('')
  const key = Buffer.from(bits.match(/.{8}/g).map(group=>parseInt(group,2)))
  let previous = -1
  return {
    async verify(client, factorId) {
      const remaining = 30000-Date.now()%30000
      if (remaining < 5000) await wait(remaining+500)
      const epoch = Math.floor(Date.now()/30000)
      check(epoch>previous)
      previous=epoch
      const counter=Buffer.alloc(8)
      counter.writeBigUInt64BE(BigInt(epoch))
      const digest=createHmac('sha1',key).update(counter).digest()
      const value=digest.readUInt32BE(digest.at(-1)&15) & 0x7fffffff
      digest.fill(0)
      const code=String(value%1000000).padStart(6,'0')
      await data(client.auth.mfa.challengeAndVerify({factorId,code}))
    },
    clear() { key.fill(0) },
  }
}

async function rights(client,level) {
  const elevated=level==='aal2'
  const assurance=await data(client.auth.mfa.getAuthenticatorAssuranceLevel())
  check(assurance.currentLevel===level)
  check(await data(client.rpc('is_admin'))===elevated)
  const controls=await client.rpc('admin_participation_controls')
  if (elevated) check(!controls.error && controls.data?.length===3)
  else check(controls.error?.code==='42501' && controls.data===null)
  return assurance.nextLevel
}

async function sameFactor(client,id) {
  const {all,totp}=await data(client.auth.mfa.listFactors())
  check(all.length===1 && totp.length===1 && totp[0].status==='verified' && totp[0].id===id)
}

async function signedOut(sql) {
  const [result]=await sql`select
    (select count(*)::int from auth.sessions) sessions,
    (select count(*)::int from auth.mfa_factors where factor_type='totp' and status='verified') factors`
  check(result.sessions===0 && result.factors===1)
}

async function prepare(ctx,client,person) {
  check(ctx.url==='http://127.0.0.1:56741')
  const changed=await ctx.sql`update public.profiles set role='admin'
    where id=${person.id} and role='user' and not is_banned returning id`
  check(changed.length===1)
  await rights(client,'aal1')
  const factor=await data(client.auth.mfa.enroll({factorType:'totp',friendlyName:'Synthetic local recovery'}))
  check(factor.type==='totp' && factor.id)
  const id=factor.id
  const device=authenticator(factor.totp.secret)
  await device.verify(client,id)
  await sameFactor(client,id)
  await rights(client,'aal2')
  return async function verify(restore,session) {
    try {
      check(restore.url==='http://127.0.0.1:56841')
      await sameFactor(session,id)
      check(await rights(session,'aal1')==='aal2')
      await device.verify(session,id)
      await sameFactor(session,id)
      await rights(session,'aal2')
      return {
        type:'totp',sourceEnrolled:1,destinationEnrolled:0,sameVerifiedFactor:true,
        source:{passwordOnlyDenied:true,secondFactorAuthorized:true},
        restored:{passwordOnlyDenied:true,secondFactorRequired:true,freshTimeStep:true,secondFactorAuthorized:true},
      }
    } finally { device.clear() }
  }
}

module.exports={prepare,signedOut}
