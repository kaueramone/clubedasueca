// Local review copy. No workspace source, log, credential or database dump is copied.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { inventory, verify } = require('./gli-kit-check.cjs')
const root = path.join(__dirname,'..')
const docs = path.join(root,'docs/gli')
const source = path.join(docs,'evidencias/candidata')
const release = path.join(docs,'evidencias/websockets')
const sample = path.join(release,'amostra')
const read = file=>fs.readFileSync(file,'utf8')
const escape = s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const inline = s=>escape(s).replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/\*\*(.+?)\*\*/g,'<b>$1</b>')
  .replace(/\x60([^\x60]+)\x60/g,'<code>$1</code>')

// Small reader for the two fixed local markdown documents, with no external links.
function document(file) {
  let table = false
  let html = ''
  for (const raw of read(path.join(docs,file)).split(/\r?\n/)) {
    if (raw.startsWith('|')) {
      if (/^\|[- |]+$/.test(raw)) continue
      const tag = table ? 'td' : 'th'
      if(!table) html += '<div class="scroll"><table>'
      table = true
      html += '<tr>'+raw.slice(1,-1).split('|').map(v=>`<${tag}>${inline(v.trim())}</${tag}>`).join('')+'</tr>'
      continue
    }
    if(table) html += '</table></div>'
    table = false
    if(!raw.trim() || raw.startsWith('# ')) continue
    if(raw.startsWith('## ')) html += '<h3>'+inline(raw.slice(3))+'</h3>'
    else html += '<p>'+inline(raw.replace(/^- /,'• '))+'</p>'
  }
  return html+(table?'</table></div>':'')
}

