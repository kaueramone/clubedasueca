// Offline pre-submission sample. No credentials, real accounts, wagers or deployed DB.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { withIsolatedPostgres } = require('../tests/isolated-postgres.cjs')

const root = path.join(__dirname, '..')
const sha256 = value => createHash('sha256').update(value).digest('hex')
const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim()
const deck = new Set(['hearts','diamonds','clubs','spades'].flatMap(suit =>
    ['2','3','4','5','6','Q','J','K','7','A'].map(rank => suit + '-' + rank)))

function manifest(gitLf = false) {
    // Explicit allowlist: never package .env, logs, attachments, database dumps or live responses.
    const files = ['package.json','package-lock.json','next.config.mjs','tsconfig.json',
        'postcss.config.js','tailwind.config.ts','supabase/admin_schema.sql','supabase/storage_setup.sql',
        'docs/gli/preflight.sql']
    for (const dir of ['src','public','supabase/migrations','scripts','tests']) {
        for (const f of fs.readdirSync(path.join(root,dir), { recursive: true, withFileTypes: true })) {
            if (!f.isFile() || !/\.(tsx?|m?js|cjs|sh|sql|css|json|jpg|ico|png|svg|ogg)$/i.test(f.name)) continue
            files.push(path.relative(root,path.join(f.parentPath,f.name)).split(path.sep).join('/'))
        }
    }
    return Object.fromEntries(files.sort().map(file => {
        const bytes = fs.readFileSync(path.join(root,file))
        // Separate inventory for a Git checkout with LF endings. The exact
        // pre-run bytes remain the primary inventory and are always retained.
        const data = gitLf && /\.(tsx?|m?js|cjs|sh|sql|css|json|svg)$/i.test(file)
            ? bytes.toString('utf8').replaceAll('\r\n','\n') : bytes
        return [file,sha256(data)]
    }))
}

function hourResults(files) {
    const { names, verifyHour } = require('./check-websocket-hour.cjs')
    verifyHour(files)
    return Object.fromEntries(names.map(name=>'docs/gli/evidencias/websockets/'+name+'.json')
        .map(file=>[file,sha256(fs.readFileSync(path.join(root,file)))]))
}

function assertPermutation(cards) {
    assert(Array.isArray(cards) && cards.length===40 && new Set(cards).size===40 &&
        cards.every(card=>deck.has(card)), 'Permutação inválida')
}

function candidateResults() {
    const names = ['acesso','apoio','atualizacao','baralho','lugares','mesas','movel','pausa','periodo',
        'prazos','propostas','publico','recuperacao','relogio','suspensao','territorio','validacao']
    return Object.fromEntries(names.map(name=>'docs/gli/evidencias/candidata/'+name+'.json')
        .map(file=>[file,sha256(fs.readFileSync(path.join(root,file)))]))
}

function localResults() {
    const names = ['free-motor','free-propostas','free-privacidade','free-realtime','free-completo','free-total',
        'free-prazo','partidas-locais','navegacao-local','restauro-local',
        'relogio-hiperv','relogio-ajustado','relogio-final','relogio-fecho','catalogo-hora','catalogo-final',
        'repeticao-movel','repeticao-turno','movel-motor','movel-propostas','movel-restauro',
        'movel-pilot','movel-hour','movel-recheck','movel-final-falha','movel-conferencia','movel-entregas',
        'movel-bloqueios','movel-privacidade',
        'movel-prazo','partidas-moveis','navegacao-movel','movel-reconciliacao',
        'movel/manifesto','entregas/abertura-frio','entregas/abertura-antes','entregas/abertura-marcador',
        'entregas/abertura-depois','entregas/filtro','entregas/catalogo-anterior','entregas/catalogo-instalado',
        'entregas/piloto','entregas/hora','entregas/reinicio','entregas/navegador','entregas/privacidade',
        'entregas/historico','entregas/reconciliacao','entregas/relogio',
        'entregas/amostra/manifesto','continuidade/acesso','continuidade/agendador','continuidade/apoio',
        'continuidade/aquecido','continuidade/arranque','continuidade/baralho','continuidade/catalogo',
        'continuidade/historico','continuidade/lugares','continuidade/mesas','continuidade/navegador',
        'continuidade/periodo','continuidade/prazos','continuidade/privacidade','continuidade/reconciliacao',
        'continuidade/recuperacao','continuidade/relogio','continuidade/supervisor','continuidade/suspensao',
        'continuidade/territorio','continuidade/resposta','continuidade/mfa']
    return Object.fromEntries(names.map(name=>'docs/gli/evidencias/'+name+'.json')
        .map(file=>[file,sha256(fs.readFileSync(path.join(root,file)))]))
}

async function withSupabaseLoopback(read) {
    const {sql}=require('../tests/local-supabase.cjs').connect()
    try { return await sql.begin('isolation level repeatable read read only',read) }
    finally { await sql.end({timeout:5}) }
}

