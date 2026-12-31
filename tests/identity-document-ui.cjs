// Synthetic components and API. No browser camera, external image URLs or accounts are accessed.
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const fields = { full_name: 'TEST USER', document_number: 'TEST00001', birth_date: '1990-01-01', expiry_date: '2099-01-01', country: 'MOZ' };
const photo = new File([new Uint8Array(120)], 'fixture.jpg', { type: 'image/jpeg' });
const record = {
  ...fields, document_type: 'id', revision: 'fixture-revision', review_status: 'pending', submitted_at: '2026-10-13T10:00:00Z',
  expired: false, credit_error: 'Aguarde a aprovação.', front_url: 'https://example.invalid/front', back_url: 'https://example.invalid/back',
};
const calls = [];
let response = { document: null, reader: false }, refreshes = 0;
const jsx = (type, props) => ({ type, props });
let hooks;
const react = {
  useCallback: fn => fn,
  useEffect: fn => { hooks.effects.push(fn); },
  useRef: value => hooks.refs[hooks.cursor++] ||= { current: value },
  useState: initial => {
    const { state } = hooks;
    const i = hooks.cursor++;
    if (!(i in state)) state[i] = initial;
    return [state[i], value => { state[i] = value; }];
  },
};
class TestForm extends FormData {
  constructor(values) {
    super();
    for (const [key, value] of Object.entries(values)) this.set(key, value);
  }
}
function load(file) {
  const box = {
    exports: {}, URL, FormData: TestForm, AbortController, Date, Intl,
    fetch: async (url, options) => {
      assert.equal(options.cache, 'no-store');
      calls.push([options.method || 'GET', url, options.body]);
      if (options.method === 'POST') {
        response = { document: record, reader: false };
        return { ok: true, json: async () => ({ saved: true }) };
      }
      if (options.method === 'PATCH') return { ok: true, json: async () => ({ reviewed: true }) };
      return { ok: !response.error, json: async () => response };
    },
    require(name) {
      if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
      if (name === 'react') return react;
      if (name === 'next/link') return { default: 'link' };
      if (name === 'next/navigation') return { useRouter: () => ({ refresh() { refreshes++; } }) };
      if (name.endsWith('/card')) return { Card: 'card' };
      if (name.endsWith('/input')) return { Input: 'input' };
      if (name.endsWith('/button')) return { Button: 'button' };
      if (name.endsWith('/identity-camera')) return { IdentityCamera: 'camera' };
      if (name === '@/components/dashboard/identity-document') return { IdentityDocument };
      if (name === '@/lib/identity-document') return model;
      if (name === '@/lib/prepare-identity-photos') return { prepareIdentityPhotos: async (front, back) => {
        calls.push(['PREPARE']); return back ? [front, back] : [front];
      } };
      throw new Error(name);
    },
  };
  const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions }).outputText, box);
  return box.exports;
}
const model = load('src/lib/identity-document.ts');
const { IdentityDocument } = load('src/components/dashboard/identity-document.tsx');
const { ReviewQueue } = load('src/app/admin/identity/review-queue.tsx');
function walk(node) {
  if (!node || typeof node !== 'object') return [];
  return Array.isArray(node) ? node.flatMap(walk) : [node, ...walk(node.props?.children)];
}
function mount({ type, props }) {
  const frame = { state: [], refs: [], effects: [] };
  const render = () => {
    hooks = frame; hooks.cursor = 0; hooks.effects = [];
    return walk(type(props));
  };
  render();
  const cleanups = frame.effects.map(fn => fn());
  return { render, close: () => cleanups.forEach(fn => fn?.()) };
}
const component = (nodes, name) => nodes.find(item => item.type?.name === name);
const get = (nodes, type) => nodes.find(item => item.type === type).props;
const tick = () => new Promise(resolve => setImmediate(resolve));
const changed = value => ({ target: { value, checked: !!value } });
const event = { preventDefault() {}, currentTarget: fields };

