'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readdirSync, readFileSync, mkdtempSync, rmSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const { createServer: httpsServer } = require('node:https');
const { createServer: netServer } = require('node:net');
const { tmpdir } = require('node:os');
const QRCode = require('qrcode');
const { join } = require('node:path');
const { chromium } = require('playwright');
const { WebSocket } = require('ws');
const acorn = require('internal/deps/acorn/acorn/dist/acorn');
const { createPartyServer } = require('../server/index.cjs');
const { certificate } = require('./phase1-tls.cjs');

const folder = join(__dirname, '..', 'client');
for (const name of readdirSync(folder).filter(name => name.endsWith('.js'))) {
  acorn.parse(readFileSync(join(folder, name), 'utf8'), { ecmaVersion: 5 });
}

function sprite() {
  const canvas = document.getElementById('arena');
  const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  let minX = canvas.width, minY = canvas.height;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] === 101 && pixels[i + 1] === 237 && pixels[i + 2] === 186) {
      minX = Math.min(minX, (i / 4) % canvas.width);
      minY = Math.min(minY, Math.floor(i / (4 * canvas.width)));
    }
  }
  return { x: minX, y: minY };
}

async function run() {
  const staging = mkdtempSync(join(tmpdir(), 'party-pages-test-'));
  const artifact = join(staging, 'site');
  const tls = certificate();
  const types = { html: 'text/html', css: 'text/css', js: 'text/javascript' };
  const pages = httpsServer(tls, (req, res) => {
    const route = new URL(req.url, 'https://localhost').pathname;
    const match = route.match(/^\/party-console\/(play\/)?([a-z-]+\.(html|js|css))?$/);
    if (!match) { res.writeHead(404).end(); return; }
    try {
      const file = join(artifact, match[1] || '', match[2] || 'index.html');
      res.writeHead(200, { 'Content-Type': types[match[3] || 'html'] }).end(readFileSync(file));
    } catch { res.destroy(); }
  });
  let app;
  let browser;
  let inputTimer;
  try {
    pages.listen(0, '127.0.0.1');
    await once(pages, 'listening');
    const pagesOrigin = 'https://127.0.0.1:' + pages.address().port;
    const play = pagesOrigin + '/party-console/play/';
    const reservation = netServer();
    reservation.listen(0, '127.0.0.1');
    await once(reservation, 'listening');
    const relayPort = reservation.address().port;
    await new Promise(resolve => reservation.close(resolve));
    const url = 'https://127.0.0.1:' + relayPort;
    app = createPartyServer({ tls, publicOrigin: url, frontendUrl: play });
    app.server.listen(relayPort, '127.0.0.1');
    await once(app.server, 'listening');
    execFileSync(process.execPath, [join(__dirname, '..', 'scripts', 'build-pages.cjs'), artifact],
      { env: { ...process.env, PARTY_RELAY_ORIGIN: '' } });
    assert.match(readFileSync(join(artifact, 'index.html'), 'utf8'), /Diagnóstico de consola/);
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_BIN || '/usr/bin/chromium',
      args: ['--no-sandbox', '--ignore-certificate-errors']
    });
    const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const phone = await browser.newPage({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2
    });
    const errors = [];
    for (const page of [tv, phone]) {
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        const Original = window.WebSocket;
        window.WebSocket = function (url) {
          const socket = new Original(url);
          window.lastSocket = socket;
          return socket;
        };
      });
    }

    await tv.goto(play);
    await tv.click('#create');
    await tv.getByText('Introduce el origen HTTPS del servidor, sin ruta.').waitFor();
    await tv.fill('#relay-url', url);
    await tv.locator('#create').focus();
    await tv.keyboard.press('Enter');
    await tv.waitForFunction(() => document.getElementById('qr').naturalWidth === 256);
    const code = await tv.locator('#room-code').textContent();
    assert.match(code, /^[23456789A-HJ-NP-Z]{6}$/);
    const invitation = new URL(play);
    invitation.searchParams.set('room', code);
    invitation.searchParams.set('relay', url);
    const qrResponse = await tv.request.get(url + '/play/qr.png?room=' + code, { ignoreHTTPSErrors: true });
    assert.deepEqual(await qrResponse.body(), await QRCode.toBuffer(invitation.href, { width: 256, margin: 4 }));
    await phone.goto(invitation.href);
    await phone.getByRole('heading', { name: 'Mando · Jugador 1' }).waitFor();
    await tv.getByText('1 / 8 mandos conectados').waitFor();
    await phone.waitForFunction(() => document.getElementById('peer-rtt').textContent.includes('RTT '));
    await tv.waitForFunction(() => /^\d/.test(document.getElementById('frames').textContent));
    const fps = parseFloat(await tv.locator('#frames').textContent());
    assert(fps >= 20 && fps <= 32, 'FPS observado en Chromium: ' + fps);
    console.log('OK · ES5, sala WSS, QR PNG, unión por enlace y métricas visibles (' + fps + ' FPS local)');

    const cdp = await phone.context().newCDPSession(phone);
    const point = async (selector, id) => {
      const rect = await phone.locator(selector).boundingBox();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, id };
    };
    const right = await point('[data-bit="8"]', 1);
    const down = await point('[data-bit="4"]', 2);
    const action = await point('[data-bit="16"]', 3);
    const before = await tv.evaluate(sprite);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [right, down, action] });
    await phone.waitForFunction(() => document.querySelectorAll('.pad .pressed').length === 3);
    await tv.waitForFunction(({ source, before }) => {
      const pos = (0, eval)('(' + source + ')')();
      return pos.x > before.x + 10 && pos.y > before.y + 10;
    }, { source: sprite.toString(), before });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await phone.waitForFunction(() => !document.querySelector('.pad .pressed'));
    await tv.waitForTimeout(125);
    const atRelease = await tv.evaluate(sprite);
    await tv.waitForTimeout(170);
    assert.deepEqual(await tv.evaluate(sprite), atRelease);
    console.log('OK · tres toques simultáneos, movimiento diagonal y liberación');

    const auxiliary = [];
    for (let count = 0; count < 7; count += 1) {
      const socket = new WebSocket(url.replace('https:', 'wss:') + '/socket', {
        origin: pagesOrigin, rejectUnauthorized: false
      });
      await once(socket, 'open');
      const ready = once(socket, 'message');
      socket.send(JSON.stringify({ t: 'join', code }));
      assert.equal(JSON.parse((await ready)[0]).id, count + 2);
      auxiliary.push(socket);
    }
    let tick = 0;
    inputTimer = setInterval(() => {
      tick += 1;
      auxiliary.forEach((socket, index) => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ t: 'input', mask: (tick + index) % 8 < 4 ? 24 : 18 }));
        }
      });
    }, 200);
    await tv.getByText('8 / 8 mandos conectados').waitFor();
    await tv.waitForTimeout(2300);
    const loaded = await tv.locator('#frames').textContent();
    assert(parseFloat(loaded) >= 20 && parseFloat(loaded) <= 32);
    console.log('OK · ocho personajes activos en el patio local · ' + loaded);
    for (const [height, width] of [[360, 640], [480, 854], [240, 426]]) {
      await tv.selectOption('#render-size', String(height));
      await tv.waitForFunction(({ width, height }) => {
        const canvas = document.getElementById('arena');
        const metrics = document.getElementById('frames').textContent;
        return canvas.width === width && canvas.height === height && /^\d/.test(metrics) &&
          metrics.includes(width + ' × ' + height);
      }, { width, height });
      assert(parseFloat(await tv.locator('#frames').textContent()) <= 32);
      assert.equal(await tv.locator('#room-code').textContent(), code);
    }
    console.log('OK · 240p, 360p y 480p, cambio en vivo y métricas independientes');

    await phone.evaluate(() => window.lastSocket.close(4002, 'test-drop'));
    await phone.waitForFunction(() => document.getElementById('controller-rtt').textContent.includes('1 reconexiones'));
    assert.equal(await phone.locator('#player-title').textContent(), 'Mando · Jugador 1');
    await tv.evaluate(() => window.lastSocket.close(4002, 'test-drop'));
    await tv.waitForFunction(() => document.getElementById('host-rtt').textContent.includes('1 reconexiones'));
    assert.equal(await tv.locator('#room-code').textContent(), code);
    console.log('OK · reconexión automática de TV y mando con las mismas identidades');

    await phone.click('#rtc');
    await phone.waitForFunction(() => /RTT|candidatos|sin conexión|ICE directa|no disponible|rechazada|error|falló/i
      .test(document.getElementById('rtc-status').textContent), null, { timeout: 22000 });
    const rtc = await phone.locator('#rtc-status').textContent();
    console.log((rtc.includes('RTT') ? 'OK' : 'PARCIAL') + ' · ' + rtc);
    await phone.waitForFunction(() => document.getElementById('peer-rtt').textContent.includes('RTT '));
    await tv.click('#host-exit');
    await phone.getByText('La sala ya no está disponible.').waitFor();
    assert.deepEqual(errors, []);
  } finally {
    clearInterval(inputTimer);
    if (browser) await browser.close();
    if (app) await new Promise(resolve => app.close(resolve));
    pages.closeAllConnections();
    await new Promise(resolve => pages.close(resolve));
    rmSync(staging, { recursive: true, force: true });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
