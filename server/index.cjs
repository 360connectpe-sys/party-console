'use strict';

const { createServer: httpServer } = require('node:http');
const { createServer: httpsServer } = require('node:https');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { randomBytes, randomInt } = require('node:crypto');
const { WebSocketServer, WebSocket } = require('ws');
const QRCode = require('qrcode');

const root = join(__dirname, '..');
const assets = new Map([
  ['/', 'site/index.html'], ['/index.html', 'site/index.html'],
  ...['boot.js', 'device.js', 'graphics.js', 'network.js', 'report.js', 'style.css'].map(name => ['/' + name, 'site/' + name]),
  ['/play/', 'client/index.html'],
  ...['app.js', 'arena.js', 'transport.js', 'rtc.js', 'style.css', 'deployment.js'].map(name => ['/play/' + name, 'client/' + name])
]);
const mime = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const codePattern = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/;
const tokenPattern = /^[a-f0-9]{48}$/;
const maxBuffered = 64 * 1024;

function createPartyServer(options = {}) {
  const { tls, publicOrigin, frontendUrl, graceMs = 120000, maxRooms = 100, heartbeatMs = 10000, inputLeaseMs = 1200 } = options;
  if (publicOrigin && (new URL(publicOrigin).origin !== publicOrigin || !/^https?:\/\//.test(publicOrigin))) {
    throw new Error('PUBLIC_ORIGIN debe ser un origen HTTP(S) sin barra final');
  }
  const frontend = frontendUrl ? new URL(frontendUrl) : null;
  if (frontend && (frontend.protocol !== 'https:' || frontend.username || frontend.password ||
    frontend.search || frontend.hash || !frontend.pathname.endsWith('/'))) {
    throw new Error('FRONTEND_URL debe ser una URL HTTPS, sin consulta ni fragmento y con barra final');
  }
  if (frontend && !publicOrigin?.startsWith('https://')) {
    throw new Error('FRONTEND_URL requiere PUBLIC_ORIGIN o RENDER_EXTERNAL_URL con HTTPS');
  }
  const rooms = new Map();
  const qrCache = new Map();
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 16384, perMessageDeflate: false });
  const server = tls ? httpsServer(tls, serve) : httpServer(serve);
  const originFor = req => publicOrigin || (tls ? 'https://' : 'http://') + req.headers.host;

  function serve(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { res.writeHead(400).end(); return; }
    if (url.pathname === '/play') { res.writeHead(308, { Location: '/play/' + url.search }).end(); return; }
    if (url.pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }).end(req.method === 'HEAD' ? undefined : 'ok'); return; }
    if (url.pathname === '/play/qr.png') {
      const code = url.searchParams.get('room');
      if (!codePattern.test(code || '') || !rooms.has(code)) { res.writeHead(404).end(); return; }
      let target;
      try {
        const invitation = new URL(frontend ? frontend.href : '/play/', originFor(req));
        invitation.searchParams.set('room', code);
        if (frontend) invitation.searchParams.set('relay', publicOrigin);
        target = invitation.href;
      }
      catch { res.writeHead(400).end(); return; }
      const cached = qrCache.get(code);
      const png = cached?.target === target ? cached.png : QRCode.toBuffer(target, { width: 256, margin: 4 });
      qrCache.set(code, { target, png });
      png.then(image => {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' })
          .end(req.method === 'HEAD' ? undefined : image);
      }).catch(() => res.writeHead(500).end());
      return;
    }
    const file = assets.get(url.pathname);
    if (!file) { res.writeHead(404).end(); return; }
    try {
      const body = readFileSync(join(root, file));
      res.writeHead(200, { 'Content-Type': mime[file.split('.').pop()], 'Cache-Control': 'no-cache' })
        .end(req.method === 'HEAD' ? undefined : body);
    } catch { res.writeHead(500).end(); }
  }

  function send(ws, packet) {
    if (ws?.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > maxBuffered) { ws.terminate(); return; }
    ws.send(JSON.stringify(packet));
  }

  function error(ws, code) { send(ws, { t: 'error', code }); }

  function roster(room) {
    const packet = { t: 'roster', hostOnline: !!room.host.ws, players: [] };
    for (const player of room.players.values()) packet.players.push({ id: player.id, online: !!player.ws });
    send(room.host.ws, packet);
    for (const player of room.players.values()) send(player.ws, packet);
  }

  function input(room, member, mask) {
    clearTimeout(member.inputLease);
    if (mask) { member.inputLease = setTimeout(() => input(room, member, 0), inputLeaseMs); }
    if (member.mask === mask) return;
    member.mask = mask;
    send(room.host.ws, { t: 'input', id: member.id, mask });
  }

  function attach(room, member, ws) {
    const previous = member.ws;
    member.ws = ws;
    member.until = Infinity;
    ws.session = { room, member };
    if (previous) previous.close(4001, 'session replaced');
    if (member.id) input(room, member, 0);
    // Clear controls on host resume until players resend their current state.
    if (!member.id) for (const player of room.players.values()) input(room, player, 0);
    send(ws, { t: 'ready', code: room.code, token: member.token, id: member.id });
    roster(room);
    if (!member.id) for (const player of room.players.values()) send(player.ws, { t: 'reset-peer' });
  }

  function detach(ws) {
    const session = ws.session;
    if (!session || session.member.ws !== ws) return;
    const { room, member } = session;
    member.ws = null;
    member.until = Date.now() + graceMs;
    if (member.id) input(room, member, 0);
    roster(room);
  }

  function newMember(id) { return { id, token: randomBytes(24).toString('hex'), ws: null, until: Infinity, mask: 0 }; }

  function createRoom(ws) {
    if (rooms.size >= maxRooms) { error(ws, 'busy'); return; }
    let code;
    do { code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join(''); } while (rooms.has(code));
    const room = { code, host: newMember(0), players: new Map() };
    rooms.set(code, room);
    attach(room, room.host, ws);
  }

  function removeRoom(room) {
    rooms.delete(room.code);
    qrCache.delete(room.code);
    for (const player of room.players.values()) {
      clearTimeout(player.inputLease);
      error(player.ws, 'room-closed');
      player.ws?.close(4004, 'room closed');
    }
  }

  function prune(room, now) {
    if (room.host.until <= now) { removeRoom(room); return false; }
    let changed = false;
    for (const player of room.players.values()) {
      if (player.until <= now) { room.players.delete(player.id); changed = true; }
    }
    if (changed) roster(room);
    return true;
  }

  function enter(ws, packet) {
    if (packet.t === 'create') { createRoom(ws); return; }
    if (!codePattern.test(typeof packet.code === 'string' ? packet.code : '')) { error(ws, 'bad-code'); return; }
    const room = rooms.get(packet.code);
    if (!room || !prune(room, Date.now())) { error(ws, 'room-closed'); return; }
    if (packet.t === 'resume') {
      if (typeof packet.token !== 'string' || !tokenPattern.test(packet.token)) { error(ws, 'expired'); return; }
      const member = [room.host, ...room.players.values()].find(entry => entry.token === packet.token);
      if (!member) { error(ws, 'expired'); return; }
      attach(room, member, ws);
      return;
    }
    if (packet.t !== 'join') { error(ws, 'protocol'); return; }
    let id = 1;
    while (room.players.has(id)) id += 1;
    if (id > 8) { error(ws, 'full'); return; }
    const player = newMember(id);
    room.players.set(id, player);
    attach(room, player, ws);
  }

  function receive(ws, packet) {
    if (!packet || typeof packet !== 'object') return;
    if (!ws.session) {
      if (['create', 'resume', 'join'].includes(packet.t)) enter(ws, packet);
      return;
    }
    const { room, member } = ws.session;
    if (member.ws !== ws || !rooms.has(room.code)) return;
    if (packet.t === 'ping' && Number.isSafeInteger(packet.n)) {
      send(ws, { t: 'pong', n: packet.n });
    } else if (packet.t === 'tv-ping' && member.id && Number.isSafeInteger(packet.n)) {
      send(room.host.ws, { t: 'tv-ping', id: member.id, n: packet.n });
    } else if (packet.t === 'tv-pong' && !member.id && Number.isSafeInteger(packet.n)) {
      send(room.players.get(packet.id)?.ws, { t: 'tv-pong', n: packet.n });
    } else if (packet.t === 'input' && member.id && Number.isInteger(packet.mask) && packet.mask >= 0 && packet.mask < 32) {
      input(room, member, packet.mask);
    } else if (packet.t === 'bye') {
      if (!member.id) removeRoom(room);
      else {
        input(room, member, 0);
        room.players.delete(member.id);
        roster(room);
      }
      member.ws = null;
      ws.close(1000);
    } else if (packet.t === 'signal' && ['offer', 'answer', 'stop'].includes(packet.kind) &&
      typeof packet.attempt === 'string' && /^[a-z0-9]{6,32}$/.test(packet.attempt) &&
      (packet.kind === 'stop' || (typeof packet.sdp === 'string' && packet.sdp.length <= 12000 && packet.sdp.startsWith('v=0')))) {
      const target = member.id ? room.host : room.players.get(packet.id);
      if (!target || (packet.kind === 'offer' && !member.id) || (packet.kind === 'answer' && member.id)) return;
      send(target.ws, { t: 'signal', id: member.id || target.id, kind: packet.kind, attempt: packet.attempt, sdp: packet.sdp });
    }
  }

  server.on('upgrade', (req, socket, head) => {
    const origin = req.headers.origin;
    if (req.url !== '/socket' || !origin || (origin !== originFor(req) && origin !== frontend?.origin)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(req, socket, head, ws => sockets.emit('connection', ws));
  });
  sockets.on('connection', ws => {
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => {});
    ws.on('close', () => detach(ws));
    const handshake = setTimeout(() => { if (!ws.session) ws.close(4000, 'join timeout'); }, 10000);
    ws.once('close', () => clearTimeout(handshake));
    let windowStart = Date.now();
    let count = 0;
    ws.on('message', (bytes, binary) => {
      const now = Date.now();
      if (now - windowStart >= 1000) { windowStart = now; count = 0; }
      if (++count > 100) { ws.close(4008, 'message limit'); return; }
      if (binary) return;
      let packet;
      try { packet = JSON.parse(bytes.toString()); } catch { return; }
      receive(ws, packet);
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of sockets.clients) {
      if (!ws.alive) ws.terminate();
      else if (ws.readyState === WebSocket.OPEN) { ws.alive = false; ws.ping(); }
    }
    const now = Date.now();
    for (const room of rooms.values()) prune(room, now);
  }, heartbeatMs);
  heartbeat.unref();
  server.once('close', () => clearInterval(heartbeat));
  return {
    server,
    close(callback) {
      for (const room of rooms.values()) {
        for (const player of room.players.values()) clearTimeout(player.inputLease);
      }
      for (const ws of sockets.clients) ws.terminate();
      sockets.close();
      server.close(callback);
    }
  };
}

if (require.main === module) {
  const { TLS_CERT, TLS_KEY, FRONTEND_URL, RENDER_EXTERNAL_URL, PORT = 3000, HOST = '127.0.0.1' } = process.env;
  const publicOrigin = process.env.PUBLIC_ORIGIN || RENDER_EXTERNAL_URL;
  if (!!TLS_CERT !== !!TLS_KEY) throw new Error('Configura TLS_CERT y TLS_KEY juntos');
  const tls = TLS_CERT ? { cert: readFileSync(TLS_CERT), key: readFileSync(TLS_KEY), minVersion: 'TLSv1.2' } : undefined;
  const app = createPartyServer({ tls, publicOrigin, frontendUrl: FRONTEND_URL });
  app.server.listen(Number(PORT), HOST, () => console.log('Party Console en ' + (publicOrigin || (tls ? 'https://' : 'http://') + HOST + ':' + app.server.address().port)));
}
module.exports = { createPartyServer };
