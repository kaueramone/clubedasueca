// Only for freshly issued synthetic accounts on the dedicated GoTrue instance.
// The caller receives the upgraded SDK session. Never export the factor.
const {createHmac} = require('node:crypto')
const {setTimeout: wait} = require('node:timers/promises')
const api = 'http://127.0.0.1:56741'

function check(ok) {
  if (!ok) throw Error('Local MFA precondition failed')
}

async function data(request) {
  const {error, data} = await request
  if (error) throw Error('Local MFA request failed (' + (Number(error.status) || 0) + ')')
  return data
}

async function currentCode(secret) {
  check(typeof secret === 'string' && /^[A-Z2-7]+=*$/.test(secret))
  const remaining = 30000 - Date.now() % 30000
  if (remaining < 2000) await wait(remaining + 200)
  const bits = Array.from(secret.replace(/=+$/, ''), c =>
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('')
  const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)))
  const digest = createHmac('sha1', key).update(counter).digest()
  key.fill(0)
  const value = digest.readUInt32BE(digest.at(-1) & 15) & 0x7fffffff
  digest.fill(0)
  return String(value % 1000000).padStart(6, '0')
}

async function upgradeLogin(client, session) {
  check(client.supabaseUrl === api && client.auth.url === api + '/auth/v1')
  check(session?.user?.id && session.access_token && session.refresh_token &&
    /^local-\d{3}@example\.invalid$/.test(session.user.email))
  const {auth} = client
  const initial = (await data(auth.getSession())).session
  check(initial?.user.id === session.user.id && initial.access_token === session.access_token &&
    initial.refresh_token === session.refresh_token)
  const {user} = await data(auth.getUser(session.access_token))
  check(user.id === session.user.id && user.email === session.user.email && !user.factors?.length)
  check((await data(auth.mfa.getAuthenticatorAssuranceLevel())).currentLevel === 'aal1')
  const factor = await data(auth.mfa.enroll({
    factorType:'totp',friendlyName:'Clube da Sueca',issuer:'Clube da Sueca',
  }))
  check(factor.type === 'totp' && factor.id)
  const verified = await data(auth.mfa.challengeAndVerify({
    factorId:factor.id,code:await currentCode(factor.totp.secret),
  }))
  const upgraded = (await data(auth.getSession())).session
  check(upgraded.user.id === user.id && upgraded.access_token === verified.access_token &&
    upgraded.refresh_token === verified.refresh_token && upgraded.access_token !== session.access_token)
  check((await data(auth.mfa.getAuthenticatorAssuranceLevel())).currentLevel === 'aal2')
  const owner = (await data(auth.getUser(upgraded.access_token))).user
  check(owner.id === user.id && owner.factors.some(f => f.id === factor.id &&
    f.factor_type === 'totp' && f.status === 'verified'))
  return upgraded
}

module.exports = {upgradeLogin,currentCode}
