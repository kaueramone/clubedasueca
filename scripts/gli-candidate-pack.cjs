// Generate a read-only offline folder from an explicit allowlist. No logs, bundles or accounts.
'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {createHash}=require('node:crypto')
const {execFileSync}=require('node:child_process')
const assert=require('node:assert/strict')
const docs=path.resolve(__dirname,'../docs/gli')
const output=path.resolve(__dirname,'../output/gli/Clube-da-Sueca-GLI')
const evidence='evidencias/identidade/'
const files=['candidata-identidade.md','contas-avaliacao.md','perguntas-laboratorio.md',
  ...['aplicacao','atualizacao','avaliacao','hora-inicial','hora','publico','reconciliacao-inicial',
    'reconciliacao','recuperacao','validacao'].map(key=>evidence+key+'.json')]
assert.equal(process.argv.length,2)
const dest=output
require('./check-gli-candidate.cjs')
const revision='d3d6be50cbcacb61d713453d5b8092a4f8a9192f'
const git=(...args)=>execFileSync('git',args,{cwd:docs,encoding:'utf8',windowsHide:true}).trim()
const release=JSON.parse(fs.readFileSync(path.join(docs,evidence+'aplicacao.json'),'utf8')).revision
assert.equal(git('diff','--name-only',release,revision,'--','../../src','../../supabase','../../package.json','../../package-lock.json','../../next.config.mjs'),'')
const read=file=>fs.readFileSync(path.join(docs,file),'utf8')
const run=JSON.parse(read(evidence+'hora.json'))
const number=n=>new Intl.NumberFormat('pt-PT').format(n)
const esc=text=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const links={'contas-avaliacao.md':'#contas','perguntas-laboratorio.md':'#ambito'}
const inline=raw=>esc(raw).replace(/\*\*(.+?)\*\*/g,'<b>$1</b>').replace(/\x60([^\x60]+)\x60/g,'<code>$1</code>')
  .replace(/\[([^\]]+)\]\(([^)]+)\)/g,(_,label,file)=>{
    assert(files.includes(file),file)
    return '<a href="'+(links[file]||file)+'">'+label+'</a>'
  })
