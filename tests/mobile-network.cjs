// Local test transport for Supabase. Each player and direction has its own
// repeatable jitter sequence. No URL, headers or message content enter stats.
const { setTimeout: sleep } = require('node:timers/promises');

const profiles = {
  '4G': { min: 55, max: 105, extra: 90 },
  '3G': { min: 155, max: 260, extra: 180 },
};

function distribution(values) {
  if (!values.length) return { n: 0 };
  const sorted = values.toSorted((a, b) => a - b);
  const p = q => sorted[Math.ceil(sorted.length * q / 100) - 1];
  return { n: values.length, min: sorted[0], p50: p(50), p95: p(95), p99: p(99), max: p(100) };
}

// Fast deterministic PRNG for synthetic delays only, never for game logic.
function stream(key) {
  let state = 2166136261;
  for (const char of key) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Frames in flight overlap. Faster frames wait for earlier frames in the
// same direction, without paying a full extra network delay per queued frame.
function orderedQueue() {
  const pending = [];
  return (ms, deliver) => {
    if (!ms && !pending.length) return deliver();
    const frame = { deliver, ready: false };
    pending.push(frame);
    setTimeout(() => {
      frame.ready = true;
      while (pending[0]?.ready) pending.shift().deliver();
    }, ms);
  };
}

async function wait(ms, signal) {
  signal?.throwIfAborted();
  try {
    await sleep(ms, undefined, { signal: signal ?? undefined });
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  }
}

function createMobileNetwork(seed) {
  if (!Number.isSafeInteger(seed) && typeof seed !== 'string') throw new TypeError('Expected a seed');
  const players = new Map();
  const totals = {};
  for (const key of Object.keys(profiles)) {
    totals[key] = { players: 0, tails: 0, unsentOnClose: 0,
      samples: { httpUpMs: [], httpDownMs: [], httpRttMs: [], wsUpMs: [], wsDownMs: [] } };
  }
  function player(index) {
    if (!Number.isSafeInteger(index) || index < 0) throw new RangeError('Expected a player index');
    if (!players.has(index)) {
      const key = index % 5 === 4 ? '3G' : '4G';
      const { min, max, extra } = profiles[key];
      const group = totals[key];
      group.players++;
      const streams = {};
      function delay(direction) {
        const next = streams[direction] ??= stream([seed, index, direction].join('/'));
        let ms = min + Math.floor(next() * (max - min + 1));
        if (next() < 0.01) {
          group.tails++;
          ms += extra + Math.floor(next() * (extra + 1));
        }
        group.samples[direction].push(ms);
        return ms;
      }
      players.set(index, { group, delay });
    }
    return players.get(index);
  }

  function wrapFetch(index, fetchImpl) {
    const { delay, group } = player(index);
    return async (input, init) => {
      const signal = init?.signal === undefined ? input?.signal : init.signal;
      signal?.throwIfAborted();
      // Draw both legs at dispatch, independent of server completion order.
      const up = delay('httpUpMs'), down = delay('httpDownMs');
      group.samples.httpRttMs.push(up + down);
      await wait(up, signal);
      const response = await fetchImpl(input, init);
      await wait(down, signal);
      return response;
    };
  }

  function wrapSocket(index, BaseSocket) {
    const { delay, group } = player(index);
    return class MobileSocket extends EventTarget {
      static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
      CONNECTING = 0; OPEN = 1; CLOSING = 2; CLOSED = 3;
      onopen = null; onclose = null; onmessage = null; onerror = null;
      #socket;
      #up = orderedQueue();
      #closing = false;
      constructor(...args) {
        super();
        const socket = this.#socket = new BaseSocket(...args);
        const down = orderedQueue();
        for (const type of ['open', 'message', 'error', 'close']) {
          this.addEventListener(type, event => this['on' + type]?.(event));
        }
        socket.addEventListener('open', () => this.dispatchEvent(new Event('open')));
        socket.addEventListener('message', event => {
          const message = new MessageEvent('message', { data: event.data, origin: event.origin });
          down(delay('wsDownMs'), () => this.dispatchEvent(message));
        });
        socket.addEventListener('error', () => down(0, () => this.dispatchEvent(new Event('error'))));
        socket.addEventListener('close', event => down(0, () => this.dispatchEvent(new CloseEvent('close', event))));
      }
      get url() { return this.#socket.url; }
      get protocol() { return this.#socket.protocol; }
      get extensions() { return this.#socket.extensions; }
      get bufferedAmount() { return this.#socket.bufferedAmount; }
      get readyState() { return this.#closing ? Math.max(this.CLOSING, this.#socket.readyState) : this.#socket.readyState; }
      get binaryType() { return this.#socket.binaryType; }
      set binaryType(value) { this.#socket.binaryType = value; }
      send(data) {
        if (this.readyState === this.CONNECTING) throw new DOMException('Connecting', 'InvalidStateError');
        if (this.readyState !== this.OPEN) return;
        // Snapshot mutable binary payloads at the time of send().
        const frame = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()
          : data instanceof ArrayBuffer ? data.slice(0) : data;
        this.#up(delay('wsUpMs'), () => {
          if (this.#socket.readyState === this.OPEN) this.#socket.send(frame);
          else group.unsentOnClose++;
        });
      }
      close(...args) {
        if (this.readyState >= this.CLOSING) return;
        this.#closing = true;
        this.#up(0, () => this.#socket.close(...args));
      }
    };
  }

  function stats() {
    const summary = {};
    for (const [key, { samples, ...counts }] of Object.entries(totals)) {
      summary[key] = { ...counts };
      for (const [name, values] of Object.entries(samples)) summary[key][name] = distribution(values);
    }
    return {
      model: 'scheduled added delay only, excluding server, timers and FIFO waits',
      tailProbabilityPerLeg: 0.01, profiles: summary,
    };
  }
  return { wrapFetch, wrapSocket, stats };
}

module.exports = { createMobileNetwork };
