const fs = require('node:fs'), vm = require('node:vm'), ts = require('typescript'), assert = require('node:assert/strict');
function load(file, imports = {}, globals = {}) {
  const box = { exports: {}, FormData, URL, AbortSignal, ...globals, require(name) { if (name in imports) return imports[name]; throw Error('Unexpected import ' + name); } };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, box);
  return box.exports;
}
async function main() {
  const consent = load('src/lib/registration-consent.ts');
  let verificationCalls = 0, captured, session = null;
  const actions = load('src/app/auth/actions.ts', {
    '@/lib/registration-consent': consent,
    '@/features/auth/recovery': load('src/features/auth/recovery.ts'),
    '@/features/auth/pwned-passwords': { checkNewPassword: async () => null },
    '@/lib/supabase/server': { createClient: async () => ({ auth: { signUp: async input => { captured = input; return { data: { session, user: { id: 'fixture' } }, error: null }; } } }) },
    'next/cache': { revalidatePath() {} },
    'next/navigation': { redirect: url => { throw Object.assign(Error('redirect'), { url }); } },
    'next/headers': { headers: async () => new Headers() },
  }, { Headers, process: { env: { TURNSTILE_SECRET_KEY: 'test-only' } }, fetch: async () => { verificationCalls++; return { ok: true, json: async () => ({ success: true }) }; } });
  for (const value of [null, 'on', '2020-01-01']) {
    const form = new FormData(); if (value) form.set('acceptedTerms', value);
    assert.match((await actions.signup(null, form)).error, /Termos/);
  }
  assert.equal(verificationCalls, 0, 'missing/stale consent rejected before external calls');
  const form = new FormData();
  for (const [key, value] of Object.entries({ acceptedTerms: consent.REGISTRATION_TERMS_VERSION, 'cf-turnstile-response': 'test', email: 'qa@example.invalid', password: 'test-only', confirmPassword: 'test-only', fullName: 'Fixture', birthDate: '2015-01-01', nationality: 'Moçambique' })) form.set(key, value);
  assert.match((await actions.signup(null, form)).error, /18 anos/);
  assert.equal(captured, undefined, 'accepting terms does not bypass age check');
  form.set('birthDate', '1990-01-01');
  form.set('refCode', 'Fi-X_1');
  await assert.rejects(actions.signup(null, form), error => error.url.startsWith('/login?'));
  assert.equal(captured.options.data.registration_terms_version, consent.REGISTRATION_TERMS_VERSION);
  assert.ok(Number.isFinite(Date.parse(captured.options.data.registration_terms_accepted_at)));
  assert.equal(captured.options.data.registration_ref_code, 'fi-x_1');
  const user = { id: 'fixture', user_metadata: captured.options.data };
  session = {};
  await assert.rejects(actions.signup(null, form), error => error.url === '/dashboard');
  assert.equal(captured.options.data.registration_ref_code, 'fi-x_1');
  form.set('refCode', 'bad&code');
  await assert.rejects(actions.signup(null, form), error => error.url === '/dashboard');
  assert.ok(!('registration_ref_code' in captured.options.data));

  const fresh = { declared_country: null, terms_version: null, excluded_until: null, server_now: '2026-10-12T12:00:00Z' };
  let controls = fresh, failed = '', attribution;
  const calls = [];
  const client = {
    auth: { getUser: async () => ({ data: { user } }) },
    rpc: async (name, args) => {
      calls.push(name);
      if (name === failed) {
        if (name === 'confirm_demo_eligibility') return { error: {} };
        throw Error('unavailable');
      }
      if (name === 'get_participation_controls') return { data: controls };
      if (name === 'confirm_demo_eligibility') controls = { ...controls, declared_country: 'MZ', terms_version: consent.REGISTRATION_TERMS_VERSION };
      if (name === 'register_affiliate_referral') attribution = { ...args };
      return { error: null };
    },
  };
  const { updateParticipation } = load('src/app/dashboard/responsible/actions.ts', {
    '@/lib/registration-consent': consent, '@/lib/supabase/server': { createClient: async () => client },
    'next/cache': { revalidatePath() {} },
  });
  const confirm = new FormData();
  for (const [k,v] of Object.entries({ action: 'confirm', territory: 'on', terms: 'on', refCode: 'other', userId: 'other' })) confirm.set(k,v);
  const check = async (expected, success = true) => {
    calls.length = 0;
    const result = await updateParticipation({}, confirm);
    assert.equal(Boolean(result.success), success);
    assert.deepEqual(calls, expected);
  };
  const first = ['get_participation_controls', 'confirm_demo_eligibility'];
  const withReferral = [...first, 'register_affiliate_referral'];
  failed = 'confirm_demo_eligibility';
  await check(first, false);
  failed = '';
  await check(withReferral);
  assert.deepEqual(attribution, { p_referred_user_id: user.id, p_ref_code: 'fi-x_1' });
  await check(first); // repeated declaration
  controls = { ...fresh, excluded_until: '2026-10-17T12:00:00Z' };
  await check(first);
  controls = fresh;
  failed = 'register_affiliate_referral';
  await check(withReferral);
  controls = fresh;
  failed = 'get_participation_controls';
  await check(first);
  controls = fresh;
  failed = '';
  confirm.set('action','pause'); confirm.set('days','7');
  await check(['self_exclude_demo']);
  user.user_metadata.registration_ref_code = 'a'.repeat(65);
  confirm.set('action','confirm');
  await check(['confirm_demo_eligibility']);

  const storage = new Map(); let now = 10000000;
  function reminder() {
    const slots = [], effects = []; let cursor = 0, interval, cleared = false, removed = false;
    const react = { useState: initial => { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = value; }]; }, useEffect: fn => effects.push(fn) };
    const jsx = (type, props) => ({ type, props });
    const { SessionReminder } = load('src/components/dashboard/session-reminder.tsx', { react, 'react/jsx-runtime': { jsx, jsxs: jsx }, 'next/link': { default: 'link' } }, {
      Date: { now: () => now }, sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
      window: { setInterval: fn => { interval = fn; return 1; } }, clearInterval: () => { cleared = true; },
      document: { addEventListener() {}, removeEventListener() { removed = true; } },
    });
    const render = () => { cursor = 0; return SessionReminder({ userId: 'fixture' }); };
    assert.equal(render(), null); const cleanup = effects[0]();
    return { slots, render, tick: () => interval(), cleanup: () => { cleanup(); assert.ok(cleared && removed); } };
  }
  let view = reminder(); now += 29 * 60000; view.tick(); assert.equal(view.render(), null);
  view.cleanup(); view = reminder(); // reload preserves the first 29 minutes
  now += 60000; view.tick(); assert.equal(view.slots[0], 30); assert.equal(view.slots[1], true);
  view.slots[1] = false; now += 30 * 60000; view.tick(); assert.equal(view.slots[0], 60); assert.equal(view.slots[1], true);
  view.cleanup();
  storage.set('sueca_session_v1:fixture', 'broken-json'); view = reminder(); assert.equal(view.render(), null); view.cleanup();
  let decision = '', pathname = '/', cookie = '';
  const jsx = (type, props) => ({ type, props });
  const { AgeGate } = load('src/components/age-gate.tsx', {
    react: { useState: () => [decision, value => { decision = value; }], useRef: () => ({ current: null }), useEffect() {} },
    'react/jsx-runtime': { jsx, jsxs: jsx }, 'next/link': { default: 'link' },
    'next/navigation': { usePathname: () => pathname },
    'next/image': { default: 'img' }, './club/club-photo': { ClubPhoto: () => null },
    './age-gate.module.css': { default: {} },
  }, { document: { set cookie(value) { cookie = value; } }, location: { protocol: 'https:' } });
  const tree = () => AgeGate({ initialDecision: '', children: 'protected content' });
  const find = (node, predicate) => {
    if (!node || typeof node !== 'object') return;
    if (predicate(node)) return node;
    for (const child of [node.props?.children].flat(Infinity)) { const match = find(child, predicate); if (match) return match; }
  };
  assert.equal(find(tree(), n => n.props?.children === 'protected content').props.hidden, true);
  find(tree(), n => n.type === 'button' && n.props.children === 'Tenho 18 anos ou mais').props.onClick();
  assert.equal(find(tree(), n => n.props?.children === 'protected content').props.hidden, false);
  assert.match(cookie, /adult-v1.*Max-Age=2592000.*Secure/);
  decision = '';
  find(tree(), n => n.type === 'button' && n.props.children === 'Tenho menos de 18 anos').props.onClick();
  assert.equal(find(tree(), n => n.props?.children === 'protected content').props.hidden, true);
  assert.equal(find(tree(), n => n.type === 'button'), undefined);
  assert.ok(!cookie.includes('Max-Age'));
  pathname = '/p/contactos';
  assert.equal(find(tree(), n => n.props?.children === 'protected content').props.hidden, false);
  console.log('PASS participation UX: consent required on server, age guard, version/time recording, 30-minute reminders, reload persistence, repeated warnings, storage recovery and cleanup');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