const hourTitles = {
  hora:'Hora completa por WebSockets', versao:'Ficheiros antes da carga', catalogo:'Catálogo SQL local',
  relogio:'Relógio após a carga', prazo:'Turno automático', privacidade:'Notificações privadas',
  navegador:'Quatro sessões em Chromium', historico:'Reconstituição de partidas', reconciliacao:'Reconciliação final',
  publico:'Páginas públicas', validacao:'Lint, tipos e testes',
}
const titles = {
  atualizacao:'Instalação limpa e actualização',pausa:'Pausa e quarta entrada',mesas:'Mesas e pesquisa',propostas:'Aceitação de propostas',
  lugares:'Disputa pelo último lugar',prazos:'Turno e convite',movel:'Resposta perdida e chat',
  baralho:'Distribuição e falha do gerador',acesso:'Elegibilidade e identidade',apoio:'Denúncias e reatribuição',
  periodo:'Reconciliação por período',recuperacao:'Cópia física e restauro',relogio:'Relógio do Hyper-V',
  publico:'Páginas públicas em Chromium',validacao:'Validações e avisos',
  suspensao:'Experiência de suspensão',territorio:'Experiência territorial',
}
function page(dir,m) {
  const data = file=>JSON.parse(read(path.join(dir,'dados',file+'.json')))
  const u=data('atualizacao'), p=data('pausa'), t=data('mesas'), a=data('propostas'), b=data('publico')
  const h=data('ws-hora'), l=data('ws-reconciliacao'), browser=data('ws-navegador')
  const num=n=>n.toLocaleString('pt-PT')
  const links=(group,prefix='')=>Object.entries(group).map(([key,title])=>
    `<li><a href="dados/${prefix}${key}.json">${title}</a></li>`).join('')
  const rows=[
    ['atualizacao',`${u.preserved.rows} registos preservados em ${u.preserved.tables} tabelas. A estrutura coincide com a instalação limpa. ${u.ledger.moves} jogadas, ${u.ledger.receipts} recibos, ${u.ledger.mismatches} divergências.`],
    ['pausa',`${p.balancesChecked} saldos conferidos. A pausa em espera liberta o lugar. Se a partida já começou, o mecanismo automático permanece activo.`],
    ['mesas',`${t.playerCount} jogadores, ${t.waiting} anfitriões à espera e ${t.seekers} em pesquisa. ${t.totals.finished} partidas terminadas e ${t.totals.receipts} recibos.`],
    ['propostas',`${a.audit.decisions} decisões e ${a.duplicateAccepts} confirmações repetidas. ${a.audit.inconsistent_seats} lugares inconsistentes.`],
    ['movel','Seis respostas perdidas após a gravação. Com a mesma chave permaneceu uma só mensagem. Uma chave nova pode criar outra mensagem.'],
    ['publico',`${b.paths.length} páginas públicas em dois tamanhos. ${b.errors} erros de página. Compilação temporária com tipos de letra do sistema.`],
  ]
  return `<!doctype html><html lang="pt-MZ"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Clube da Sueca · Ensaio local</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#173c35;background:#f6f5ee;font:16px/1.6 system-ui,sans-serif}
header{background:#103d32;color:#fff9e8;padding:3rem 0 2rem}main,.box{width:min(980px,91vw);margin:auto}
small{font-size:.77rem;letter-spacing:.13em;text-transform:uppercase;font-weight:700;color:#e3c682}
h1,h2{font:normal clamp(2.1rem,5vw,3.8rem)/1.07 Georgia,serif;letter-spacing:-.03em;margin:1.1rem 0}
h2{font-size:2.1rem}h3{margin:1.7rem 0 .4rem}p{margin:.65rem 0;max-width:83ch}
nav,.marks{display:flex;flex-wrap:wrap;gap:.7rem 1.2rem;margin-top:1.6rem}
a{color:#116356;text-underline-offset:4px}nav a{color:#fff9e8}section{padding:1.7rem 0;border-bottom:1px solid #c6d3ca}
.marks{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:1px;background:#ccd8d1;border:1px solid #ccd8d1}
.marks div{background:white;padding:1.1rem}.marks b{display:block;font:normal 2.3rem Georgia,serif}
.scroll{overflow:auto}table{border-collapse:collapse;font-size:.94rem;width:100%;margin:1rem 0;text-align:left;background:#fff}
td,th{padding:.8rem;border-bottom:1px solid #dce5de;vertical-align:top}th{background:#dfe9df}td:first-child{min-width:9rem}
aside{padding:1rem 1.25rem;background:#fff2cf;border-left:4px solid #a17223;margin:1.4rem 0}
ul{padding-left:1.3rem;columns:2;column-width:17rem}li{break-inside:avoid;padding:.15rem}code{overflow-wrap:anywhere}
footer{padding:1.5rem 0 4rem;color:#455f54;font-size:.9rem}
@media print{body{background:white;font-size:10pt}header{color:#103d32;background:white;padding:0}small{color:#103d32}nav{display:none}
section{break-before:page;border:0}section:first-child{break-before:auto}tr,aside,p{break-inside:avoid}h2,h3{break-after:avoid}
.scroll{overflow:visible}table{font-size:8pt}td,th{padding:5px}a{color:inherit;text-decoration:none}ul{columns:2}}
</style></head>
<body><header><div class="box"><small>Clube da Sueca · Moçambique &nbsp; / &nbsp; Uso interno</small>
<h1>Ensaio de pré-avaliação</h1><p>Demonstração com créditos fictícios. A candidata aguarda definição de âmbito e avaliação independente. Sem certificação ou autorização para lançamento.</p>
<nav><a href="#provas">Resultados</a><a href="#sala">Sessão assistida</a><a href="#questoes">Questões à GLI</a><a href="#decisoes">Pendências</a><a href="#dados">Ficheiros</a></nav></div></header>
<main><section id="provas"><h2>O que foi verificado</h2>
<p>Recolha de ${escape(m.generatedAt)} · Supabase local · Dados sintéticos</p>
<div class="marks"><div><b>${h.boards}</b>mesas durante 1 h</div><div><b>${h.counts.finished}</b>partidas completas</div><div><b>${num(h.delivery.matched)}</b>entregas confirmadas</div><div><b>${h.counter.handRecovery}</b>reconexões recuperadas</div></div>
<p><a href="dados/ws-hora.json">Prova por WebSockets</a> · ${h.peakSockets} sessões em simultâneo, ${num(h.counts.cards)} jogadas e ${num(h.counter.tableSent)} mensagens de mesa. Houve ainda mensagens privadas e comunitárias. O pico medido foi de ${h.combined.peakPerSecond} mensagens por segundo.</p>
<p>O ensaio registou ${h.delivery.missing} entregas em falta e ${h.delivery.duplicate} duplicadas. O teste de navegador utilizou ${browser.contexts} sessões. Incluindo as duas partidas adicionais de controlo, foram reconciliados ${l.receipts} recibos em ${l.finished} partidas. Diferença de ${l.totals.difference} créditos.</p>
<p><a href="dados/ws-validacao.json">Qualidade do código</a> · Sem erros ou avisos do ESLint. A verificação de tipos e os testes da aplicação passaram.</p>
<aside><b>Limites da prova</b><p>Os perfis de rede móvel foram simulados. A prova limita-se a esta instalação local. A sessão assistida com cinco perfis continua por realizar.</p></aside>
<h3>Provas da revisão anterior</h3>
<div class="marks"><div><b>${u.applied.length}</b>migrações aplicadas</div><div><b>${p.controlsAfter}</b>controlos da base</div><div><b>${t.tables}</b>mesas em jogo</div><div><b>${t.unexpectedErrors}</b>erros no ensaio SQL</div></div>
<div class="scroll"><table><tr><th>Prova</th><th>Resultado local</th></tr>
${rows.map(([key,text])=>`<tr><td><a href="dados/${key}.json">${titles[key]}</a></td><td>${escape(text)}</td></tr>`).join('')}</table></div>
<p>As experiências de suspensão e de território correram em bases descartáveis. As respectivas regras aguardam aprovação. A amostra de baralhos permite verificar o formato e as cartas. A avaliação estatística independente está em aberto.</p>
</section><section id="sala"><h2>Sessão assistida</h2>${document('ensaio-assistido.md')}</section>
<section id="questoes"><h2>O que confirmar com o laboratório</h2>${document('perguntas-laboratorio.md')}</section>
<section id="decisoes"><h2>Decisões e responsáveis</h2>${document('decisoes.md')}</section>
<section id="dados"><h2>Ficheiros de trabalho</h2><p>Extraia a pasta inteira e execute <code>node verificar.cjs</code> com Node 24. Para comparar uma referência recebida separadamente, acrescente o SHA-256 do inventário como argumento. A verificação interna detecta alterações relativas ao inventário e não autentica a autoria.</p>
<h3>Revisão por WebSockets</h3><ul>${links(hourTitles,'ws-')}
<li><a href="dados/manifesto.json">Manifesto da candidata</a></li><li><a href="dados/baralhos.jsonl">Amostra de ${m.count} baralhos</a></li><li><a href="inventario.json">Inventário do pacote</a></li></ul>
<h3>Revisão anterior</h3><ul>${links(titles)}</ul>
<p>Este pacote contém provas e referências. A conferência dos ${Object.keys(m.files).length} ficheiros de origem é feita na cópia de trabalho com <code>npm run gli:verify -- docs/gli/evidencias/websockets/amostra</code>.</p></section>
<footer>Clube da Sueca · Revisão local · <a href="#">Voltar ao início</a></footer></main></body></html>`
}

