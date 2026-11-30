(function () {
  'use strict';
  var transport = window.partyTransport;
  var arena = window.partyArena;
  var rtc = window.partyRtc;
  var byId = function (id) { return document.getElementById(id); };
  var pad = byId('pad');
  var buttons = Array.prototype.slice.call(pad.querySelectorAll('[data-bit]'));
  var keys = { 37: 2, 38: 1, 39: 8, 40: 4, 32: 16 };
  var fingers = {};
  var held = {};
  var mouse = 0, mask = 0, sentMask = 0, scheduled;
  var session, online = false, hostOnline = false, disconnected = false;
  var drops = 0, restores = 0;
  var errors = {
    'bad-code': 'Revisa el código de seis caracteres.',
    'room-closed': 'La sala ya no está disponible.',
    expired: 'La sesión venció. Crea otra sala o vuelve a unirte.',
    full: 'La sala ya tiene ocho jugadores.',
    replaced: 'Esta sesión se recuperó en otra pestaña.',
    busy: 'El servidor alcanzó su límite de salas.'
  };
  var rtts = { pong: [], 'tv-pong': [], rtc: [] };
  var storagePrefix = 'party-console-phase1:';
  var deployment = window.partyDeployment;
  var relayField = byId('relay-url');
  var activeRelay;
  function relayOrigin(value) {
    var input = String(value || '').replace(/^\s+|\s+$/g, '');
    if (!/^https:\/\/[^\s\/@?#]+\/?$/i.test(input)) { return ''; }
    var link = document.createElement('a');
    link.href = input;
    return link.hostname && link.protocol === 'https:' ? link.protocol + '//' + link.host : '';
  }

  function queryRelay() {
    var match = location.search.match(/(?:^|[?&])relay=([^&]*)/);
    if (!match) { return ''; }
    try { return relayOrigin(decodeURIComponent(match[1])); } catch (error) { return ''; }
  }

  function selectedRelay() {
    return deployment.staticOnly ? relayOrigin(relayField.value) : location.protocol + '//' + location.host;
  }

  function sessionKey(key) { return 'session:' + (activeRelay || selectedRelay()) + ':' + key; }
  var injectedCode = (location.search.match(/(?:^|[?&])room=([23456789A-HJ-NP-Z]{6})(?:&|$)/i) || [])[1];

  function stored(key, value) {
    try {
      if (value === null) { sessionStorage.removeItem(storagePrefix + key); return null; }
      if (value !== undefined) { sessionStorage.setItem(storagePrefix + key, JSON.stringify(value)); return value; }
      return JSON.parse(sessionStorage.getItem(storagePrefix + key));
    } catch (error) { return null; }
  }

  function slot(info) { return info.id ? info.code : 'host'; }
  function show(view) {
    ['lobby', 'host', 'controller'].forEach(function (name) { byId(name).hidden = name !== view; });
  }

  function metric(label, history) {
    if (!history.length) { return label + ' · esperando muestras'; }
    var sum = 0, difference = 0;
    history.forEach(function (value, index) {
      sum += value;
      if (index) { difference += Math.abs(value - history[index - 1]); }
    });
    return label + ' · RTT ' + (sum / history.length).toFixed(1) + ' ms · jitter ' +
      (history.length > 1 ? (difference / (history.length - 1)).toFixed(1) + ' ms' : 'pendiente') +
      ' · ' + history.length + ' muestras';
  }

  function measure(channel, value) {
    var history = rtts[channel];
    history.push(value);
    if (history.length > 30) { history.shift(); }
  }

  function renderLatency() {
    var relay = metric('Servidor', rtts.pong) + ' · ' + drops + ' caídas / ' + restores + ' reconexiones';
    byId('host-rtt').textContent = relay;
    byId('controller-rtt').textContent = relay;
    byId('peer-rtt').textContent = metric('Celular ↔ TV por servidor', rtts['tv-pong']);
  }

  function flush() {
    clearTimeout(scheduled);
    scheduled = null;
    if (session && session.id && online && hostOnline && mask !== sentMask) {
      if (transport.send({ t: 'input', mask: mask })) { sentMask = mask; }
      else { scheduled = setTimeout(flush, 33); }
    }
  }

  setInterval(function () {
    if (mask && mask === sentMask && session && session.id && online && hostOnline) {
      transport.send({ t: 'input', mask: mask });
    }
  }, 350);

  function controls() {
    var next = mouse;
    Object.keys(fingers).forEach(function (id) { next |= fingers[id]; });
    Object.keys(held).forEach(function (key) { next |= held[key]; });
    if (next === mask) { return; }
    mask = next;
    buttons.forEach(function (button) {
      button.classList.toggle('pressed', !!(mask & Number(button.getAttribute('data-bit'))));
    });
    if (scheduled === null || scheduled === undefined) { scheduled = setTimeout(flush, 20); }
  }

  function release() {
    fingers = {};
    held = {};
    mouse = 0;
    controls();
    flush();
  }

  function pointBit(element) {
    while (element && element !== pad) {
      var bit = element.getAttribute && element.getAttribute('data-bit');
      if (bit) { return Number(bit); }
      element = element.parentNode;
    }
    return 0;
  }

  function touch(event) {
    if (!session || !session.id) { return; }
    event.preventDefault();
    for (var i = 0; i < event.changedTouches.length; i += 1) {
      var finger = event.changedTouches[i];
      var id = finger.identifier;
      if (event.type === 'touchstart' || (event.type === 'touchmove' && id in fingers)) {
        fingers[id] = pointBit(document.elementFromPoint(finger.clientX, finger.clientY));
      } else if (event.type === 'touchend' || event.type === 'touchcancel') {
        delete fingers[id];
      }
    }
    controls();
  }

  ['touchstart', 'touchmove', 'touchend', 'touchcancel'].forEach(function (type) {
    pad.addEventListener(type, touch, { passive: false });
  });
  pad.addEventListener('mousedown', function (event) {
    if (event.button !== 0) { return; }
    event.preventDefault();
    mouse = pointBit(event.target);
    controls();
  });
  window.addEventListener('mouseup', function () { mouse = 0; controls(); });
  window.addEventListener('blur', release);
  window.addEventListener('pagehide', release);
  document.addEventListener('visibilitychange', function () { if (document.hidden) { release(); } });

  document.addEventListener('keydown', function (event) {
    var code = event.keyCode;
    if (session && session.id && keys[code]) {
      event.preventDefault();
      held[code] = keys[code];
      controls();
      return;
    }
    if (!(code >= 37 && code <= 40) || event.target.tagName === 'INPUT' ||
        (event.target.tagName === 'SELECT' && (code === 38 || code === 40))) { return; }
    var nodes = Array.prototype.filter.call(document.querySelectorAll('a[href],button,input,select'), function (node) {
      return !node.disabled && node.offsetWidth > 0;
    });
    var index = nodes.indexOf(document.activeElement);
    var step = code === 37 || code === 38 ? -1 : 1;
    var next = index < 0 ? (step === 1 ? 0 : nodes.length - 1) : index + step;
    if (nodes[next]) { event.preventDefault(); nodes[next].focus(); }
  });
  document.addEventListener('keyup', function (event) {
    if (event.keyCode in held) { delete held[event.keyCode]; controls(); }
  });

  function resetLatency() {
    rtts = { pong: [], 'tv-pong': [], rtc: [] };
    byId('rtc-status').textContent = rtc.available ? 'Prueba directa opcional. El mando sigue usando el servidor.' :
      'API WebRTC no disponible.';
    renderLatency();
  }

  function reset() {
    online = hostOnline = false;
    release();
    sentMask = 0;
    rtc.reset();
    arena.stop();
    session = null;
    show('lobby');
    activeRelay = null;
    updateResume();
  }

  function start(request, saved) {
    if (session) { transport.stop(true); reset(); }
    activeRelay = selectedRelay();
    if (!activeRelay) {
      byId('status').textContent = 'Introduce el origen HTTPS del servidor, sin ruta.';
      relayField.focus();
      return;
    }
    if (deployment.staticOnly) {
      relayField.value = activeRelay;
      stored('relay', activeRelay);
    }
    drops = restores = 0;
    disconnected = false;
    session = saved || null;
    resetLatency();
    transport.start(request, saved, activeRelay);
  }

  function join(code) {
    byId('code').value = code;
    start({ t: 'join', code: code }, stored(sessionKey(code)));
  }

  function leave() {
    if (session) { stored(sessionKey(slot(session)), null); }
    transport.stop(true);
    reset();
    byId('status').textContent = 'Saliste de la sala.';
  }

  byId('create').onclick = function () { start({ t: 'create' }); };
  byId('resume').onclick = function () {
    var saved = stored(sessionKey('host'));
    if (saved) { start({ t: 'create' }, saved); }
  };
  byId('join').onsubmit = function (event) {
    event.preventDefault();
    var code = byId('code').value.replace(/\s/g, '').toUpperCase();
    if (!/^[23456789A-HJ-NP-Z]{6}$/.test(code)) { byId('status').textContent = errors['bad-code']; return; }
    join(code);
  };
  byId('host-exit').onclick = byId('controller-exit').onclick = leave;

  transport.onstate = function (state, detail) {
    var status = byId('status');
    if (state === 'ready') {
      var first = !online && !disconnected;
      if (disconnected) { restores += 1; disconnected = false; resetLatency(); }
      online = true;
      session = detail;
      stored(sessionKey(slot(session)), session);
      status.textContent = '';
      if (session.id) {
        show('controller');
        byId('player-title').textContent = 'Mando · Jugador ' + session.id;
        byId('controller-status').textContent = 'Sala ' + session.code;
      } else {
        show('host');
        byId('host-status').textContent = 'Sala activa';
        byId('room-code').textContent = session.code;
        byId('qr').src = activeRelay + '/play/qr.png?room=' + session.code;
        if (first) {
          try { arena.start(); } catch (error) { status.textContent = 'No se pudo iniciar el escenario · ' + error.message; }
          byId('host-exit').focus();
        }
      }
      return;
    }

    if (state === 'rejected' || state === 'unsupported') {
      if (session) { stored(sessionKey(slot(session)), null); }
      reset();
      status.textContent = state === 'unsupported' ? 'WebSocket no está disponible en este navegador.' :
        (errors[detail] || 'El servidor rechazó la conexión.') +
        (detail === 'expired' ? ' Inténtalo de nuevo sin recuperar la sesión.' : '');
      return;
    }

    if (state === 'offline') {
      if (online) { drops += 1; disconnected = true; renderLatency(); }
      online = hostOnline = false;
      release();
      sentMask = 0;
      arena.neutral();
      rtc.reset();
      if (session && session.id) { byId('rtc-status').textContent = 'Prueba WebRTC detenida por la desconexión.'; }
      var target = session ? byId(session.id ? 'controller-status' : 'host-status') : status;
      target.textContent = 'Conexión perdida. Reintentando…';
    } else if (!session) {
      status.textContent = state === 'retry' ? 'Reconectando…' :
        deployment.staticOnly ? 'Conectando al servidor… El primer acceso puede tardar cerca de un minuto.' : 'Conectando…';
    }
  };

  transport.onmessage = function (packet) {
    if (!session) { return; }
    if (packet.t === 'roster') {
      if (session.id) {
        if (hostOnline && !packet.hostOnline) { release(); rtc.reset(); rtts['tv-pong'] = []; renderLatency(); }
        hostOnline = packet.hostOnline;
        byId('controller-status').textContent = 'Sala ' + session.code + (hostOnline ? ' · TV conectado' : ' · esperando al TV');
      } else {
        arena.roster(packet.players);
        var count = packet.players.filter(function (player) { return player.online; }).length;
        byId('players').textContent = count + ' / 8 mandos conectados';
        rtc.roster(packet.players);
      }
    } else if (packet.t === 'input' && !session.id) {
      arena.input(packet.id, packet.mask);
    } else if (packet.t === 'tv-ping' && !session.id) {
      transport.send({ t: 'tv-pong', id: packet.id, n: packet.n });
    } else if (packet.t === 'signal') {
      rtc.signal(packet, !session.id);
    } else if (packet.t === 'reset-peer') {
      release();
      sentMask = 0;
      rtc.reset();
    }
  };

  transport.onlatency = function (channel, value) { measure(channel, value); renderLatency(); };

  byId('rtc').disabled = !rtc.available;
  if (!rtc.available) { byId('rtc-status').textContent = 'API WebRTC no disponible.'; }
  byId('rtc').onclick = function () {
    if (!session || !online || !hostOnline) { rtc.status('Conecta primero el TV y el mando por WebSocket.'); return; }
    rtts.rtc = [];
    rtc.start(session.id);
  };
  rtc.status = function (text) { byId('rtc-status').textContent = text; };
  rtc.sample = function (value) {
    measure('rtc', value);
    rtc.status(metric('WebRTC directo', rtts.rtc));
  };

  function updateResume() { byId('resume').hidden = !stored(sessionKey('host')); }

  var renderSize = byId('render-size');
  var savedSize = stored('resolution');
  if (/^(240|360|480)$/.test(savedSize || '')) { renderSize.value = savedSize; }
  function applySize() {
    arena.resolution(renderSize.value);
    stored('resolution', renderSize.value);
  }
  renderSize.onchange = applySize;
  applySize();

  if (deployment.staticOnly) {
    byId('relay-config').hidden = false;
    relayField.value = queryRelay() || relayOrigin(deployment.relayOrigin) || relayOrigin(stored('relay'));
    relayField.oninput = updateResume;
  }
  updateResume();
  if (injectedCode) {
    byId('code').value = injectedCode.toUpperCase();
    if (selectedRelay()) { join(byId('code').value); }
  }
}());
