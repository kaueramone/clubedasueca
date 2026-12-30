const fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript'),assert=require('node:assert/strict');
function load(file){const box={exports:{},require(){throw Error('unexpected import')}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,box);return box.exports}
async function main(){
    const {operationalPolicy}=load('src/lib/operational-policy.ts');
    for(const state of [undefined,'beta','DEMO','PRE_LICENSE','LICENSED_TEST','PRODUCTION','production','paused','unexpected']) assert.equal(operationalPolicy(state).realMoneyEnabled,false);
    for(const state of ['PRODUCTION','production','paused','unexpected']) assert.equal(operationalPolicy(state).demoCreditsEnabled,false);
    assert.equal(operationalPolicy('beta').demoCreditsEnabled,true);
    const {isAllowedHost}=load('src/lib/allowed-host.ts');
    for(const host of ['clubedasueca.co.mz','www.clubedasueca.co.mz','clubedasueca.vercel.app','localhost:3000']) assert.ok(isAllowedHost(host));
    assert.equal(isAllowedHost('clubedasueca.vercel.app.example'),false);
    for(const host of ['clubedasueca.co.mz.evil.example','evilclubedasueca.pt','other.vercel.app','clubedasueca.pt@evil.example','clubedasueca.pt/path','localhost.evil.example']) assert.equal(isAllowedHost(host),false);
    assert.ok(isAllowedHost('preview-123.vercel.app',['preview-123.vercel.app']));
    const {disabledPaymentProvider}=load('src/features/payments/contract.ts');
    for(const method of Object.values(disabledPaymentProvider)) await assert.rejects(method(),/indisponíveis/);
    const {legalDocuments}=load('src/lib/legal-content.ts');
    for(const slug of ['sobre','termos','privacidade','cookies','jogo-responsavel','prevencao-fraude','regulamento','contactos','seguranca']) assert.ok(legalDocuments[slug]?.sections.length);
    const privacy=JSON.stringify(legalDocuments.privacidade);for(const name of ['Anthropic','Groq','Cloudflare','Resend','Vercel','Supabase']) assert.ok(privacy.includes(name),name);
    assert.match(privacy,/dados e imagens fictícios.*segundo factor.*armazenamento privado.*Google Gemini/);
    assert.match(JSON.stringify(legalDocuments.regulamento),/Suspensão e anulação.*Outro administrador.*quatro jogadores/);
    assert.match(JSON.stringify(legalDocuments['jogo-responsavel']),/últimas 24 horas.*redução é imediata.*aumento exige confirmação/);
    assert.doesNotMatch(JSON.stringify(legalDocuments),/não recebe documentos|não permite enviar documentos|pode exigir um registo de identidade/i);
    console.log('PASS prelicense: operational states, real payment refusal, deceptive hosts, legal routes and provider disclosures');
}
main().catch(e=>{console.error(e);process.exitCode=1});
