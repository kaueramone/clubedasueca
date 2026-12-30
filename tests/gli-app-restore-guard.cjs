// Preloaded in disposable npm, build and Next processes, including workers.
// Only their own local listener may be reached. No resolver or proxy is needed.
const net = require('node:net')
const dns = require('node:dns')
const fs = require('node:fs')
const path = require('node:path')
const original = net.Socket.prototype.connect
function deny(reason) {
  fs.appendFileSync(path.join(__dirname, 'blocked'), reason + '\n')
  throw new Error('Offline application recovery')
}
net.Socket.prototype.connect = function (...args) {
  const [addr, host] = Array.isArray(args[0]) ? args[0] : args
  const name = typeof addr === 'object' ? addr.host : host
  const port = typeof addr === 'object' ? addr.port : addr
  if (name !== '127.0.0.1' || String(port) !== process.env.RESTORE_PORT || !port) deny(name === '127.0.0.1' ? 'wrong port' : 'TCP')
  return original.apply(this, args)
}
for (const api of [dns, dns.promises]) {
  for (const key of Object.keys(api)) {
    if (!/^(resolve|reverse|lookup)/.test(key)) continue
    const fn = api[key]
    api[key] = function (name,...args) {
      if (key === 'lookup' && name === '127.0.0.1') return fn.call(this,name,...args)
      deny('DNS ' + key)
    }
  }
}
require('node:module').syncBuiltinESMExports()
