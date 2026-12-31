const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { PGlite } = require('@electric-sql/pglite');
let client, service, model, checks = 0, mfa, reader, front, back, extractionError, extracted;
const check = (ok, message) => { assert.ok(ok, message); checks++; };
function load(file) {
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const box = { exports: {}, URL, Response, File, FormData, Blob, Intl, Date, Uint8Array, crypto, Buffer,
    process: { env: { VERCEL_URL: 'fixture.invalid', VERCEL_PROJECT_PRODUCTION_URL: '127.0.0.1' } },
    require(name) {
      if (name === '@/lib/allowed-host') return load('src/lib/allowed-host.ts');
      if (name === 'sharp') return sharp;
      if (name === '@/lib/extract-identity-document') return {
        identityReaderEnabled: () => reader,
        extractIdentityDocument: async () => { if (!reader) throw Error('Disabled'); if (extractionError) throw new Error(extractionError); return extracted; },
      };
      if (name === '@/lib/identity-document') return model;
      if (name === '@/lib/supabase/server') return { createClient: async () => client };
      if (name === '@/lib/admin-mfa') return { hasAdminMfa: async () => mfa };
      if (name === '@/lib/supabase/service') return { createServiceClient: () => service };
      throw new Error('Unexpected import: ' + name);
    } };
  vm.runInNewContext(source, box); return box.exports;
}
model = load('src/lib/identity-document.ts');
const route = load('src/app/api/profile/identity/route.ts');
const uid = n => `10000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const site = 'https://fixture.invalid';
const endpoint = site + '/api/profile/identity';
const valid = { full_name: 'UTILIZADOR DE TESTE', document_number: 'TESTE00001', birth_date: '1990-01-01', expiry_date: '2099-12-31', country: 'MOZ', document_type: 'id', photo_present: true };
function fixture({ anonymous = false, guest = false, banned = false, admin = false, previous = null, uploadFail = -1, writeFail = false, aal2 = true, auto = false, accounts = [], matchFailure = false } = {}) {
  const calls = []; let uploads = 0; extracted = valid; extractionError = ''; mfa = aal2; reader = auto;
  client = {
    auth: { getUser: async () => ({ data: { user: anonymous ? null : { id: uid(1), is_anonymous: guest } } }) },
    from(table) {
      return { select: (columns, options) => {
        if (table === 'profile_identity_documents' && columns === 'full_name') {
          let rows = accounts;
          const query = {
            eq(key, value) { rows = rows.filter(row => row[key] === value); return query; },
            neq(key, value) { rows = rows.filter(row => row[key] !== value); return query; },
            order() { return query; },
            async limit(limit) {
              calls.push(['accountMatch', rows.length, options?.count, limit]);
              if (matchFailure) return { error: { message: 'Sensitive failure detail' } };
              return { count: rows.length, data: rows.slice(0, limit).map(({ full_name }) => ({ full_name })) };
            },
          };
          return query;
        }
        return { eq: () => ({
          single: async () => ({ data: { role: admin ? 'admin' : 'user', is_banned: banned, full_name: valid.full_name, birth_date: valid.birth_date } }),
          maybeSingle: async () => ({ data: table === 'profile_identity_documents' ? previous : null }),
        }) };
      } };
    },
    rpc: async (name, args) => { calls.push([name, args]); return { data: name === 'identity_credit_status' ? 'Pendente' : null }; },
  };
  service = { rpc: async () => ({data:true,error:null}), storage: { from: () => ({
    upload: async (path, photo) => { calls.push(['upload', path, photo]); return { error: uploads++ === uploadFail ? {} : null }; },
    remove: async paths => { calls.push(['remove', paths]); return { error: null }; },
    createSignedUrl: async (path, age) => { calls.push(['sign', path, age]); return { data: { signedUrl: 'https://example.invalid/' + path } }; },
  }) }, from() {
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: previous, error: null }) };
    const write = row => {
      calls.push(['write', row]);
      const result = {
        eq: (key, value) => { calls.push(['eq', key, value]); return result; }, select: () => result,
        maybeSingle: async () => ({ data: writeFail ? null : row, error: writeFail ? { code: '23505' } : null }),
      };
      return result;
    };
    return { ...query, insert: write, update: write };
  } };
  return calls;
}
function request({ fields = {}, consent = reader ? model.GEMINI_CONSENT_VERSION : model.BI_CONSENT_VERSION, origin = site, revision = '', photo = front, reverse = back } = {}) {
  const form = new FormData();
  form.set('front', new File([photo], 'front.jpg', { type: 'image/jpeg' }));
  if (reverse) form.set('back', new File([reverse], 'back.jpg', { type: 'image/jpeg' }));
  for (const [k,v] of Object.entries({ ...valid, ...fields })) form.set(k, String(v));
  form.set('consent', consent); if (revision) form.set('revision', revision);
  return new Request(endpoint, { method: 'POST', headers: { origin }, body: form });
}
function patch(body = {}, origin = site) {
  return new Request(endpoint, { method: 'PATCH', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ userId: uid(2), revision: uid(9), reason: 'confirmed', ...body }) });
}
function record(id) {
  const revision = crypto.randomUUID();
  return { ...valid, revision, review_status: 'pending', user_id: id, front_path: id + '/' + revision + '/front.jpg', back_path: id + '/' + revision + '/back.jpg' };
}
async function main() {
  const image = (background, width = 400) => sharp({ create: { width, height: 300, channels: 3, background } }).withMetadata().jpeg().toBuffer();
  front = await image('red'); back = await image('blue');
  check(model.identityNamesMatch('João da Silva Santos', 'Santos João Silva'), 'name accents order and connectors tolerated');
  check(!model.identityNamesMatch('João da Silva Santos', 'João Silva'), 'missing surname rejected');
  check(model.isAdult('2008-10-13','2026-10-13') && !model.isAdult('2008-10-14','2026-10-13'), 'exact eighteenth birthday');
  for (const type of ['id','passport','citizen_card','residence_permit']) check(model.validateIdentityFields({...valid, country:'PRT',document_type:type}).document_type===type,'international document type accepted');
  for (const date of ['2026-02-30', '2026-13-01', '2026-00-20', '', '2026-1-1']) check(!model.isCalendarDate(date), 'strict date rejects ' + date);
  check(model.isCalendarDate('2024-02-29'), 'leap date accepted');
  check(model.mozambiqueToday(new Date('2026-10-12T22:01:00Z')) === '2026-10-13', 'Maputo midnight boundary');
  check(model.validateIdentityFields({ ...valid, expiry_date: '2026-10-13' }, '2026-10-13').expiry_date === '2026-10-13', 'expiry day inclusive');
  for (const bad of [{ expiry_date: '2026-10-12' }, { expiry_date: '' }, { birth_date: '2026-10-14' }, { country: 'PT' }, { document_type: 'driving_license' }, { photo_present: false }, { birth_date: '2010-01-01' }, { full_name: '<script>' }, { document_number: '' }]) {
    assert.throws(() => model.validateIdentityFields({ ...valid, ...bad }, '2026-10-13')); checks++;
  }
  for (const method of ['POST', 'PATCH']) {
    const calls = fixture({ anonymous: true });
    for (const [url, host, origin, status] of [
      ['https://localhost:3000', 'clubedasueca.co.mz', 'https://clubedasueca.co.mz', 401],
      ['http://localhost:3000', '127.0.0.1:3000', 'http://127.0.0.1:3000', 401],
      ['https://localhost:3000', 'clubedasueca.co.mz', 'https://localhost:3000', 403],
      [site, 'fixture.invalid', 'https://clubedasueca.co.mz', 403],
      [site, 'fixture.invalid', 'https://fixture.invalid:444', 403],
      [site, 'fixture.invalid', 'http://fixture.invalid', 403],
      [site, 'unknown.invalid', 'https://unknown.invalid', 403],
      [site, 'fixture.invalid', 'null', 403],
      [site, 'fixture.invalid', '', 403],
    ]) {
      const headers = { host, 'x-forwarded-host': 'clubedasueca.co.mz' };
      if (origin) headers.origin = origin;
      const result = await route[method](new Request(url + '/api/profile/identity', { method, headers }));
      check(result.status === status && !calls.length, method + ' same origin via proxy');
    }
  }
  for (const options of [{ anonymous: true }, { guest: true }, { banned: true }, { aal2: false }]) {
    const calls = fixture(options);
    const expected = options.aal2 === false || options.banned ? 403 : 401;
    check((await route.POST(request())).status === expected, 'unauthorized write denied');
    check((await route.GET(new Request(endpoint))).status === expected, 'unauthorized read denied');
    check((await route.PATCH(patch())).status === expected, 'unauthorized review denied');
    check(calls.length === 0, 'no storage side effects');
  }
  for (const options of [{ origin: 'https://attacker.invalid' }, { consent: '' }, { consent: model.GEMINI_CONSENT_VERSION },
    { photo: new Uint8Array([255,216,255,...new Uint8Array(300)]) }, { photo: front.subarray(0,front.length - 100) },
    { photo: await image('green', 150) }, { reverse: null }, { reverse: front }, { fields: { document_type: 'nonexistent' } },
    { fields: { document_type: 'passport' } }]) {
    const calls = fixture(); check((await route.POST(request(options))).status >= 400, 'invalid write denied');
    check(calls.length === 0, 'invalid request has no storage side effects');
  }
  let calls = fixture();
  check((await route.POST(new Request(endpoint, { method: 'POST', headers: { origin: site }, body: new Uint8Array(4_300_001) }))).status === 413, 'body bounded without content length');
  check(calls.length === 0, 'oversize request has no storage side effects');
  const other = new Request(endpoint + '?userId=' + uid(2));
  check((await route.GET(other)).status === 403, 'IDOR denied');
  check(calls.length === 0, 'IDOR cannot sign images');
  const own = record(uid(1));
  calls = fixture({ previous: own });
  let response = await route.GET(new Request(endpoint));
  const person = (await response.json()).document;
  check(response.status === 200 && person.credit_error === 'Pendente' && person.review_status === 'pending', 'owner sees document status');
  check(!person.front_path && !person.reviewed_by && response.headers.get('cache-control') === 'private, no-store', 'private response');
  check(calls.filter(([kind,, age]) => kind === 'sign' && age === 120).length === 2, '120-second signed URLs');
  service.storage.from = () => ({createSignedUrl: async () => ({ error: { message:'internal' } })});
  const unavailable = (await (await route.GET(new Request(endpoint))).json()).document;
  check(unavailable.front_url === null && unavailable.back_url === null && unavailable.revision === own.revision, 'missing object is replaceable without disclosing paths');
  check(!('account_match' in person) && !calls.some(([kind]) => kind === 'accountMatch'), 'owner never receives or triggers account-match checks');
  const pending = { ...record(uid(2)), full_name: 'João da Silva Santos' };
  const namesake = { ...record(uid(3)), review_status: 'approved', full_name: 'Santos Joao Silva', document_type: 'passport', document_number: 'PRIVATE0009' };
  const irrelevant = [
    { ...namesake, birth_date: '1989-01-01' }, { ...namesake, review_status: 'pending' },
    { ...namesake, review_status: 'rejected' }, { ...namesake, user_id: pending.user_id },
    { ...namesake, full_name: 'João Silva' },
  ];
  calls = fixture({ admin: true, previous: pending, accounts: irrelevant });
  check((await (await route.GET(other)).json()).document.account_match === 'none', 'same name alone, pending, rejected, own record and partial name are not matches');
  check(calls.filter(([kind]) => kind === 'sign').length === 2, 'independent MFA reviewer can see both files');
  assert.deepEqual(calls.at(-1), ['accountMatch', 1, 'exact', 100]);
  calls = fixture({ admin: true, previous: pending, accounts: [...irrelevant, namesake] });
  const advisory = await (await route.GET(other)).json();
  check(advisory.document.account_match === 'possible' && advisory.document.review_status === 'pending', 'cross-type normalized match flags a possible namesake without changing the decision');
  check(![namesake.user_id, namesake.full_name, namesake.document_number].some(value => JSON.stringify(advisory).includes(value)), 'match reveals no third-party fields');
  check((await route.PATCH(patch({ revision: pending.revision }))).status === 200, 'a namesake does not force an automatic rejection');
  for (const options of [{ accounts: Array(101).fill(irrelevant.at(-1)) }, { matchFailure: true }]) {
    fixture({ admin: true, previous: pending, ...options });
    const result = await (await route.GET(other)).json();
    check(result.document.account_match === 'inconclusive' && !JSON.stringify(result).includes('Sensitive failure'), 'partial or unavailable match query is explicitly inconclusive');
  }
  calls = fixture({ admin: true, previous: own, accounts: [namesake] });
  const ownAdmin = await (await route.GET(new Request(endpoint))).json();
  check(!('account_match' in ownAdmin.document) && !calls.some(([kind]) => kind === 'accountMatch'), 'admin reviewing own profile is still a holder');
  calls = fixture({ admin: true, previous: pending, accounts: [namesake], aal2: false });
  check((await route.GET(other)).status === 403 && !calls.length, 'second factor required before all reviewer access');
  calls = fixture({ admin: true, previous: { ...record(uid(2)), front_path: own.front_path } });
  check((await route.GET(other)).status === 503 && !calls.length, 'foreign paths never signed');

  for (const fields of [{ expiry_date:'2000-01-01' }, {full_name:'OUTRA PESSOA'}, {birth_date:'2010-01-01'}, {birth_date:'1991-01-01'}, {document_number:'---- 1'}]) {
    calls = fixture();
    check((await route.POST(request({fields}))).status === 422 && !calls.length, 'expired, different name/date, minor or invalid number rejected');
  }
  calls = fixture();
  check((await route.POST(request({fields:{user_id:uid(3), review_status:'approved', source:'gemini_server_extraction', photo_present:'true', authenticity_verified:'true'}}))).status === 200, 'manual BI saved');
  check(calls.filter(c => c[0] === 'upload').length === 2, 'two attachments');
  const written = calls.find(c => c[0] === 'write')[1];
  check(written.source === 'manual_submission' && written.consent_version === 'manual-review-v1', 'manual provenance');
  check(written.user_id === uid(1) && written.authenticity_verified === false && written.photo_present === false && !written.review_status, 'server derives owner and never approves portrait or authenticity');
  check((await sharp(front).metadata()).exif && !(await sharp(calls[0][2]).metadata()).exif, 'server strips EXIF');
  calls = fixture();
  check((await route.POST(request({fields:{document_type:'passport'},reverse:null}))).status === 200 && calls.find(c=>c[0]==='write')[1].back_path === null, 'passport page only');
  calls = fixture(); service.rpc = async()=>({data:false,error:null});
  check((await route.POST(request())).status === 429 && !calls.length, 'rate limit denies submission');
  calls = fixture({ auto:true }); extractionError = 'Provider unavailable';
  check((await route.POST(request())).status === 422 && !calls.length, 'AI failure never uploads or saves');
  calls = fixture({ auto:true }); extracted = {...valid,full_name:'OUTRA PESSOA'};
  check((await route.POST(request())).status === 422 && !calls.length, 'extracted name mismatch');
  calls = fixture({ auto:true });
  check((await route.POST(request({consent:model.BI_CONSENT_VERSION}))).status === 400 && !calls.length, 'reader requires separate consent');
  check((await route.POST(request({fields:{document_number:'FORGED999'}}))).status===200, 'authorised reader sends extracted fields for review');
  const auto = calls.find(c=>c[0]==='write')[1];
  check(auto.source==='gemini_server_extraction' && auto.document_number===valid.document_number && !auto.photo_present, 'reader ignores client data, still pending human review');

  const previous = record(uid(1));
  calls = fixture({ previous }); check((await route.POST(request())).status === 409 && calls.length === 0, 'stale replacement denied before upload');
  calls = fixture({ previous }); check((await route.POST(request({ revision: previous.revision }))).status === 200, 'replacement saved');
  check(calls.some(([kind,key,val]) => kind==='eq' && key==='revision' && val===previous.revision), 'CAS on revision');
  check(calls.at(-1)[0] === 'remove' && calls.at(-1)[1][0] === previous.front_path, 'previous images removed after write');
  calls = fixture({ uploadFail: 1 }); check((await route.POST(request())).status === 503, 'second upload failure');
  check(!calls.some(c => c[0] === 'write') && calls.at(-1)[0] === 'remove', 'first upload cleaned up');
  calls = fixture({ writeFail: true }); check((await route.POST(request())).status === 409 && calls.at(-1)[0] === 'remove', 'write conflict cleans new uploads');

  calls = fixture(); check((await route.PATCH(patch())).status === 403 && !calls.length, 'player cannot review');
  calls = fixture({admin:true,aal2:false}); check((await route.PATCH(patch())).status === 403 && !calls.length, 'admin without MFA cannot review');
  calls = fixture({admin:true});
  check((await route.PATCH(patch({userId:uid(1)}))).status===403 && !calls.length, 'self approval denied');
  check((await route.PATCH(patch({},'https://attacker.invalid'))).status===403 && !calls.length, 'cross-origin review denied');
  check((await route.PATCH(patch({reason:'custom'}))).status===400 && !calls.length, 'invalid reason denied');
  check((await route.PATCH(patch())).status===200 && calls[0][0]==='review_identity_document' && calls[0][1].p_revision===uid(9) && calls[0][1].p_user_id===uid(2), 'MFA reviewer forwards exact revision via session RPC');
  for (const code of ['P7121','P7122','P7123','P7124','42501','XX000']) {
    client.rpc = async () => ({ error: { code, message:'private data' } });
    response = await route.PATCH(patch());
    check(response.status === (code==='42501' ? 403 : code==='XX000' ? 503 : 409) && !(await response.text()).includes('private data'), 'review refusal is safe');
  }

  // Historical baseline. The candidate migration suite additionally exercises
  // reviews, AAL2, concurrent duplicates and admission on native PostgreSQL.
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function public.is_admin() returns boolean language sql stable as $$select auth.uid()='${uid(3)}'::uuid$$;
    grant usage on schema public,auth,storage to anon,authenticated,service_role;
    create table public.profiles(id uuid primary key);
    insert into public.profiles values('${uid(1)}'),('${uid(2)}'),('${uid(3)}');
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
  await db.exec(fs.readFileSync('tests/fixtures/identity/20261013074321_profile_identity_documents.sql', 'utf8'));
  await db.exec(fs.readFileSync('tests/fixtures/identity/20261013082110_gemini_identity_extraction.sql', 'utf8'));
  await db.exec(`insert into public.profile_identity_documents(user_id,full_name,document_number,birth_date,expiry_date,front_path,back_path,consent_version) values
    ('${uid(1)}','TEST ONE','TEST001','1990-01-01','2099-01-01','${uid(1)}/fixture/front.jpg','${uid(1)}/fixture/back.jpg','${model.GEMINI_CONSENT_VERSION}'),
    ('${uid(2)}','TEST TWO','TEST002','1990-01-01','2099-01-01','${uid(2)}/fixture/front.jpg','${uid(2)}/fixture/back.jpg','${model.GEMINI_CONSENT_VERSION}');`);
  const as = async (id, role = 'authenticated') => db.exec(`reset role; set role ${role}; select set_config('request.jwt.claim.sub','${id}',false);`);
  await as(uid(1)); check((await db.query('select * from public.profile_identity_documents')).rows.length === 1, 'owner RLS only own BI');
  let denied = false; try { await db.exec("update public.profile_identity_documents set authenticity_verified=true"); } catch { denied = true; } check(denied, 'client cannot change document records');
  await as(uid(3)); check((await db.query('select * from public.profile_identity_documents')).rows.length === 2, 'admin may read attachments record');
  await as('', 'anon'); denied = false; try { await db.query('select * from public.profile_identity_documents'); } catch { denied = true; } check(denied, 'anonymous cannot read BI');
  await db.exec('reset role'); check((await db.query("select public from storage.buckets where id='identity-documents'")).rows[0].public === false, 'private bucket');
  await as(uid(1)); denied=false; try { await db.query(`select public.claim_identity_extraction('${uid(1)}')`); } catch {denied=true;} check(denied,'client cannot reserve or reset AI quota');
  await as(uid(1),'service_role'); for(let i=0;i<6;i++) check((await db.query(`select public.claim_identity_extraction('${uid(1)}') as claimed`)).rows[0].claimed,'atomic quota reservation');
  check(!(await db.query(`select public.claim_identity_extraction('${uid(1)}') as claimed`)).rows[0].claimed,'seventh request blocked');
  await db.exec('reset role'); await db.exec(`update private.identity_extraction_limits set window_started=now()-interval '11 minutes'`);
  await as(uid(1),'service_role'); check((await db.query(`select public.claim_identity_extraction('${uid(1)}') as claimed`)).rows[0].claimed,'quota window reset');
  await creditChecks(db);
  await db.close();
  console.log(`PASS ${checks} BI date, mapping, API authorization, storage cleanup and PostgreSQL RLS checks. Mocked Storage; no personal BI used.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });

async function creditChecks(db) {
  await db.exec(`reset role;
    alter table public.profiles add column full_name text, add column is_banned boolean default false;
    create table public.wallets(id uuid primary key default gen_random_uuid(),user_id uuid,balance numeric default 0,updated_at timestamptz);
    create table public.transactions(id uuid default gen_random_uuid(),wallet_id uuid,amount numeric,type text,description text);
    create table public.audit_logs(user_id uuid,action text,entity_type text,entity_id uuid,details jsonb);
    create function private.require_player(id uuid) returns void language plpgsql as $$begin if id is distinct from auth.uid() then raise exception 'Forbidden'; end if; end$$;
    create function private.require_beta() returns void language sql as $$select$$;
    insert into public.wallets(user_id) values('${uid(1)}'),('${uid(2)}'),('${uid(3)}');
    update public.profiles set full_name='João da Silva Santos' where id='${uid(1)}';`);
  await db.exec(fs.readFileSync('tests/fixtures/identity/20261013093827_document_credit_eligibility.sql','utf8'));
  const asUser = () => db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${uid(1)}',false);`);
  const noDeposit = async () => { let denied=false; try { await db.query(`select public.process_deposit('${uid(1)}',100)`); } catch(e) { denied=/IDENTITY_REQUIRED/.test(e.message); } check(denied,'direct RPC blocks ineligible document'); };
  await asUser(); await noDeposit(); // Legacy OCR has not checked the portrait.
  await db.exec(`reset role; update public.profile_identity_documents set full_name='Santos Joao Silva',photo_present=true where user_id='${uid(1)}'`);
  await asUser(); check((await db.query('select public.identity_credit_status() as error')).rows[0].error===null,'eligible document status');
  check((await db.query(`select public.process_deposit('${uid(1)}',100) as deposit`)).rows[0].deposit.new_balance===100,'valid document permits actual credit RPC');
  for (const assignment of ["expiry_date=current_date-1", "birth_date=current_date-interval '17 years'", "photo_present=false", "full_name='Outra Pessoa'"]) {
    await db.exec(`reset role; update public.profile_identity_documents set expiry_date='2099-01-01',birth_date='1990-01-01',photo_present=true,full_name='Santos Joao Silva' where user_id='${uid(1)}'; update public.profile_identity_documents set ${assignment} where user_id='${uid(1)}';`);
    await asUser(); await noDeposit();
  }
  await db.exec(`reset role; update public.profile_identity_documents set expiry_date=(now() at time zone 'Africa/Maputo')::date,birth_date=((now() at time zone 'Africa/Maputo')::date-interval '18 years')::date,photo_present=true,full_name='Santos Joao Silva',document_type='passport',country='PRT',back_path=null where user_id='${uid(1)}'`);
  await asUser(); check((await db.query('select public.identity_credit_status() as error')).rows[0].error===null,'passport, eighteenth birthday and expiry today accepted');
  await db.exec(`reset role; update public.profiles set full_name='Outra Pessoa' where id='${uid(1)}'`);
  await asUser(); await noDeposit();
  await db.exec(`reset role; delete from public.profile_identity_documents where user_id='${uid(1)}'`);
  await asUser(); await noDeposit();
  await db.exec('reset role'); check((await db.query(`select balance from public.wallets where user_id='${uid(1)}'`)).rows[0].balance==='100','blocked credits never changed balance');
}
