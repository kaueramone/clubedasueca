// Fresh, read-only fetch from the configured publishing repository. No checkout,
// history download, mutations, hosted build, new deployment or production secrets.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const {performance} = require('node:perf_hooks')
const remote = 'https://github.com/kaueramone/clubedasueca.git'
const temp = fs.realpathSync(os.tmpdir())
const expected = require('../docs/gli/evidencias/recuperacao-aplicacao.json')
const evidence = '../docs/gli/evidencias/origem-alojada.json'
const start = performance.now()
let stage='inputs'

function verify(r,commit) {
  assert.match(commit,/^[0-9a-f]{40}$/)
  assert.equal(r.productionCommit,commit)
  assert.equal(r.restored.revision,commit)
  assert.equal(r.restored.gitType,'commit')
  assert.equal(r.restored.status,'PASS')
  assert.equal(r.restored.externalAttempts,0)
  assert.equal(expected.status,'PASS')
  assert.deepEqual(r.restored.source,expected.source)
  assert.equal(r.restored.checked.length,17)
  assert.deepEqual(r.restored.checked,expected.checked)
  assert.ok(r.restored.build.staticFiles>0)
  assert.ok(r.totalMs>=r.fetchMs+r.restored.timings.checkedMs-2)
  assert.match(r.tree,/^[0-9a-f]{40}$/)
}

function recover(commit) {
  assert.match(commit,/^[0-9a-f]{40}$/)
  const dir=fs.mkdtempSync(path.join(temp,'sueca-origin-'))
  const env={...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never',GIT_NO_LAZY_FETCH:'1'}
  for(const name of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_OBJECT_DIRECTORY',
    'GIT_COMMON_DIR','GIT_ALTERNATE_OBJECT_DIRECTORIES','SUECA_RESTORE_DIAGNOSTICS','NODE_OPTIONS']) delete env[name]
  const run=(cmd,args,timeout=60000)=>execFileSync(cmd,args,{cwd:dir,env,encoding:'utf8',
    windowsHide:true,stdio:['ignore','pipe','pipe'],timeout}).trim()
  const git=(...args)=>run('git',args)
  try {
    stage='fresh main'
    git('clone','-q','--no-checkout','--no-tags','--depth=1','--single-branch','--branch','main',remote,'.')
    assert.equal(git('rev-parse','HEAD'),commit,'unreviewed origin revision')
    const tree=git('rev-parse','HEAD^{tree}')
    assert.equal(fs.existsSync(path.join(dir,'.git/objects/info/alternates')),false)
    git('fsck','--strict','--no-reflogs','--no-progress')
    const fetchMs=Math.round(performance.now()-start)
    stage='offline rehearsal'
    fs.mkdirSync(path.join(dir,'tests'))
    for(const name of ['gli-app-restore.cjs','gli-app-restore-guard.cjs']){
      // Only run the locally reviewed helpers after confirming their Git identity.
      assert.equal(git('show','HEAD:tests/'+name).replaceAll('\r\n','\n'),
        fs.readFileSync(path.join(__dirname,name),'utf8').replaceAll('\r\n','\n').trim())
      fs.copyFileSync(path.join(__dirname,name),path.join(dir,'tests',name))
    }
    const restored=JSON.parse(run(process.execPath,['tests/gli-app-restore.cjs',commit],420000))
    const result={scope:'GitHub main to disposable local Next server, offline npm cache and synthetic settings',
      productionCommit:commit,tree,fetchMs,totalMs:Math.round(performance.now()-start),restored}
    stage='compare versioned baseline'
    verify(result,commit)
    return result
  }finally{
    assert.equal(path.dirname(fs.realpathSync(dir)),temp)
    assert.match(path.basename(dir),/^sueca-origin-[a-zA-Z0-9]{6}$/)
    assert.ok(!fs.lstatSync(dir).isSymbolicLink())
    fs.rmSync(dir,{recursive:true,maxRetries:5})
  }
}

try {
  const [, , mode, commit]=process.argv
  if (mode==='--fetch' && process.argv.length===4) {
    console.log(JSON.stringify(recover(commit),null,2))
  } else {
    assert.ok(mode==='--verify' && process.argv.length===3)
    const result=require(evidence)
    verify(result,result.productionCommit)
    for (const field of ['status','source','checked','externalAttempts','revision']) {
      const bad=structuredClone(result)
      bad.restored[field]=null
      assert.throws(()=>verify(bad,result.productionCommit))
    }
    console.log('PASS Git recovery evidence, source inventory and 17 offline responses')
  }
} catch (e) {
  console.error('FAIL gli-origin-restore',stage,e.code||e.name)
  process.exitCode=1
}
