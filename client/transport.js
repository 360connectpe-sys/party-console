(function () {
  'use strict';
  var client = window.partyTransport = {};
  var socket, session, intent, retries, retryTimer, timer, lastPong, nextPing, sent, relay;
  var now = function () { return performance.now ? performance.now() : Date.now(); };

  client.send = function (packet) {
    if (!socket || socket.readyState !== 1 || socket.bufferedAmount > 16384) { return false; }
    try { socket.send(JSON.stringify(packet)); return true; } catch (error) { return false; }
  };

  function connect() {
    var current;
    try { current = new WebSocket(relay.replace(/^http/, 'ws') + '/socket'); }
    catch (error) { client.onstate('unsupported'); return; }
    socket = current;
    lastPong = now();
    sent = {};
    nextPing = 0;
    client.onstate(retries ? 'retry' : 'connecting', retries);
    timer = setInterval(function () {
      if (now() - lastPong > (current.entered ? 6500 : 90000)) {
        disconnected(1006);
        current.close();
        return;
      }
      if (!session || current.readyState !== 1 || !current.entered) { return; }
      nextPing += 1;
      sent[nextPing] = now();
      delete sent[nextPing - 8];
      client.send({ t: 'ping', n: nextPing });
      if (session.id) { client.send({ t: 'tv-ping', n: nextPing }); }
    }, 1000);
    current.onopen = function () {
      if (socket !== current) { return; }
      client.send(session ? { t: 'resume', code: session.code, token: session.token } : intent);
    };
    current.onmessage = function (event) {
      if (socket !== current) { return; }
      var packet;
      try { packet = JSON.parse(event.data); } catch (error) { return; }
      if (packet.t === 'error') {
        client.stop(false);
        client.onstate('rejected', packet.code);
        return;
      }
      if (packet.t === 'ready') {
        session = { code: packet.code, token: packet.token, id: packet.id };
        current.entered = true;
        retries = 0;
        lastPong = now();
        client.onstate('ready', session);
      } else if (packet.t === 'pong' || packet.t === 'tv-pong') {
        if (packet.t === 'pong') { lastPong = now(); }
        if (Object.prototype.hasOwnProperty.call(sent, packet.n)) { client.onlatency(packet.t, now() - sent[packet.n]); }
      } else { client.onmessage(packet); }
    };
    current.onclose = function (event) { disconnected(event.code); };
    function disconnected(code) {
      if (socket !== current) { return; }
      socket = null;
      clearInterval(timer);
      if (code === 4001 || code === 4004) {
        client.stop(false);
        client.onstate('rejected', code === 4001 ? 'replaced' : 'room-closed');
        return;
      }
      retries += 1;
      var delay = Math.min(5000, 350 * Math.pow(2, retries - 1)) + Math.round(Math.random() * 180);
      client.onstate('offline', retries);
      retryTimer = setTimeout(connect, delay);
    }
  }

  client.start = function (request, saved, origin) {
    client.stop(false);
    intent = request;
    relay = origin;
    session = saved;
    retries = 0;
    if (!window.WebSocket) { client.onstate('unsupported'); return; }
    connect();
  };
  client.stop = function (leave) {
    clearTimeout(retryTimer);
    clearInterval(timer);
    if (socket) {
      if (leave) { client.send({ t: 'bye' }); }
      var current = socket;
      socket = null;
      current.close();
    }
    session = null;
  };
}());
