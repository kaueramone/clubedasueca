// Read-only by default. --sync changes the wall clock of the entire WSL guest,
// including other local containers. Never use it as an automatic service hook.
const {execFileSync}=require('node:child_process')
const assert=require('node:assert/strict')
const script=String.raw`
import os, sys, time, json, statistics, pathlib, subprocess
if 'microsoft' not in os.uname().release.lower(): raise RuntimeError('WSL guest required')
device = pathlib.Path('/dev/ptp_hyperv').resolve(strict=True)
clock_name = (pathlib.Path('/sys/class/ptp') / device.name / 'clock_name').read_text().strip()
if clock_name != 'hyperv': raise RuntimeError('Local Hyper-V clock not present')
fd = os.open(device, os.O_RDONLY)
clock = ((~fd) << 3) | 3
def read():
    samples=[]
    for i in range(11):
        a=time.time_ns()
        host=time.clock_gettime_ns(clock)
        b=time.time_ns()
        samples.append(((a+b)//2-host,b-a,host))
        time.sleep(0.005)
    delta=statistics.median(s[0] for s in samples)
    spread=max(s[0] for s in samples)-min(s[0] for s in samples)
    return dict(guestMinusHostMs=round(delta/1e6,3),spreadMs=round(spread/1e6,3),
        hostEpochMs=round(samples[-1][2]/1e6),samples=len(samples))
source=pathlib.Path('/sys/devices/system/clocksource/clocksource0')
def current():
    return (source/'current_clocksource').read_text().strip()
def syncing():
    return subprocess.run(['systemctl','is-active','--quiet','systemd-timesyncd'],check=False).returncode == 0
state={'source':current(),'timesyncdActive':syncing()}
before=read()
changed=False
if sys.argv[1]=='sync':
    if before['spreadMs']>25 or abs(before['guestMinusHostMs'])>180000:
        raise RuntimeError('Unstable sample or offset exceeds 180 seconds')
    if not 0 <= before['hostEpochMs']-int(sys.argv[2]) < 10000:
        raise RuntimeError('Hyper-V does not agree with the host')
    preferred='hyperv_clocksource_tsc_page'
    if preferred not in (source/'available_clocksource').read_text().split():
        raise RuntimeError('Hyper-V clocksource unavailable')
    # Runtime settings only. systemd-timesyncd can undo the local PTP correction.
    # Never change Windows, the RTC, an NTP configuration or boot settings.
    if state['timesyncdActive']:
        subprocess.run(['systemctl','stop','systemd-timesyncd'],check=True)
    try:
        if current()!=preferred:
            (source/'current_clocksource').write_text(preferred+'\n')
        if current()!=preferred: raise RuntimeError('Clocksource change failed')
        if abs(read()['guestMinusHostMs'])>10:
            time.clock_settime_ns(time.CLOCK_REALTIME,time.clock_gettime_ns(clock))
            changed=True
    except Exception:
        if current()!=state['source']:
            (source/'current_clocksource').write_text(state['source']+'\n')
        if state['timesyncdActive']:
            subprocess.run(['systemctl','start','systemd-timesyncd'],check=False)
        raise
time.sleep(0.2)
after=read()
os.close(fd)
print(json.dumps(dict(source='Hyper-V PTP',adjustedWallClock=changed,before=before,after=after,
    previous=state,activeClocksource=current(),timesyncdActive=syncing())))
`
function clock(sync=false) {
  assert(process.platform==='win32','Use the Windows Node runtime for the WSL clock check')
  const args=['-d','Ubuntu-24.04']
  if(sync) args.push('--user','root')
  const started=Date.now()
  const data=execFileSync('wsl.exe',[...args,'--exec','python3','-',sync?'sync':'read',String(started)],{
    input:script,encoding:'utf8',windowsHide:true,timeout:15000})
  const result=JSON.parse(data)
  assert(result.after.hostEpochMs>=started && result.after.hostEpochMs<=Date.now()+10,'Host clock check failed')
  return {...result,observedAt:new Date().toISOString()}
}
module.exports={clock}
if(require.main===module) {
  assert(process.argv.length===2 || (process.argv.length===3 && process.argv[2]==='--sync'))
  const check=clock(process.argv[2]==='--sync')
  console.log(JSON.stringify(check,null,2))
  if(Math.abs(check.after.guestMinusHostMs)>1000) process.exitCode=2
}
