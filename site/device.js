(function (app) {
  'use strict';
  var data = app.data.device;
  var Audio = window.AudioContext || window.webkitAudioContext;
  var root = document.documentElement;
  var fullscreen = root.requestFullscreen || root.webkitRequestFullscreen || root.webkitRequestFullScreen;
  var ua = navigator.userAgent;
  var raf = window.requestAnimationFrame || window.webkitRequestAnimationFrame;
  var audio;
  var memory = window.performance && window.performance.memory;
  var remoteTest = false;
  app.raf = raf ? function (callback) { return raf.call(window, callback); } : null;

  function canvasTest(type) {
    try {
      var canvas = document.createElement('canvas');
      canvas.width = canvas.height = 4;
      var context = canvas.getContext(type);
      if (!context) { return false; }
      if (type === '2d') {
        context.fillStyle = '#f00';
        context.fillRect(0, 0, 1, 1);
        return context.getImageData(0, 0, 1, 1).data[0] === 255;
      }
      var version = context.getParameter(context.VERSION);
      var lose = context.getExtension('WEBGL_lose_context');
      if (lose) { lose.loseContext(); }
      return version;
    } catch (error) {
      app.error(type + ' · ' + error.message);
      return false;
    }
  }

  function row(label, value) {
    var name = document.createElement('dt');
    var detail = document.createElement('dd');
    name.textContent = label;
    detail.textContent = value === true ? 'Disponible' : value === false ? 'No disponible' : value;
    app.byId('capabilities').appendChild(name);
    app.byId('capabilities').appendChild(detail);
    return detail;
  }

  data.userAgent = ua;
  var engine = ua.match(/(?:Chrome|Chromium|CriOS)\/([\d.]+)/);
  var samsung = ua.match(/SamsungBrowser\/([\d.]+)/);
  var tizen = ua.match(/Tizen[ /]([\d.]+)/);
  data.chromiumReported = engine ? engine[1] : null;
  data.samsungBrowserReported = samsung ? samsung[1] : null;
  data.tizenReported = tizen ? tizen[1] : null;
  data.es5 = [1, 2].map(function (n) { return n * 2; }).join(',') === '2,4' &&
    JSON.parse(JSON.stringify({ ok: true })).ok && Object.keys({ ok: true }).length === 1;
  data.screen = { width: screen.width, height: screen.height, pixelRatio: window.devicePixelRatio || 1 };
  data.memory = {
    approximateGiB: navigator.deviceMemory || null,
    heapLimitBytes: memory ? memory.jsHeapSizeLimit : null,
    usedHeapBytes: memory ? memory.usedJSHeapSize : null
  };
  data.webSocket = typeof window.WebSocket === 'function';
  data.webRTC = !!(window.RTCPeerConnection || window.webkitRTCPeerConnection);
  data.webAudio = !!Audio;
  data.fullscreen = !!fullscreen;
  data.animationFrame = !!raf;
  row('User agent', ua);
  row('Versiones declaradas', 'Samsung Browser ' + (data.samsungBrowserReported || 'sin dato') + ' · Chromium ' +
    (data.chromiumReported || 'sin dato') + ' · Tizen ' + (data.tizenReported || 'sin dato'));
  row('JavaScript ES5 · Array, JSON y Object.keys', data.es5);
  row('Pantalla en píxeles CSS', screen.width + ' × ' + screen.height + ' · DPR ' + data.screen.pixelRatio);
  row('Memoria', 'RAM aproximada ' + (data.memory.approximateGiB ? data.memory.approximateGiB + ' GiB' : 'sin dato') +
    ' · heap JS usado / límite ' + (data.memory.heapLimitBytes ?
      Math.round(data.memory.usedHeapBytes / 1048576) + ' / ' + Math.round(data.memory.heapLimitBytes / 1048576) + ' MiB' : 'sin dato'));
  row('WebSocket · API', data.webSocket);
  row('WebRTC · API', data.webRTC);
  row('Web Audio · API', data.webAudio);
  row('Pantalla completa · API', data.fullscreen);
  var animation = row('requestAnimationFrame', raf ? 'API disponible · esperando callback' : false);
  if (raf) {
    app.raf(function () { data.animationFrameCallback = true; animation.textContent = 'Callback ejecutado'; if (app.renderDevice) { app.renderDevice(); } });
  }
  var canvasRows = [row('Canvas 2D', 'Pendiente'), row('WebGL 1', 'Pendiente'), row('WebGL 2', 'Pendiente')];
  function probe(index) {
    var names = ['canvas2d', 'webgl1', 'webgl2'];
    var types = ['2d', 'webgl', 'webgl2'];
    if (index === types.length) { return; }
    var result = canvasTest(types[index]);
    data[names[index]] = result;
    canvasRows[index].textContent = result === true ? 'Dibujo y lectura correctos' : result || 'No disponible';
    if (app.renderDevice) { app.renderDevice(); }
    setTimeout(function () { probe(index + 1); }, 60);
  }
  setTimeout(function () { probe(0); }, 60);

  function status(message) { app.byId('device-status').textContent = message; }
  app.byId('sound').onclick = function () {
    if (!Audio) { status('Web Audio no disponible.'); return; }
    try {
      audio = audio || new Audio();
      function play() {
        var oscillator = audio.createOscillator();
        var volume = audio.createGain();
        oscillator.frequency.value = 523;
        volume.gain.value = 0.15;
        oscillator.connect(volume);
        volume.connect(audio.destination);
        oscillator.onended = function () {
          oscillator.disconnect();
          volume.disconnect();
          data.audioPlayback = 'Tono ejecutado por Web Audio. Audición pendiente de confirmación.';
          status(data.audioPlayback);
        };
        oscillator.start();
        oscillator.stop(audio.currentTime + 0.35);
      }
      var resumed = audio.resume && audio.resume();
      if (resumed && resumed.then) { resumed.then(play).catch(audioError); } else { play(); }
    } catch (error) { audioError(error); }
  };
  function audioError(error) {
    data.audioPlayback = String(error);
    status('Error de audio · ' + error);
    app.error(error);
  }
  function fullscreenChanged() {
    data.fullscreenEntered = data.fullscreenEntered || !!(document.fullscreenElement || document.webkitFullscreenElement || document.webkitIsFullScreen);
    if (data.fullscreenEntered) { status('Pantalla completa verificada.'); app.renderDevice(); }
  }
  document.addEventListener('fullscreenchange', fullscreenChanged);
  document.addEventListener('webkitfullscreenchange', fullscreenChanged);
  app.byId('fullscreen').onclick = function () {
    if (!fullscreen) { status('API de pantalla completa no disponible.'); return; }
    try {
      var request = fullscreen.call(root);
      if (request && request.catch) { request.catch(fullscreenError); }
    } catch (error) { fullscreenError(error); }
  };
  function fullscreenError(error) {
    data.fullscreenError = String(error);
    status('Error de pantalla completa · ' + error);
    app.error(error);
  }
  app.byId('remote').onclick = function () {
    remoteTest = true;
    app.byId('keys').textContent = 'Prueba activa. Pulsa las cuatro flechas y OK.';
  };
  document.addEventListener('keydown', function (event) {
    var code = event.keyCode;
    var key = event.key;
    var action = { 13: 'Enter', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown' }[code] || key;
    var target = event.target;
    if (remoteTest) {
      var entry = (key || 'sin key') + ' · código ' + code;
      if (app.data.remote.indexOf(entry) === -1 && app.data.remote.length < 40) { app.data.remote.push(entry); }
      app.byId('keys').textContent = app.data.remote.join(' | ');
      app.renderDevice();
    }
    if (!/^Arrow(Left|Up|Right|Down)$/.test(action) || event.isComposing) { return; }
    if (target.tagName === 'SELECT' && /Up|Down/.test(action)) { return; }
    if (/^(INPUT|TEXTAREA)$/.test(target.tagName) && /Left|Right/.test(action)) { return; }
    var nodes = document.querySelectorAll('a[href],button,input,select,textarea,summary');
    var focusable = Array.prototype.filter.call(nodes, function (node) { return !node.disabled && node.offsetWidth > 0; });
    var direction = /Left|Up/.test(action) ? -1 : 1;
    var index = focusable.indexOf(document.activeElement);
    var next = index < 0 ? (direction > 0 ? 0 : focusable.length - 1) : index + direction;
    if (focusable[next]) { event.preventDefault(); focusable[next].focus(); }
  });
}(window.party));
