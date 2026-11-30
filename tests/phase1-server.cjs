'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { get } = require('node:https');
const { WebSocket } = require('ws');
const { createPartyServer } = require('../server/index.cjs');

const { certificate } = require('./phase1-tls.cjs');

async function setup(options) {
  const app = createPartyServer(options);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const base = (options.tls ? 'https' : 'http') + '://127.0.0.1:' + app.server.address().port;
  return { base, close: () => new Promise(resolve => app.close(resolve)) };
}

async function client(base, { origin = base } = {}) {
  const ws = new WebSocket(base.replace(/^http/, 'ws') + '/socket', {
    origin, rejectUnauthorized: false
  });
  const inbox = [];
  ws.on('message', bytes => inbox.push(JSON.parse(bytes)));
  await once(ws, 'open');
  return {
    ws,
    send(packet) { ws.send(JSON.stringify(packet)); },
    async take(predicate) {
      const until = Date.now() + 3000;
      while (Date.now() < until) {
        const index = inbox.findIndex(predicate);
        if (index >= 0) return inbox.splice(index, 1)[0];
        await new Promise(resolve => setTimeout(resolve, 8));
      }
      throw new Error('Mensaje esperado no recibido. Cola ' + JSON.stringify(inbox));
    }
  };
}

function download(base, path) {
  return new Promise((resolve, reject) => {
    get(base + path, { rejectUnauthorized: false }, res => {
      const buffers = [];
      res.on('data', bytes => buffers.push(bytes));
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], bytes: Buffer.concat(buffers) }));
      res.on('error', reject);
    }).on('error', reject);
  });
}

test('TLS, código, PNG, ocho jugadores, RTT y reanudación WSS', { timeout: 12000 }, async t => {
  const app = await setup({ tls: certificate() });
  t.after(app.close);
  const tv = await client(app.base);
  tv.send({ t: 'create' });
  const host = await tv.take(packet => packet.t === 'ready');
  assert.match(host.code, /^[23456789A-HJ-NP-Z]{6}$/);
  assert.equal(host.id, 0);
  const qr = await download(app.base, '/play/qr.png?room=' + host.code);
  assert.equal(qr.status, 200);
  assert.equal(qr.type, 'image/png');
  assert.deepEqual([...qr.bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.match((await download(app.base, '/')).bytes.toString(), /Diagnóstico de consola/);
  await assert.rejects(client(app.base, { origin: 'https://external.example' }), /403/);

  const players = [];
  for (let i = 1; i <= 8; i += 1) {
    const player = await client(app.base);
    player.send({ t: 'join', code: host.code });
    const identity = await player.take(packet => packet.t === 'ready');
    assert.equal(identity.id, i);
    assert.notEqual(identity.token, host.token);
    players.push({ player, identity });
  }
  const ninth = await client(app.base);
  ninth.send({ t: 'join', code: host.code });
  assert.equal((await ninth.take(packet => packet.t === 'error')).code, 'full');
  ninth.send({ t: 'resume', code: host.code, token: '0'.repeat(48) });
  assert.equal((await ninth.take(packet => packet.t === 'error')).code, 'expired');

  const { player, identity } = players[0];
  player.send({ t: 'input', id: 8, mask: 24 });
  assert.deepEqual(await tv.take(packet => packet.t === 'input'), { t: 'input', id: 1, mask: 24 });
  player.send({ t: 'ping', n: 25 });
  assert.deepEqual(await player.take(packet => packet.t === 'pong'), { t: 'pong', n: 25 });
  player.send({ t: 'tv-ping', id: 8, n: 26 });
  assert.deepEqual(await tv.take(packet => packet.t === 'tv-ping'), { t: 'tv-ping', n: 26, id: 1 });
  tv.send({ t: 'tv-pong', id: 1, n: 26 });
  assert.deepEqual(await player.take(packet => packet.t === 'tv-pong'), { t: 'tv-pong', n: 26 });
  player.send({ t: 'signal', kind: 'offer', attempt: 'abcd1234', id: 8, sdp: 'v=0\r\n' });
  assert.equal((await tv.take(packet => packet.t === 'signal')).id, 1);
  player.ws.terminate();
  assert.deepEqual(await tv.take(packet => packet.t === 'input'), { t: 'input', id: 1, mask: 0 });
  const resumed = await client(app.base);
  resumed.send({ t: 'resume', code: host.code, token: identity.token });
  assert.deepEqual(await resumed.take(packet => packet.t === 'ready'), identity);

  tv.ws.terminate();
  await resumed.take(packet => packet.t === 'roster' && packet.hostOnline === false);
  const tvBack = await client(app.base);
  tvBack.send({ t: 'resume', code: host.code, token: host.token });
  assert.deepEqual(await tvBack.take(packet => packet.t === 'ready'), host);
  await resumed.take(packet => packet.t === 'reset-peer');
  tvBack.send({ t: 'bye' });
  assert.equal((await resumed.take(packet => packet.t === 'error')).code, 'room-closed');
  assert.equal((await download(app.base, '/play/qr.png?room=' + host.code)).status, 404);
});

test('caducan las entradas y se recupera el asiento tras expirar la reserva', { timeout: 7000 }, async t => {
  const app = await setup({ graceMs: 100, heartbeatMs: 40, inputLeaseMs: 70 });
  t.after(app.close);
  const tv = await client(app.base);
  tv.send({ t: 'create' });
  const { code } = await tv.take(packet => packet.t === 'ready');
  const player = await client(app.base);
  player.send({ t: 'join', code });
  const previous = await player.take(packet => packet.t === 'ready');
  await tv.take(packet => packet.t === 'roster' && packet.players.some(entry => entry.online));
  await tv.take(packet => packet.t === 'roster' && packet.players.length === 0);
  player.send({ t: 'input', mask: 8 });
  assert.equal((await tv.take(packet => packet.t === 'input')).mask, 8);
  assert.equal((await tv.take(packet => packet.t === 'input')).mask, 0);
  player.ws.terminate();
  await tv.take(packet => packet.t === 'roster' && packet.players.some(entry => !entry.online));
  await tv.take(packet => packet.t === 'roster' && packet.players.length === 0);
  const next = await client(app.base);
  next.send({ t: 'resume', code, token: previous.token });
  assert.equal((await next.take(packet => packet.t === 'error')).code, 'expired');
  next.send({ t: 'join', code });
  const replacement = await next.take(packet => packet.t === 'ready');
  assert.equal(replacement.id, previous.id);
  assert.notEqual(replacement.token, previous.token);
});
