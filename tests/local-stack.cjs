const path = require('node:path')
const fs = require('node:fs')
const {spawnSync}=require('node:child_process')
const mode=process.argv[2]
if(!['start','start-mfa','stop'].includes(mode)) throw Error('Expected start, start-mfa or stop')
const cmd = ['bash','-s','--',mode]
if(mode==='stop') {
  const home=process.env.SUECA_LOCAL_DIR
  if(!/^\/tmp\/sueca-gli\.[A-Za-z0-9]{8}$/.test(home)) throw Error('Expected the dedicated SUECA_LOCAL_DIR')
  cmd.push(home)
}
if(process.platform==='win32') cmd.unshift('wsl.exe','-d','Ubuntu-24.04','--exec')
const result=spawnSync(cmd[0],cmd.slice(1),{windowsHide:true,stdio:['pipe','inherit','inherit'],
  input:fs.readFileSync(path.join(__dirname,'local-stack.sh'),'utf8').replaceAll('\r\n','\n')})
process.exitCode=result.status??1
