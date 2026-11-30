(function () {
  'use strict';
  var canvas = document.getElementById('arena');
  var metrics = document.getElementById('frames');
  var ctx, field, generation = 0, visibility = 0, players = {};
  var width = 426, height = 240, step = 1000 / 30;
  var resolutions = { 240: [426, 240], 360: [640, 360], 480: [854, 480] };
  var size = resolutions[240], resolutionVersion = 0;
  var colors = ['#65edba', '#ffc866', '#ff7486', '#83c6ff', '#b5a0ff', '#d3ed7c', '#ffaae0', '#e4ede9'];
  var obstacles = [[180, 91, 66, 16], [118, 149, 28, 14], [280, 149, 28, 14]];
  var arena = window.partyArena = {};
  document.addEventListener('visibilitychange', function () { visibility += 1; });

  function makeField() {
    ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) { throw new Error('Canvas 2D no disponible'); }
    field = document.createElement('canvas');
    field.width = width;
    field.height = height;
    var pen = field.getContext('2d');
    pen.fillStyle = '#101c30';
    pen.fillRect(0, 0, width, height);
    pen.fillStyle = '#253c55';
    pen.fillRect(10, 10, width - 20, height - 20);
    pen.fillStyle = '#2b445b';
    for (var y = 12; y < 228; y += 16) {
      for (var x = 12 + (y % 32 === 12 ? 0 : 16); x < 414; x += 32) {
        pen.fillRect(x, y, Math.min(16, 414 - x), 16);
      }
    }
    pen.strokeStyle = '#4a6880';
    pen.strokeRect(10.5, 10.5, 405, 219);
    pen.fillStyle = '#547789';
    obstacles.forEach(function (object) { pen.fillRect(object[0], object[1], object[2], object[3]); });
  }

  function clearPosition(x, y) {
    return x >= 12 && x <= 402 && y >= 12 && y <= 215 && !obstacles.some(function (object) {
      return x + 12 > object[0] && x < object[0] + object[2] &&
        y + 13 > object[1] && y < object[1] + object[3];
    });
  }

  function move() {
    Object.keys(players).forEach(function (id) {
      var player = players[id];
      var mask = player.mask;
      var dx = (mask & 8 ? 1 : 0) - (mask & 2 ? 1 : 0);
      var dy = (mask & 4 ? 1 : 0) - (mask & 1 ? 1 : 0);
      var speed = (mask & 16 ? 4.3 : 2.3) * (dx && dy ? 0.7071 : 1);
      var x = player.x + dx * speed;
      var y = player.y + dy * speed;
      if (clearPosition(x, player.y)) { player.x = x; }
      if (clearPosition(player.x, y)) { player.y = y; }
      if (dx || dy) { player.walk += 1; }
    });
  }

  function paint() {
    ctx.drawImage(field, 0, 0);
    Object.keys(players).forEach(function (id) {
      var player = players[id];
      var x = Math.round(player.x), y = Math.round(player.y);
      var feet = player.mask & 15 && Math.floor(player.walk / 4) % 2 ? 1 : 0;
      ctx.globalAlpha = player.online ? 1 : 0.4;
      ctx.fillStyle = '#121c29';
      ctx.fillRect(x - 1, y - 1, 14, 15);
      ctx.fillStyle = colors[id - 1];
      ctx.fillRect(x, y, 12, 11);
      ctx.fillRect(x + 1 + feet, y + 11, 3, 2);
      ctx.fillRect(x + 7 - feet, y + 11, 3, 2);
      ctx.fillStyle = '#192539';
      ctx.fillRect(x + 3, y + 3, 2, 2);
      ctx.fillRect(x + 7, y + 3, 2, 2);
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#fff';
      ctx.fillText(id, x + 3, y - 3);
    });
  }

  arena.roster = function (roster) {
    var next = {};
    roster.forEach(function (entry) {
      var id = entry.id;
      var player = players[id] || { x: 52 + ((id - 1) % 4) * 101, y: id < 5 ? 50 : 191, mask: 0, walk: 0 };
      player.online = entry.online;
      if (!entry.online) { player.mask = 0; }
      next[id] = player;
    });
    players = next;
  };
  arena.input = function (id, mask) { if (players[id]) { players[id].mask = mask; } };
  arena.resolution = function (height) {
    var selected = resolutions[height];
    if (!selected || selected === size) { return; }
    size = selected;
    resolutionVersion += 1;
    metrics.textContent = 'Midiendo fotogramas… · ' + size.join(' × ');
    if (ctx) { resize(); paint(); }
  };

  function resize() {
    canvas.width = size[0];
    canvas.height = size[1];
    ctx.imageSmoothingEnabled = false;
    ctx.setTransform(size[0] / width, 0, 0, size[1] / height, 0, 0);
  }

  arena.neutral = function () { Object.keys(players).forEach(function (id) { players[id].mask = 0; }); };
  arena.stop = function () { generation += 1; players = {}; };

  arena.start = function () {
    if (!field) { makeField(); }
    var current = ++generation;
    var previous, lastPaint, lastNotice, lastVisibility, lastResolution;
    var debt = 0;
    var intervals = [];
    resize();
    paint();
    function frame(time) {
      if (current !== generation) { return; }
      requestAnimationFrame(frame);
      if (lastResolution !== resolutionVersion) {
        lastResolution = resolutionVersion;
        intervals.length = 0;
        lastVisibility = undefined;
      }
      if (lastVisibility !== visibility || document.hidden) {
        lastVisibility = visibility;
        previous = lastPaint = lastNotice = time;
        debt = 0;
        return;
      }
      debt += Math.min(time - previous, step * 3);
      previous = time;
      if (debt + 0.5 < step) { return; }
      var updates = Math.min(3, Math.floor((debt + 0.5) / step));
      debt -= step * updates;
      for (var count = 0; count < updates; count += 1) { move(); }
      paint();
      intervals.push(time - lastPaint);
      if (intervals.length > 300) { intervals.shift(); }
      lastPaint = time;
      if (time - lastNotice >= 1000) {
        lastNotice = time;
        var sorted = intervals.slice().sort(function (a, b) { return a - b; });
        var total = 0, slow = 0;
        sorted.forEach(function (delta) { total += delta; if (delta > 50) { slow += 1; } });
        metrics.textContent = (1000 * sorted.length / total).toFixed(1) + ' FPS · p95 ' +
          sorted[Math.ceil(sorted.length * 0.95) - 1].toFixed(1) + ' ms · ' + slow +
          '/' + sorted.length + ' fotogramas >50 ms · ' + size.join(' × ');
      }
    }
    requestAnimationFrame(frame);
  };
}());