function main() {
  execFileSync(process.execPath,[path.join(__dirname,'gli-evidence.cjs'),'--verify',sample],
    {cwd:root,windowsHide:true,stdio:'inherit'})
  const out=path.join(root,'output/gli')
  fs.mkdirSync(out,{recursive:true})
  const dir=fs.mkdtempSync(path.join(out,'consulta-'))
  const dest=path.join(dir,'dados')
  fs.mkdirSync(dest)
  for(const name of Object.keys(titles)) fs.copyFileSync(path.join(source,name+'.json'),path.join(dest,name+'.json'))
  for(const name of Object.keys(hourTitles)) fs.copyFileSync(path.join(release,name+'.json'),path.join(dest,'ws-'+name+'.json'))
  for(const name of ['baralhos.jsonl','manifesto.json']) fs.copyFileSync(path.join(sample,name),path.join(dest,name))
  fs.copyFileSync(path.join(__dirname,'gli-kit-check.cjs'),path.join(dir,'verificar.cjs'))
  fs.writeFileSync(path.join(dir,'index.html'),page(dir,JSON.parse(read(path.join(dest,'manifesto.json')))))
  fs.writeFileSync(path.join(dir,'inventario.json'),JSON.stringify(inventory(dir),null,2)+'\n')
  console.log(JSON.stringify({directory:path.relative(root,dir),...verify(dir)},null,2))
}
main()
