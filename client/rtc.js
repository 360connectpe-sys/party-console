(function () {
  'use strict';
  var transport = window.partyTransport;
  var Peer = window.RTCPeerConnection || window.webkitRTCPeerConnection;
  var sessions = {};
  var rtc = window.partyRtc = { available: !!Peer };

  function send(job, kind, sdp) {
    return transport.send({ t: 'signal', kind: kind, sdp: sdp, id: job.id, attempt: job.attempt });
  }

  function alive(job) { return sessions[job.id] === job; }

  function close(id, notify) {
    var job = sessions[id];
    if (!job) { return; }
    delete sessions[id];
    clearTimeout(job.deadline);
    clearInterval(job.timer);
    if (notify) { send(job, 'stop'); }
    job.peer.close();
  }

  function fail(job, text) {
    if (!alive(job)) { return; }
    close(job.id, true);
    if (job.client) { rtc.status(text); }
  }

  function newPeer(id, client, attempt) {
    close(id, false);
    var peer = new Peer({ iceServers: [] });
    var job = { id: id, client: client, peer: peer, attempt: attempt };
    sessions[id] = job;
    job.deadline = setTimeout(function () { fail(job, 'WebRTC sin conexión tras 15 s.'); }, 15000);
    peer.oniceconnectionstatechange = function () {
      if (peer.iceConnectionState === 'failed') { fail(job, 'Falló la conexión ICE directa.'); }
    };
    return job;
  }

  function publish(job, description, kind) {
    if (!alive(job)) { return; }
    var peer = job.peer;
    var sent = false;
    function gathered() {
      if (sent || !alive(job) || peer.iceGatheringState !== 'complete' || !peer.localDescription) { return; }
      sent = true;
      var sdp = peer.localDescription.sdp;
      if (!/^a=candidate:/m.test(sdp)) {
        fail(job, 'WebRTC no encontró candidatos ICE locales.');
      } else if (!send(job, kind, sdp)) {
        fail(job, 'La señalización WSS se interrumpió.');
      }
    }
    peer.onicegatheringstatechange = gathered;
    peer.onicecandidate = function (event) { if (!event.candidate) { gathered(); } };
    return peer.setLocalDescription(description).then(gathered);
  }

  function channel(job, pipe) {
    pipe.onopen = function () {
      if (!alive(job) || !job.client) { return; }
      rtc.status('Canal WebRTC directo abierto. Esperando respuesta…');
      var sequence = 0;
      var pending;
      function ping() {
        sequence += 1;
        pending = { key: String(sequence), time: performance.now() };
        if (pipe.readyState === 'open') { pipe.send('P' + pending.key); }
      }
      job.timer = setInterval(ping, 1000);
      pipe.onmessage = function (event) {
        if (!pending || event.data !== 'A' + pending.key) { return; }
        clearTimeout(job.deadline);
        job.deadline = setTimeout(function () { fail(job, 'El canal directo dejó de responder.'); }, 5000);
        rtc.sample(performance.now() - pending.time);
        pending = null;
      };
      ping();
    };
    if (!job.client) {
      pipe.onopen = function () { clearTimeout(job.deadline); };
      pipe.onmessage = function (event) {
        if (typeof event.data === 'string' && /^P[0-9]{1,10}$/.test(event.data) && pipe.readyState === 'open') {
          pipe.send('A' + event.data.slice(1));
        }
      };
    }
    pipe.onclose = function () { fail(job, 'Canal WebRTC cerrado.'); };
  }

  rtc.start = function (id) {
    if (!Peer) { rtc.status('API WebRTC no disponible.'); return; }
    var job;
    try {
      job = newPeer(id, true, Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
      rtc.status('WebRTC negociando por WSS…');
      channel(job, job.peer.createDataChannel('latency', { ordered: false, maxRetransmits: 0 }));
      job.peer.createOffer().then(function (offer) { return publish(job, offer, 'offer'); })
        .catch(function () { fail(job, 'No se pudo generar la oferta WebRTC.'); });
    } catch (error) {
      if (job) { fail(job, 'No se pudo iniciar WebRTC.'); }
      else { rtc.status('No se pudo inicializar la API WebRTC.'); }
    }
  };

  rtc.signal = function (packet, isHost) {
    if (!Peer) {
      if (isHost && packet.kind === 'offer') {
        transport.send({ t: 'signal', kind: 'stop', id: packet.id, attempt: packet.attempt });
      }
      return;
    }
    var job = sessions[packet.id];
    if (packet.kind === 'stop') {
      if (!job || job.attempt !== packet.attempt) { return; }
      close(packet.id, false);
      if (!isHost) { rtc.status('El televisor cerró el canal o no tiene candidatos ICE.'); }
      return;
    }
    try {
      if (packet.kind === 'offer' && isHost) {
        job = newPeer(packet.id, false, packet.attempt);
        job.peer.ondatachannel = function (event) { channel(job, event.channel); };
        job.peer.setRemoteDescription({ type: 'offer', sdp: packet.sdp }).then(function () {
          if (alive(job)) { return job.peer.createAnswer(); }
        }).then(function (answer) {
          if (answer) { return publish(job, answer, 'answer'); }
        }).catch(function () { fail(job, 'No se pudo responder por WebRTC.'); });
      } else if (packet.kind === 'answer' && job && job.attempt === packet.attempt && !isHost) {
        job.peer.setRemoteDescription({ type: 'answer', sdp: packet.sdp })
          .catch(function () { fail(job, 'Respuesta WebRTC rechazada.'); });
      }
    } catch (error) {
      if (job) { fail(job, 'Error de señalización WebRTC.'); }
      else if (isHost) { transport.send({ t: 'signal', kind: 'stop', id: packet.id, attempt: packet.attempt }); }
    }
  };

  rtc.roster = function (players) {
    Object.keys(sessions).forEach(function (id) {
      if (!players.some(function (player) { return player.id === Number(id) && player.online; })) { close(id, false); }
    });
  };
  rtc.reset = function () {
    Object.keys(sessions).forEach(function (id) { close(id, false); });
  };
}());
