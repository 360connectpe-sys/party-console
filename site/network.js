(function (app) {
  'use strict';
  var socketJob;
  var rtcJob;
  var Peer = window.RTCPeerConnection || window.webkitRTCPeerConnection;
  var network = app.data.network;
  network.websocket = { state: 'Pendiente · se necesita un servidor WSS' };
  network.webrtc = { state: 'Pendiente · se necesita otro dispositivo' };

  function update(id, stats, state) {
    stats.state = state;
    app.byId(id + '-status').textContent = describe(stats);
    app.renderNetwork();
  }

  function describe(stats) {
    if (!stats.sent) { return stats.state; }
    return stats.state + ' · ' + stats.received + '/' + stats.sent + ' respuestas · ' +
      (stats.received ? 'RTT medio ' + stats.rttMeanMs.toFixed(1) + ' ms · jitter ' +
        (stats.jitterMs === null ? 'pendiente' : stats.jitterMs.toFixed(1) + ' ms') : 'RTT pendiente') +
      ' · expirados ' + stats.timeouts + ' · desconexiones ' + stats.disconnects +
      (stats.reconnects ? ' · reconexiones ' + stats.reconnects : '');
  }
  app.describeNetwork = describe;

  function newStats() {
    return { sent: 0, received: 0, timeouts: 0, abandoned: 0, disconnects: 0, reconnects: 0,
      rttMeanMs: null, rttMinMs: null, rttMaxMs: null, jitterMs: null };
  }

  function meter(job, id, send) {
    var stats = job.stats;
    var token = job.token || Math.random().toString(36).slice(2);
    var prefix = job.room ? 'PC0R|' + job.room + '|' + token + '|' : 'PC0|' + token + '|';
    var pending = null;
    var last = null;
    var changes = 0;
    var interval;

    function ping() {
      var now = app.now();
      if (pending && now - pending.at < 3000) { return; }
      if (pending) { stats.timeouts += 1; pending = null; }
      var message = prefix + (stats.sent + 1);
      try {
        send(message);
        stats.sent += 1;
        pending = { message: message, at: now };
        update(id, stats, job.room ? 'Conectado al relay · sala ' + job.room : 'Conectado');
      } catch (error) {
        update(id, stats, 'Error al enviar · ' + error.message);
      }
    }

    interval = setInterval(ping, 1000);
    ping();
    return {
      receive: function (message) {
        if (!pending || message !== pending.message) { return; }
        var rtt = app.now() - pending.at;
        pending = null;
        stats.received += 1;
        stats.rttMeanMs = (stats.rttMeanMs || 0) + (rtt - (stats.rttMeanMs || 0)) / stats.received;
        stats.rttMinMs = stats.rttMinMs === null ? rtt : Math.min(stats.rttMinMs, rtt);
        stats.rttMaxMs = stats.rttMaxMs === null ? rtt : Math.max(stats.rttMaxMs, rtt);
        if (last !== null) {
          changes += 1;
          var jitter = stats.jitterMs || 0;
          stats.jitterMs = jitter + (Math.abs(rtt - last) - jitter) / changes;
        }
        last = rtt;
        update(id, stats, job.room ? 'Conectado al relay · sala ' + job.room : 'Conectado');
      },
      stop: function () {
        clearInterval(interval);
        if (pending) { stats.abandoned += 1; pending = null; }
      }
    };
  }

  function stopSocket() {
    var job = socketJob;
    if (!job) { return; }
    socketJob = null;
    clearTimeout(job.retry);
    clearTimeout(job.deadline);
    if (job.meter) { job.meter.stop(); }
    if (job.socket) { job.socket.close(); }
    update('ws', job.stats, 'Desconectado por el usuario');
  }

  function connect(job) {
    if (socketJob !== job) { return; }
    var socket;
    try { socket = new WebSocket(job.url); } catch (error) {
      update('ws', job.stats, 'Error al abrir WSS · ' + error.message);
      return;
    }
    job.socket = socket;
    var opened = false;
    update('ws', job.stats, 'Abriendo conexión WSS');
    job.deadline = setTimeout(function () { socket.close(); }, 9000);
    socket.onopen = function () {
      if (socketJob !== job) { return; }
      clearTimeout(job.deadline);
      opened = true;
      if (job.openedBefore) { job.stats.reconnects += 1; }
      job.openedBefore = true;
      job.backoff = 1000;
      job.meter = meter(job, 'ws', function (message) { socket.send(message); });
    };
    socket.onmessage = function (event) {
      if (socketJob !== job || !job.meter || typeof event.data !== 'string') { return; }
      if (!job.room) { job.meter.receive(event.data); return; }
      var parts = event.data.split('|', 6);
      if (parts[0] === 'PC0R' && parts[1] === job.room && parts[2] !== job.token &&
          parts.length === 4 && /^[0-9]+$/.test(parts[3])) {
        socket.send('ACK|' + event.data);
      } else if (event.data.indexOf('ACK|PC0R|' + job.room + '|' + job.token + '|') === 0) {
        job.meter.receive(event.data.slice(4));
      }
    };
    socket.onclose = function (event) {
      if (socketJob !== job) { return; }
      clearTimeout(job.deadline);
      if (job.meter) { job.meter.stop(); job.meter = null; }
      if (opened) { job.stats.disconnects += 1; }
      job.stats.lastCloseCode = event.code;
      update('ws', job.stats, 'WSS cerrado (' + event.code + ') · reintento en ' + job.backoff / 1000 + ' s');
      job.retry = setTimeout(function () { connect(job); }, job.backoff);
      job.backoff = Math.min(15000, job.backoff * 2);
    };
  }

  app.byId('ws-start').onclick = function () {
    var url = app.byId('endpoint').value.replace(/^\s+|\s+$/g, '');
    if (!app.data.device.webSocket || !/^wss:\/\/[^\s]+$/i.test(url)) {
      app.byId('ws-status').textContent = 'Se requiere la API WebSocket y un endpoint wss:// válido.';
      return;
    }
    var room = app.byId('room').value.replace(/^\s+|\s+$/g, '');
    if (room && !/^[a-zA-Z0-9_-]{1,40}$/.test(room)) {
      app.byId('ws-status').textContent = 'La sala admite letras, números, guiones y guiones bajos.';
      return;
    }
    stopSocket();
    socketJob = { url: url, room: room, token: Math.random().toString(36).slice(2), stats: newStats(), backoff: 1000 };
    socketJob.stats.mode = room ? 'relay entre dispositivos' : 'eco de servidor';
    network.websocket = socketJob.stats;
    connect(socketJob);
  };
  app.byId('ws-stop').onclick = stopSocket;

  function rtcStatus(job, state) {
    if (rtcJob === job) { update('rtc', job.stats, state); }
  }

  function stopRtc(state) {
    var job = rtcJob;
    if (!job) { return; }
    rtcJob = null;
    clearTimeout(job.gatherDeadline);
    clearTimeout(job.connectDeadline);
    if (job.meter) { job.meter.stop(); }
    job.peer.close();
    app.byId('local').value = '';
    update('rtc', job.stats, state || 'WebRTC cerrado por el usuario');
  }

  function channel(job, pipe) {
    pipe.onopen = function () {
      if (rtcJob !== job) { return; }
      clearTimeout(job.connectDeadline);
      job.stats.channelOpened = true;
      job.meter = meter(job, 'rtc', function (message) { pipe.send(message); });
    };
    pipe.onmessage = function (event) {
      if (rtcJob !== job || typeof event.data !== 'string') { return; }
      if (/^PC0\|[a-z0-9]+\|[0-9]+$/.test(event.data)) { pipe.send('ACK|' + event.data); }
      else if (event.data.indexOf('ACK|') === 0 && job.meter) { job.meter.receive(event.data.slice(4)); }
    };
    pipe.onclose = function () {
      if (rtcJob !== job) { return; }
      if (job.meter) { job.meter.stop(); }
      rtcStatus(job, 'Canal RTC cerrado · genera una oferta nueva para reconectar');
    };
  }

  function connectionDeadline(job) {
    clearTimeout(job.connectDeadline);
    job.connectDeadline = setTimeout(function () {
      rtcStatus(job, 'Canal pendiente tras 45 s · comprueba SDP, Wi-Fi y aislamiento de clientes');
    }, 45000);
  }

  function newPeer(role) {
    if (!Peer) { throw new Error('API WebRTC no disponible'); }
    stopRtc();
    var peer = new Peer({ iceServers: [] });
    var job = { peer: peer, role: role, stats: newStats() };
    network.webrtc = job.stats;
    rtcJob = job;
    peer.ondatachannel = function (event) { channel(job, event.channel); };
    peer.oniceconnectionstatechange = function () {
      if (rtcJob !== job) { return; }
      var state = peer.iceConnectionState;
      if (state === 'connected' || state === 'completed') {
        if (job.iceDown) { job.stats.reconnects += 1; job.iceDown = false; }
        job.iceConnected = true;
      }
      if ((state === 'disconnected' || state === 'failed') && job.iceConnected && !job.iceDown) {
        job.stats.disconnects += 1;
        job.iceDown = true;
      }
      rtcStatus(job, 'ICE · ' + state + (state === 'failed' ? ' · inicia un intercambio nuevo' : ''));
    };
    return job;
  }

  function gather(job, description) {
    if (rtcJob !== job) { return; }
    var peer = job.peer;
    function publish() {
      if (rtcJob !== job || !peer.localDescription || peer.iceGatheringState !== 'complete') { return; }
      clearTimeout(job.gatherDeadline);
      var sdp = peer.localDescription.sdp;
      job.stats.localCandidates = (sdp.match(/^a=candidate:/gm) || []).length;
      app.byId('local').value = sdp;
      rtcStatus(job, job.stats.localCandidates ? 'SDP local listo para transferir' :
        'SDP disponible sin candidatos ICE locales · conexión sin verificar');
    }
    peer.onicegatheringstatechange = publish;
    peer.onicecandidate = function (event) { if (!event.candidate) { publish(); } };
    return peer.setLocalDescription(description).then(function () {
      if (rtcJob !== job) { return; }
      rtcStatus(job, 'Recopilando candidatos ICE locales');
      job.gatherDeadline = setTimeout(function () {
        rtcStatus(job, 'ICE local superó 15 s · espera o vuelve a iniciar el intercambio');
      }, 15000);
      publish();
      if (job.role === 'answer') { connectionDeadline(job); }
    });
  }

  function remoteDescription(type) {
    var sdp = app.byId('remote-sdp').value.replace(/\r?\n/g, '\r\n').replace(/\s+$/, '') + '\r\n';
    if (sdp.length > 120000 || sdp.indexOf('v=0') !== 0) { throw new Error('Pega un SDP remoto válido.'); }
    return { type: type, sdp: sdp };
  }

  function rtcAction(action) {
    var job;
    try {
      if (action === 'offer') {
        job = newPeer('offer');
        channel(job, job.peer.createDataChannel('diagnostico', { ordered: false, maxRetransmits: 0 }));
        job.peer.createOffer().then(function (description) { return gather(job, description); }).catch(failed);
      } else if (action === 'answer') {
        var offer = remoteDescription('offer');
        job = newPeer('answer');
        job.peer.setRemoteDescription(offer).then(function () {
          if (rtcJob === job) { return job.peer.createAnswer(); }
        }).then(function (description) { if (description) { return gather(job, description); } }).catch(failed);
      } else {
        job = rtcJob;
        if (!job || job.role !== 'offer') { throw new Error('Genera primero una oferta local.'); }
        job.peer.setRemoteDescription(remoteDescription('answer')).then(function () {
          if (rtcJob === job && !job.stats.channelOpened) { connectionDeadline(job); }
        }).catch(failed);
      }
    } catch (error) { failed(error); }

    function failed(error) {
      if (job && rtcJob !== job) { return; }
      update('rtc', network.webrtc, 'Error WebRTC · ' + error.message);
      app.error('WebRTC · ' + error.message);
    }
  }

  app.byId('offer').onclick = function () { rtcAction('offer'); };
  app.byId('answer').onclick = function () { rtcAction('answer'); };
  app.byId('apply').onclick = function () { rtcAction('apply'); };
  app.byId('rtc-stop').onclick = function () { stopRtc(); };
}(window.party));
