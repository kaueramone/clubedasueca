// node --test tests/mobile-network-test.cjs — all transports below are mocks.
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createClient } = require('@supabase/supabase-js');
const { createMobileNetwork } = require('./mobile-network.cjs');

class MockSocket extends EventTarget {
  readyState = 0;
  constructor(url) {
    super();
    this.url = url;
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.dispatchEvent(new Event('open'));
    });
  }
  receive(data) { this.dispatchEvent(new MessageEvent('message', { data })); }
  close(code = 1000, reason = '') {
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent('close', { code, reason, wasClean: true }));
  }
}

test('HTTP delays both legs and forwards the original input, options and response', async () => {
  const network = createMobileNetwork(100);
  const input = new Request('http://127.0.0.1/example');
  const init = { headers: { authorization: 'sentinel-token' } };
  const response = new Response('sentinel-body');
  let dispatch;
  const fetchMock = network.wrapFetch(0, async (request, options) => {
    dispatch = performance.now();
    assert.equal(request, input);
    assert.equal(options, init);
    return response;
  });
  const start = performance.now();
  assert.equal(await fetchMock(input, init), response);
  const end = performance.now();
  const report = network.stats().profiles['4G'];
  assert.ok(dispatch - start >= report.httpUpMs.min - 5);
  assert.ok(end - dispatch >= report.httpDownMs.min - 5);
  assert.equal(report.httpRttMs.min, report.httpUpMs.min + report.httpDownMs.min);
  assert.doesNotMatch(JSON.stringify(network.stats()), /sentinel|127\.0\.0\.1/);
});

test('abort before dispatch and during the return leg, and propagate transport errors', async () => {
  const network = createMobileNetwork('abort');
  const controller = new AbortController();
  let calls = 0;
  const request = network.wrapFetch(2, () => { calls++; })('x', { signal: controller.signal });
  controller.abort();
  await assert.rejects(request, { name: 'AbortError' });
  assert.equal(calls, 0);
  const other = new AbortController();
  const input = new Request('http://127.0.0.1/', { signal: other.signal });
  await assert.rejects(network.wrapFetch(2, () => {
    setTimeout(() => other.abort(), 5);
    return new Response('discard');
  })(input), { name: 'AbortError' });
  const fault = new Error('test failure');
  await assert.rejects(network.wrapFetch(2, () => { throw fault; })('x'), fault);
});

test('reproducible profile mix, jitter and rare slow paths independent of interleaving', async () => {
  async function simulate(seed, reverse) {
    const network = createMobileNetwork(seed);
    const indices = Array.from({ length: 140 }, (_, i) => i);
    if (reverse) indices.reverse();
    await Promise.all(indices.flatMap(i => {
      network.wrapSocket(i, MockSocket);
      return Array.from({ length: 3 }, () => network.wrapFetch(i, async () => true)('mock'));
    }));
    return network.stats().profiles;
  }
  const [a, b, c] = await Promise.all([simulate(42, false), simulate(42, true), simulate(43, true)]);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  for (const [profile, players, min, max] of [['4G', 112, 110, 210], ['3G', 28, 310, 520]]) {
    const { players: count, httpRttMs } = a[profile];
    assert.equal(count, players);
    assert.equal(httpRttMs.n, players * 3);
    assert.ok(httpRttMs.min >= min && httpRttMs.p95 <= max);
    assert.ok(httpRttMs.min < httpRttMs.p50 && httpRttMs.p50 < httpRttMs.p95);
  }
  assert.ok(a['4G'].tails > 0 && a['4G'].httpRttMs.max > 210);
});

test('socket preserves frame order through jitter, binary data and graceful close', async () => {
  const network = createMobileNetwork(7);
  const sent = [], received = [];
  class Echo extends MockSocket {
    send(data) { sent.push(data); this.receive(data); }
  }
  const Transport = network.wrapSocket(4, Echo);
  const socket = new Transport('ws://127.0.0.1/mock');
  assert.throws(() => socket.send('too early'), { name: 'InvalidStateError' });
  await once(socket, 'open');
  socket.binaryType = 'arraybuffer';
  assert.equal(socket.binaryType, 'arraybuffer');
  assert.equal(socket.readyState, Transport.OPEN);
  socket.onmessage = event => received.push(event.data);
  const closed = once(socket, 'close');
  const frames = Array.from({ length: 50 }, (_, i) => String(i));
  for (const frame of frames) socket.send(frame);
  const binary = new Uint8Array([5, 6, 7]);
  socket.send(binary.subarray(1));
  binary.fill(0);
  socket.close(1000, 'completed');
  assert.equal(socket.readyState, socket.CLOSING);
  assert.equal(sent.length, 0);
  const [event] = await closed;
  assert.equal(event.code, 1000);
  assert.equal(event.reason, 'completed');
  assert.equal(socket.readyState, socket.CLOSED);
  assert.deepEqual(sent, [...frames, new Uint8Array([6, 7])]);
  assert.deepEqual(received, sent);
  const stats = network.stats().profiles['3G'];
  assert.equal(stats.wsUpMs.n, 51);
  assert.equal(stats.wsDownMs.n, 51);
  assert.equal(stats.unsentOnClose, 0);
});

test('installed Supabase SDK accepts the mock RPC and Phoenix join/reply', async () => {
  const network = createMobileNetwork(99);
  class Phoenix extends MockSocket {
    send(frame) {
      const [joinRef, ref, topic, event] = JSON.parse(frame);
      if (event === 'phx_join') this.receive(JSON.stringify([
        joinRef, ref, topic, 'phx_reply', { status: 'ok', response: {} },
      ]));
    }
  }
  const client = createClient('http://127.0.0.1:56741', 'mock', {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    accessToken: async () => 'synthetic-only',
    global: { fetch: network.wrapFetch(0, async () => Response.json({ accepted: true })) },
    realtime: { transport: network.wrapSocket(0, Phoenix) },
  });
  try {
    const { data } = await client.rpc('synthetic');
    assert.deepEqual(data, { accepted: true });
    const status = await new Promise(resolve => client.channel('mock').subscribe(resolve, 3000));
    assert.equal(status, 'SUBSCRIBED');
    const profile = network.stats().profiles['4G'];
    assert.equal(profile.players, 1);
    assert.ok(profile.wsUpMs.n && profile.wsDownMs.n && profile.httpRttMs.n);
  } finally {
    client.realtime.disconnect();
  }
});