function verify(directory) {
    assert(directory && process.argv.length===4,'Uso: npm run gli:verify -- <diretório>')
    const dir = path.resolve(directory)
    const report = JSON.parse(fs.readFileSync(path.join(dir,'manifesto.json'),'utf8'))
    assert(report.sample==='baralhos.jsonl' && Number.isSafeInteger(report.count) &&
        report.count>=1 && report.count<=100000,'Manifesto inválido')
    const data = fs.readFileSync(path.join(dir,'baralhos.jsonl'))
    assert.equal(sha256(data),report.sha256,'A amostra diverge do manifesto')
    const lines = data.toString('utf8').split('\n')
    assert.equal(lines.pop(),'','Falta a quebra de linha final')
    assert.equal(lines.length,report.count,'Contagem de baralhos divergente')
    for (const line of lines) assertPermutation(JSON.parse(line))
    // Enumerate from the trusted workspace. Never follow paths supplied in the manifest.
    const files = manifest()
    const changes = [...new Set([...Object.keys(files),...Object.keys(report.files)])]
        .filter(name=>files[name]!==report.files[name])
    const release=report.target==='local-websocket-hour'
    if(changes.length && release && report.gitLf) {
        // Compare one complete byte inventory, never pick individual hashes
        // from the two sets. Reject edits and mixed versions.
        assert.deepEqual(files,report.gitLf,'A cópia difere da versão ensaiada e da versão Git com LF')
        console.log('Inventário Git com LF confirmado. A cópia original de ensaio usa terminações diferentes.')
    } else assert(!changes.length,'Ficheiros alterados, novos ou em falta: '+changes.slice(0,8).join(', '))
    assert(release || ['isolated-local-supabase','isolated-local-postgresql','local-candidate-postgresql'].includes(report.target))
    if(release) assert.deepEqual(hourResults(report.files),report.hour,'As provas WebSocket mudaram desde a recolha')
    if(report.target==='local-candidate-postgresql' || release) {
        assert.deepEqual(candidateResults(),report.evidence,'As provas da candidata mudaram desde a recolha')
    } else if(report.target==='isolated-local-supabase') {
        assert(report.evidence && Object.keys(report.evidence).length>0,'Faltam provas locais')
        assert.deepEqual(localResults(),report.evidence,'As provas locais mudaram desde a recolha')
    }
    console.log(`OK · ${lines.length} baralhos e ${Object.keys(files).length} ficheiros conferem com o manifesto local.`)
}

async function main() {
    if (process.argv[2]==='--verify') return verify(process.argv[3])
    const local=process.argv[2]==='--local-supabase'
    const release=process.argv[2]==='--ws-hour'
    const candidate=process.argv[2]==='--candidate' || release
    const count = Number(process.argv[local || candidate ? 3 : 2] ?? 1000)
    assert(Number.isSafeInteger(count) && count >= 1 && count <= 100000 && process.argv.length <= (local || candidate ? 4 : 3),
        'Uso: npm run gli:evidence -- [--candidate | --local-supabase | --ws-hour] [número de baralhos entre 1 e 100000]')
    const files = manifest()
    const hour=release ? hourResults(files) : undefined
    const evidence = local ? localResults() : candidate ? candidateResults() : undefined
    const base = path.join(root,'output','gli')
    fs.mkdirSync(base,{ recursive: true })
    const dir = fs.mkdtempSync(path.join(base,'amostra-'))
    const sample = 'baralhos.jsonl'
    const digest = createHash('sha256')
    const database=local || release ? withSupabaseLoopback : withIsolatedPostgres
    const db = await database(async sql => {
        const [engine] = await sql`select version() as postgres, extversion as pgcrypto,
            pg_get_functiondef('private.secure_sueca_deck()'::regprocedure) as definition
            from pg_extension where extname='pgcrypto' and extnamespace='extensions'::regnamespace`
        assert(engine?.pgcrypto && engine.definition.includes('extensions.gen_random_bytes'), 'pgcrypto nativo obrigatório')
        const fd = fs.openSync(path.join(dir,sample),'wx')
        try {
            for(let start=0; start<count; start+=500) {
                const size = Math.min(count-start,500)
                const rows = await sql`select private.secure_sueca_deck() as cards from generate_series(1,${size}::integer)`
                assert.equal(rows.length,size)
                for(const {cards} of rows) {
                    assertPermutation(cards)
                    const line = JSON.stringify(cards)+'\n'
                    fs.writeFileSync(fd,line)
                    digest.update(line)
                }
            }
        } finally { fs.closeSync(fd) }
        return { postgres:engine.postgres, pgcrypto:engine.pgcrypto, functionSha256:sha256(engine.definition) }
    })
    const hash = digest.digest('hex')
    assert.equal(sha256(fs.readFileSync(path.join(dir,sample))),hash)
    assert.deepEqual(manifest(),files,'A versão mudou durante a recolha. Repita o ensaio.')
    if(local) assert.deepEqual(localResults(),evidence,'A evidência mudou durante a recolha.')
    if(candidate) assert.deepEqual(candidateResults(),evidence,'A evidência mudou durante a recolha.')
    if(release) assert.deepEqual(hourResults(files),hour,'A prova WebSocket mudou durante a recolha.')
    const report = {
        status:'AMOSTRA LOCAL · NÃO CERTIFICADO', generatedAt:new Date().toISOString(),
        gitBase:git(['rev-parse','HEAD']), modifiedInputs:!!git(['status','--porcelain','--','src','public','supabase/migrations','scripts','tests',...Object.keys(files).filter(x=>!/^(src|public|supabase\/migrations|scripts|tests)\//.test(x))]),
        node:process.version, platform:process.platform, arch:process.arch, cpu:os.cpus()[0]?.model, ...db,
        function:'private.secure_sueca_deck()', format:'UTF-8 JSON Lines, LF, 40 cartas em ordem de distribuição, trunfo na 10.ª',
        target:release ? 'local-websocket-hour' : local ? 'isolated-local-supabase' : candidate ? 'local-candidate-postgresql' : 'isolated-local-postgresql',
        count, sample, sha256:hash, files, evidence, hour, gitLf:release ? manifest(true) : undefined,
    }
    // A missing manifest marks an incomplete collection.
    fs.writeFileSync(path.join(dir,'manifesto.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
    console.log(JSON.stringify({directory:path.relative(root,dir),...report,files:Object.keys(files).length,gitLf:undefined},null,2))
}

main().catch(error=>{console.error(error.message);process.exitCode=1})