async function main() {
  response = { mfa: true, error: 'Confirme o segundo fator' };
  const blocked = mount(jsx(IdentityDocument, {}));
  await tick();
  assert.equal(get(blocked.render(), 'link').href, '/dashboard/limits');
  assert.equal(component(blocked.render(), 'SubmitDocument'), undefined);
  blocked.close();
  calls.length = 0;

  response = { document: null, reader: false };
  const player = mount(jsx(IdentityDocument, {}));
  await tick();
  const submit = mount(component(player.render(), 'SubmitDocument'));
  const entry = submit.render();
  assert.match(JSON.stringify(entry), /Confirmo que usei apenas dados e imagens fictícios/)
  assert.match(JSON.stringify(player.render()), /Não envie documentos reais/)
  assert.deepEqual(entry.filter(n => n.type === 'input' && n.props.name).map(n => n.props.name).sort(), Object.keys(fields).sort());
  assert.equal(get(entry, 'button').disabled, true);
  const photos = entry.filter(item => item.type?.name === 'PhotoUpload');
  assert.equal(photos.length, 2);
  photos.forEach(item => item.props.onChange(photo));
  entry.find(n => n.props?.type === 'checkbox').props.onChange(changed(true));
  assert.equal(get(submit.render(), 'button').disabled, false);
  const handler = get(submit.render(), 'form').onSubmit;
  await Promise.all([handler(event), handler(event)]);
  assert.deepEqual(calls.map(c => c[0]), ['GET', 'PREPARE', 'POST', 'GET']);
  const form = calls.find(c => c[0] === 'POST')[2];
  assert.equal(form.get('consent'), 'manual-review-v1');
  for (const key of Object.keys(fields)) assert.equal(form.get(key), fields[key]);
  assert.equal(form.get('document_type'), 'id');
  assert.ok(form.get('front') instanceof File && form.get('back') instanceof File);
  assert.equal(form.get('photo_present'), null);
  const details = mount(component(player.render(), 'Details')).render();
  const playerDetails = component(player.render(), 'Details');
  const hidden = mount(jsx(playerDetails.type, { reviewer: false, record: { ...record, account_match: 'possible' } })).render();
  assert.ok(!hidden.some(node => node.props?.role === 'alert'));
  assert.equal(details.filter(n => n.type === 'img' && n.props.referrerPolicy === 'no-referrer').length, 2);
  assert.ok(details.some(n => n.type === 'dd' && n.props.children === fields.document_number));
  assert.ok(details.some(n => n.type === 'p' && n.props.children === record.credit_error));
  assert.equal(get(submit.render(), 'button').disabled, true);
  submit.close();

  const replacement = mount(component(player.render(), 'SubmitDocument'));
  get(replacement.render(), 'select').onChange(changed('passport'));
  const pages = replacement.render().filter(n => n.type?.name === 'PhotoUpload');
  assert.equal(pages.length, 1);
  pages[0].props.onChange(photo);
  replacement.render().find(n => n.props?.type === 'checkbox').props.onChange(changed(true));
  await get(replacement.render(), 'form').onSubmit(event);
  const passport = calls.filter(c => c[0] === 'POST').at(-1)[2];
  assert.equal(passport.get('back'), null);
  assert.equal(passport.get('revision'), record.revision);
  player.close(); replacement.close();

  const item = { user_id: 'fixture-id', revision: record.revision, document_type: 'id', submitted_at: record.submitted_at };
  const queue = mount(jsx(ReviewQueue, { items: [item] }));
  assert.ok(!JSON.stringify(queue.render()).includes(fields.document_number));
  queue.render().find(n => n.type === 'button' && n.props.children === 'Abrir pedido').props.onClick();
  const selected = component(queue.render(), 'IdentityDocument');
  response = { document: { ...record, account_match: 'possible' } };
  const review = mount(selected);
  await tick();
  assert.equal(calls.at(-1)[1], '/api/profile/identity?userId=fixture-id');
  assert.equal(component(review.render(), 'SubmitDocument'), undefined);
  assert.equal(selected.props.review({ ...record, revision: 'changed' }).props.role, 'alert');
  const advisory = component(review.render(), 'Details');
  const warning = mount(advisory).render().find(node => node.props?.role === 'alert');
  assert.match(JSON.stringify(warning), /homónimo/);
  const incomplete = mount(jsx(advisory.type, { reviewer: true, record: { ...record, account_match: 'inconclusive' } })).render();
  assert.match(JSON.stringify(incomplete.find(node => node.props?.role === 'alert')), /inconclusiva/);
  const decision = mount(component(review.render(), 'Decision'));
  get(decision.render(), 'select').onChange(changed('confirmed'));
  assert.equal(get(decision.render(), 'button').disabled, true);
  get(decision.render(), 'input').onChange(changed(true));
  assert.equal(get(decision.render(), 'button').disabled, false);
  await get(decision.render(), 'form').onSubmit(event);
  assert.equal(calls.at(-1)[0], 'PATCH');
  assert.deepEqual(JSON.parse(calls.at(-1)[2]), { userId: item.user_id, revision: item.revision, reason: 'confirmed' });
  assert.equal(refreshes, 1);
  assert.equal(component(queue.render(), 'IdentityDocument'), undefined);
  decision.close(); review.close(); queue.close();
  console.log('PASS synthetic UI: MFA, manual submission, double-submit guard, pending status, passport replacement and independent review of the selected revision.');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
