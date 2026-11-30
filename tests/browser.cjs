const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { mkdtempSync, readdirSync, readFileSync, rmSync } = require('node:fs');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require('playwright');
const acorn = require('internal/deps/acorn/acorn/dist/acorn');

const site = join(__dirname, '..', 'site');
for (const name of readdirSync(site).filter(name => name.endsWith('.js'))) {
  acorn.parse(readFileSync(join(site, name), 'utf8'), { ecmaVersion: 5 });
}
console.log('OK · sintaxis ES5');

const files = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
const server = createServer((req, res) => {
  const name = req.url === '/' ? 'index.html' : req.url.slice(1);
  if (!/^[a-z]+\.(html|css|js)$/.test(name)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const body = readFileSync(join(site, name));
    res.writeHead(200, { 'Content-Type': files[name.slice(name.lastIndexOf('.'))] }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});

async function test() {
  const dir = mkdtempSync(join(tmpdir(), 'party-test-'));
  let browser;
  let relay;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port;
    const cert = join(dir, 'cert.pem');
    const key = join(dir, 'key.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj',
      '/CN=localhost', '-keyout', key, '-out', cert, '-days', '1'], { stdio: 'ignore' });
    relay = spawn('python3', [join(__dirname, 'relay.py'), cert, key], { stdio: ['ignore', 'pipe', 'inherit'] });
    const [port] = await Promise.race([
      once(relay.stdout, 'data'),
      once(relay, 'exit').then(() => { throw new Error('El relay de prueba terminó antes de arrancar'); })
    ]);
    const ws = 'wss://127.0.0.1:' + String(port).trim();
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_BIN || '/usr/bin/chromium',
      args: ['--no-sandbox', '--ignore-certificate-errors', '--disable-features=WebRtcHideLocalIpsWithMdns',
        '--enable-unsafe-swiftshader']
    });
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const errors = [];
    for (const client of [page, mobile]) {
      client.on('pageerror', error => errors.push(error.message));
      await client.goto(url);
      await client.waitForFunction(() => party.data.device.webgl2 !== undefined);
      assert(await client.evaluate(() => party.data.device.canvas2d && party.data.device.animationFrameCallback));
      assert(await client.evaluate(() => party.data.network.websocket.state.startsWith('Pendiente')));
    }
    await page.locator('#remote').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'resolution');
    assert(await page.evaluate(() => party.data.remote.some(key => key.includes('39'))));
    await page.click('#sound');
    await page.waitForFunction(() => /Tono ejecutado/.test(party.data.device.audioPlayback));
    await page.click('#fullscreen');
    await page.waitForFunction(() => party.data.device.fullscreenEntered);
    await page.evaluate(() => document.exitFullscreen());
    console.log('OK · diagnóstico, teclado, audio y pantalla completa');

    await page.fill('#endpoint', ws);
    await page.click('#ws-start');
    await page.waitForFunction(() => party.data.network.websocket.reconnects === 1 &&
      party.data.network.websocket.received >= 2);
    assert.equal(await page.evaluate(() => party.data.network.websocket.disconnects), 1);
    await page.click('#ws-stop');
    for (const client of [page, mobile]) {
      await client.fill('#endpoint', ws);
      await client.fill('#room', 'local');
      await client.click('#ws-start');
    }
    for (const client of [page, mobile]) {
      await client.waitForFunction(() => party.data.network.websocket.received >= 2);
      assert(Number.isFinite(await client.evaluate(() => party.data.network.websocket.jitterMs)));
    }
    await page.click('#ws-stop');
    await mobile.click('#ws-stop');
    console.log('OK · WSS local con TLS, eco, reconexión y relay entre dos navegadores');

    await page.click('#offer');
    await page.waitForFunction(() => party.data.network.webrtc.localCandidates !== undefined);
    const candidates = await page.evaluate(() => party.data.network.webrtc.localCandidates);
    if (candidates) {
      await mobile.fill('#remote-sdp', await page.inputValue('#local'));
      await mobile.click('#answer');
      await mobile.waitForFunction(() => document.getElementById('local').value.includes('a=candidate'));
      await page.fill('#remote-sdp', await mobile.inputValue('#local'));
      await page.click('#apply');
      await page.waitForFunction(() => party.data.network.webrtc.received >= 2);
      await mobile.waitForFunction(() => party.data.network.webrtc.received >= 2);
      await mobile.click('#rtc-stop');
      console.log('OK · canal WebRTC real entre dos navegadores locales');
    } else {
      assert((await page.locator('#rtc-status').textContent()).includes('sin candidatos ICE'));
      if (process.env.REQUIRE_RTC === '1') throw new Error('Chromium no proporcionó candidatos ICE');
      console.log('PARCIAL · WebRTC generó SDP; Chromium no proporcionó candidatos ICE para abrir el canal');
    }
    await page.click('#rtc-stop');
    await mobile.close();

    await page.click('#soak');
    await page.click('#stop');
    assert.equal(await page.evaluate(() => party.data.graphics[0].state), 'cancelada');
    await page.click('#run');
    await page.waitForFunction(() => party.data.graphics.length === 21, null, { timeout: 120000 });
    const results = await page.evaluate(() => party.data.graphics.slice(1));
    assert.deepEqual([...new Set(results.map(row => row.width))], [426, 640, 854, 1280, 1920]);
    assert(results.every(row => row.state === 'completa' && row.players === 8 && row.frames > 0 &&
      row.p99Ms >= row.p95Ms && row.p95Ms >= row.p50Ms && row.fps > 0));
    console.log('OK · 20 etapas reales en Chromium local');

    // Advance the measurement clock while yielding each frame to the browser.
    await page.evaluate(() => {
      let elapsed = 0;
      party.now = () => elapsed;
      party.raf = callback => setTimeout(() => { elapsed += 125; callback(); }, 0);
    });
    await page.click('#soak');
    await page.waitForFunction(() => party.data.graphics.length === 22, null, { timeout: 45000 });
    const soak = await page.evaluate(() => party.data.graphics[21]);
    assert.equal(soak.state, 'completa');
    assert(soak.durationMs >= 299750);
    await page.evaluate(() => {
      let elapsed = 0;
      party.now = () => elapsed;
      party.raf = callback => setTimeout(() => { elapsed += 2000; callback(); }, 0);
    });
    await page.click('#run');
    await page.waitForFunction(() => party.data.graphics.length === 23);
    assert.equal(await page.evaluate(() => party.data.graphics[22].state), 'protección de rendimiento');
    console.log('OK · cancelación, prueba de 5 min con reloj acelerado y protección');

    await page.evaluate(() => setTimeout(() => { throw new Error('error deliberado de prueba'); }, 0));
    await page.waitForFunction(() => party.data.errors.some(error => error.includes('error deliberado de prueba')));
    await page.click('#export');
    const report = JSON.parse(await page.inputValue('#json'));
    assert.equal(report.graphics.length, 23);
    assert.equal(report.network.websocket.mode, 'relay entre dispositivos');
    assert(candidates ? report.network.webrtc.received >= 2 : report.network.webrtc.received === 0);
    assert(errors.every(message => message === 'error deliberado de prueba'));
    assert((await page.locator('#download').getAttribute('href')).startsWith('blob:'));
    console.log('OK · informe, captura de errores y exportación JSON');
  } finally {
    if (browser) await browser.close();
    if (relay) relay.kill();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test().catch(error => { console.error(error); process.exitCode = 1; });