function render(file){
  let html='',block='',pre=false
  const close=()=>{if(block)html+=block==='table'?'</tbody></table></div>':'</'+block+'>';block=''}
  for(const raw of read(file).split(/\r?\n/)){
    const line=raw.trim()
    if(line.startsWith('\x60\x60\x60')){
      close();html+=pre?'</code></pre>':'<pre><code>';pre=!pre;continue
    }
    if(pre){html+=esc(raw)+'\n';continue}
    if(line.startsWith('|')){
      if(/^\|[- |]+\|$/.test(line))continue
      const tag=block==='table'?'td':'th'
      if(!block){html+='<div class="table"><table><thead>';block='table'}
      html+='<tr>'+line.slice(1,-1).split('|').map(cell=>'<'+tag+'>'+inline(cell.trim())+'</'+tag+'>').join('')+'</tr>'
      if(tag==='th')html+='</thead><tbody>'
      continue
    }
    const list=/^\d+\. /.test(line)?'ol':line.startsWith('- ')?'ul':''
    if(list!==block)close()
    if(!line)continue
    if(list){
      if(!block){html+='<'+list+'>';block=list}
      html+='<li>'+inline(line.replace(/^(?:\d+\.|-) /,''))+'</li>'
    }else if(line.startsWith('## '))html+='<h3>'+inline(line.slice(3))+'</h3>'
    else if(!line.startsWith('# '))html+='<p>'+inline(line)+'</p>'
  }
  close()
  return html
}
const html=`<!doctype html>
<html lang="pt"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Clube da Sueca · Pré-avaliação técnica</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f7f5ef;color:#14352c;font:16px/1.58 system-ui,sans-serif}
main,header>div,nav{max-width:1120px;padding:0 5%;margin:auto}header{color:#fffdf3;background:#103d32;padding:52px 0 42px;border-top:6px solid #d6ad60}
small{font-size:.77rem;letter-spacing:.11em;text-transform:uppercase;font-weight:650}header small{color:#f3ce87}
h1,h2{font-family:Georgia,serif;font-weight:500;line-height:1.13}h1{font-size:clamp(2.4rem,5vw,4rem);margin:.36em 0}h2{font-size:2.1rem}
h3{margin:2em 0 .45em;font-size:1.3rem}a{color:#076450;text-underline-offset:3px}nav{display:flex;gap:12px 26px;flex-wrap:wrap;font-size:.95rem;font-weight:600;padding-block:20px}
section{padding:10px 0 30px;border-top:1px solid #b1bdb5}p,li,td{overflow-wrap:anywhere}li{margin:8px 0}
dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(158px,1fr));gap:18px;margin:32px 0 0}
dd{font:2rem Georgia,serif;margin:3px 0}dt{font-size:.87rem;color:#c5ded5}
.table{overflow:auto;background:white}table{border-collapse:collapse;font-size:.93rem;min-width:560px;width:100%}td,th{padding:13px 15px;text-align:left;vertical-align:top;border-bottom:1px solid #d9e3dd}
td:first-child{width:24%;font-weight:600}th{background:#d9e6de}code{font: .89em Consolas,monospace;background:#e4ece7;overflow-wrap:anywhere}pre{padding:12px;background:#e4ece7;white-space:pre-wrap}
footer{padding:24px 0 60px}a:focus-visible{outline:3px solid #b57e12}
@media print{body{font-size:10pt;background:white}header{padding:10px 0;color:#14352c;background:white}header small,dt{color:#14352c}main,header>div{padding:0}nav{display:none}section:not(:first-child){break-before:page}tr,li,h2,h3{break-inside:avoid}h2,h3{break-after:avoid}.table{overflow:visible}table{min-width:0;font-size:9pt}td,th{padding:6px}}
</style></head>
<body><header><div><small>Clube da Sueca · Moçambique · Ensaio local</small>
<h1>Pré-avaliação técnica</h1>
<p>Créditos fictícios · Material para análise interna · Sem certificação emitida</p>
<dl><div><dt>Mesas simultâneas</dt><dd>${run.boards}</dd></div><div><dt>Partidas concluídas</dt><dd>${run.counter.finished}</dd></div><div><dt>Reconexões recuperadas</dt><dd>${run.counter.handRecovery} / ${run.counter.offlineSeats}</dd></div><div><dt>Entregas de jogadas</dt><dd>${number(run.delivery.matched)}</dd></div></dl>
</div></header>
<nav aria-label="Secções"><a href="#versao">Versão e resultados</a><a href="#contas">Contas de avaliação</a><a href="#ambito">Perguntas à GLI</a><a href="#provas">Evidências</a></nav>
<main><section id="versao"><h2>Versão e resultados</h2>${render(files[0])}</section>
<section id="contas"><h2>Contas de avaliação local</h2>${render(files[1])}</section>
<section id="ambito"><h2>Perguntas para a definição do ensaio</h2>${render(files[2])}</section>
<section id="provas"><h2>Evidências</h2><ul>${files.slice(3).map(f=>'<li><a href="'+f+'">'+path.basename(f)+'</a></li>').join('')}</ul></section>
<footer>Integridade dos ficheiros · <a href="SHA256SUMS.txt">Manifesto SHA-256</a></footer></main></body></html>`
fs.mkdirSync(path.join(dest,evidence),{recursive:true})
const allowed=new Set([...files,'index.html','SHA256SUMS.txt'])
for(const entry of fs.readdirSync(dest,{recursive:true,withFileTypes:true})){
  const file=path.relative(dest,path.join(entry.parentPath,entry.name)).split(path.sep).join('/')
  assert(!entry.isSymbolicLink() && (entry.isDirectory()?evidence.startsWith(file+'/'):allowed.has(file)),file)
}
const manifest=[]
for(const file of [...files,'index.html']) {
  const data=Buffer.from((file==='index.html'?html:read(file)).replaceAll('\r\n','\n'))
  fs.writeFileSync(path.join(dest,file),data)
  manifest.push(createHash('sha256').update(data).digest('hex')+'  '+file)
}
fs.writeFileSync(path.join(dest,'SHA256SUMS.txt'),manifest.sort().join('\n')+'\n')
console.log(dest,manifest.length,'files plus integrity manifest')
