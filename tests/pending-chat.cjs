// node tests/pending-chat.cjs — real SHA-256, fake tab storage, no network.
const assert = require('node:assert/strict');
const { webcrypto, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/features/game/pending-chat.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} }).outputText;

function tab(crypto = webcrypto) {
  let time = Date.now(), value = null;
  const sessionStorage = {
    getItem: () => value,
    setItem(key, next) { assert.equal(key, 'sueca_chat_pending_v1'); value = next; },
    removeItem() { value = null; },
  };
  function load(user = 'account-1', game = 'game-1') {
    const sandbox = { exports: {}, Date: { now: () => time }, TextEncoder, crypto, sessionStorage };
    vm.runInNewContext(compiled, sandbox);
    return sandbox.exports.pendingChat(user, game);
  }
  return { load, sessionStorage, elapse: ms => { time += ms; } };
}
const message = 'Obrigada, equipa!';
const row = id => ({ author_id: 'account-1', request_id: id, text: message });

test('reuse after reload only for the same account, game and text until acknowledged', async () => {
  const { load, sessionStorage } = tab();
  const first = await load().prepare(message);
  const raw = sessionStorage.getItem();
  assert.doesNotMatch(raw, /Obrigada|equipa|account|game/);
  assert.match(JSON.parse(raw)[0].fingerprint, /^[a-f0-9]{64}$/);
  assert.notEqual((await load('account-2').prepare(message)).id, first.id);
  assert.notEqual((await load('account-1', 'game-2').prepare(message)).id, first.id);
  const retry = load();
  const other = await retry.prepare(message + '?');
  assert.notEqual(other.id, first.id);
  assert.equal((await retry.prepare(message)).id, first.id);
  assert.equal(retry.confirm(first.id), true);
  assert.notEqual((await load().prepare(message)).id, first.id);
  assert.equal((await load().prepare(message + '?')).id, other.id);
});

test('only authorised matching history clears a pending send, even after reload', async () => {
  const { load, sessionStorage } = tab();
  const first = await load().prepare(message);
  const record = row(first.id);
  await load('account-1', 'game-2').history([record]);
  await load().history([record], () => false);
  const restored = load();
  const ignored = await restored.history([
    { ...record, author_id: 'account-2' }, { ...record, text: 'edited' }, row(randomUUID()),
  ]);
  assert.equal(ignored.size, 0);
  assert.equal((await restored.prepare(message)).id, first.id);
  assert.ok((await restored.history([record])).has(message));
  assert.equal(sessionStorage.getItem(), null);
  assert.notEqual((await load().prepare(message)).id, first.id);
});

test('history arriving during a retry prevents a second submission or a late failure', async () => {
  const { load } = tab();
  const client = load();
  const original = await client.prepare(message);
  const pending = client.prepare(message);
  await client.history([row(original.id)]);
  const retry = await pending;
  assert.equal(retry.id, original.id);
  assert(original.confirmed && retry.confirmed);
});

test('expire after ten minutes, bound pending entries and tolerate corrupted storage', async () => {
  const { load, elapse, sessionStorage } = tab();
  const client = load();
  const original = await client.prepare(message);
  elapse(599999);
  assert.equal((await load().prepare(message)).id, original.id);
  elapse(1);
  await client.history([]);
  assert.equal(sessionStorage.getItem(), null);
  assert.notEqual((await load().prepare(message)).id, original.id);
  sessionStorage.setItem('sueca_chat_pending_v1', '{');
  const next = load();
  for (let i = 0; i < 10; i++) await next.prepare(String(i));
  assert.equal(JSON.parse(sessionStorage.getItem()).length, 8);
});

test('blocked storage, quota failure and unavailable digest keep retries in memory', async () => {
  for (const mode of ['blocked', 'quota', 'digest']) {
    const { load, sessionStorage } = tab(mode === 'digest' ? { randomUUID } : webcrypto);
    if (mode === 'blocked') sessionStorage.getItem = () => { throw new Error('disabled'); };
    if (mode === 'quota') sessionStorage.setItem = () => { throw new Error('full'); };
    const client = load();
    const original = await client.prepare(message);
    assert.equal((await client.prepare(message)).id, original.id);
    assert.notEqual((await client.prepare('edited')).id, original.id);
    if (mode === 'digest') assert.equal(sessionStorage.getItem(), null);
    assert.ok((await client.history([row(original.id)])).has(message));
    assert.notEqual((await client.prepare(message)).id, original.id);
  }
});
