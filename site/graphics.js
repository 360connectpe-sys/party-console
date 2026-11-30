(function (app) {
  'use strict';
  var sizes = [[426, 240], [640, 360], [854, 480], [1280, 720], [1920, 1080]];
  var loads = [10, 80, 240, 500];
  app.graphicsPlan = { sizes: sizes, loads: loads };
  var canvas = app.byId('scene');
  var stop = app.byId('stop');
  var run = app.byId('run');
  var soak = app.byId('soak');
  var active = null;
  var actors = [];
  var sparks = [];
  var atlas;
  var context;
  var randomState;

  function random() {
    randomState = (randomState * 1664525 + 1013904223) >>> 0;
    return randomState / 4294967296;
  }

  function makeAtlas() {
    var sheet = document.createElement('canvas');
    sheet.width = 64;
    sheet.height = 48;
    var pen = sheet.getContext('2d');
    var colors = ['#65edba', '#ffc866', '#ff7486', '#83c6ff', '#b5a0ff', '#d3ed7c', '#ffaae0', '#e4ede9'];
    var i;
    for (i = 0; i < 8; i += 1) {
      var x = i % 4 * 16;
      var y = Math.floor(i / 4) * 16;
      pen.fillStyle = '#10192c';
      pen.fillRect(x + 3, y + 2, 10, 13);
      pen.fillStyle = colors[i];
      pen.fillRect(x + 4, y + 4, 8, 8);
      pen.fillStyle = '#fff1ce';
      pen.fillRect(x + 5, y + 5, 6, 3);
      pen.fillStyle = colors[i];
      pen.fillRect(x + 4 + (i % 2), y + 12, 3, 3);
      pen.fillRect(x + 9 - (i % 2), y + 12, 3, 3);
    }
    for (i = 0; i < 4; i += 1) {
      pen.fillStyle = ['#263750', '#2b405b', '#324963', '#384d63'][i];
      pen.fillRect(i * 16, 32, 16, 16);
      pen.fillStyle = '#1c2a42';
      pen.fillRect(i * 16, 47, 16, 1);
      pen.fillRect(i * 16 + 15, 32, 1, 16);
    }
    return sheet;
  }

  function setup(stage) {
    canvas.width = stage.width;
    canvas.height = stage.height;
    context.imageSmoothingEnabled = false;
    randomState = 41;
    actors = [];
    sparks = [];
    var i;
    for (i = 0; i < stage.objects; i += 1) {
      actors.push({ x: random() * 470, y: random() * 265, vx: random() * 100 - 50, vy: random() * 100 - 50 });
    }
  }

  function draw(stage, elapsed, step) {
    var scale = Math.min(stage.width / 426, stage.height / 240);
    var cameraX = 22 + Math.floor(22 * Math.sin(elapsed / 1400));
    var cameraY = 15 + Math.floor(15 * Math.cos(elapsed / 1700));
    var i, x, y, actor, spark;
    for (y = 0; y < 240 + 16; y += 16) {
      for (x = 0; x < 426 + 16; x += 16) {
        var tile = ((x + cameraX >> 4) + (y + cameraY >> 4) * 3) % 4;
        context.drawImage(atlas, tile * 16, 32, 16, 16, (x - (cameraX % 16)) * scale,
          (y - (cameraY % 16)) * scale, Math.ceil(16 * scale), Math.ceil(16 * scale));
      }
    }
    for (i = 0; i < actors.length; i += 1) {
      actor = actors[i];
      if (i < 8) {
        actor.vx = 46 * Math.cos(elapsed / 630 + i);
        actor.vy = 38 * Math.sin(elapsed / 760 + i);
      }
      var oldX = actor.x;
      var oldY = actor.y;
      actor.x += actor.vx * step;
      actor.y += actor.vy * step;
      // Colisión con límites y con un obstáculo rectangular del escenario.
      if (actor.x < 0 || actor.x > 470 || actor.y < 0 || actor.y > 265 ||
          (actor.x > 206 && actor.x < 228 && actor.y > 114 && actor.y < 142 &&
          !(oldX > 206 && oldX < 228 && oldY > 114 && oldY < 142))) {
        actor.x = oldX;
        actor.y = oldY;
        actor.vx *= -1;
        actor.vy *= -1;
      }
      var frame = (i * 2 + Math.floor(elapsed / 130)) % 8;
      context.drawImage(atlas, frame % 4 * 16, Math.floor(frame / 4) * 16, 16, 16,
        Math.round((actor.x - cameraX) * scale), Math.round((actor.y - cameraY) * scale),
        Math.ceil(16 * scale), Math.ceil(16 * scale));
    }
    context.fillStyle = '#62758b';
    context.fillRect((206 - cameraX) * scale, (114 - cameraY) * scale, 22 * scale, 28 * scale);
    var burst = Math.floor(elapsed / 420);
    if (burst !== stage.burst) {
      stage.burst = burst;
      actor = actors[burst % 8];
      for (i = 0; i < 16 && sparks.length < 48; i += 1) {
        sparks.push({ x: actor.x + 8, y: actor.y + 8, vx: random() * 130 - 65, vy: random() * 130 - 65, life: 0.45 });
      }
    }
    for (i = sparks.length - 1; i >= 0; i -= 1) {
      spark = sparks[i];
      spark.life -= step;
      if (spark.life <= 0) { sparks.splice(i, 1); continue; }
      spark.x += spark.vx * step;
      spark.y += spark.vy * step;
      context.fillStyle = spark.life > 0.22 ? '#ffe28b' : '#ff785d';
      context.fillRect((spark.x - cameraX) * scale, (spark.y - cameraY) * scale, 3 * scale, 3 * scale);
    }
  }

  function percentile(sorted, fraction) {
    return sorted.length ? sorted[Math.ceil(sorted.length * fraction) - 1] : null;
  }

  function result(stage, state) {
    var samples = stage.samples;
    var sorted = samples.slice().sort(function (left, right) { return left - right; });
    var total = 0;
    var slow = 0;
    var stalls = 0;
    var worst = 0;
    var blockTime = 0;
    var blockFrames = 0;
    samples.forEach(function (time) {
      total += time;
      slow += time > 33.333333 ? 1 : 0;
      stalls += time > 50 ? 1 : 0;
      blockTime += time;
      blockFrames += 1;
      if (blockTime >= 1000) {
        var fps = 1000 * blockFrames / blockTime;
        worst = worst ? Math.min(worst, fps) : fps;
        blockTime = blockFrames = 0;
      }
    });
    return {
      mode: stage.mode, width: stage.width, height: stage.height, objects: stage.objects, players: 8,
      state: state, durationMs: Math.round(total), frames: samples.length,
      fps: total ? 1000 * samples.length / total : null, p50Ms: percentile(sorted, 0.5),
      p95Ms: percentile(sorted, 0.95), p99Ms: percentile(sorted, 0.99),
      over33Ms: slow, over50Ms: stalls, worstBlockFps: worst || null
    };
  }

  function finish(message) {
    active = null;
    run.disabled = soak.disabled = false;
    stop.disabled = true;
    app.byId('progress').textContent = message;
    run.focus();
  }

  function endStage(job, state) {
    clearTimeout(job.watchdog);
    app.data.graphics.push(result(job.stage, state));
    job.stage = null;
    app.renderReport();
  }

  function next(job) {
    if (active !== job) { return; }
    if (job.index === job.plan.length) { finish('Prueba terminada. Consulta el informe.'); return; }
    if (document.hidden) { finish('Prueba detenida porque la pestaña dejó de estar visible.'); return; }
    var stage = job.plan[job.index];
    job.index += 1;
    job.stage = stage;
    stage.samples = [];
    setup(stage);
    var start = app.now();
    var previous = start;
    var warmup = 650;
    var lastNotice = -1000;
    var slowFrames = 0;
    job.watchdog = setTimeout(function () {
      if (active !== job || job.stage !== stage) { return; }
      endStage(job, 'tiempo límite');
      finish('Prueba detenida por el límite de tiempo.');
    }, stage.duration + warmup + 3500);
    function frame() {
      if (active !== job || job.stage !== stage) { return; }
      var now = app.now();
      var elapsed = now - start;
      var delta = now - previous;
      if (previous - start >= warmup && delta > 0) { stage.samples.push(delta); }
      previous = now;
      if (elapsed - lastNotice >= 1000) {
        lastNotice = elapsed;
        app.byId('progress').textContent = stage.width + ' × ' + stage.height + ' · ' + stage.objects +
          ' objetos · etapa ' + job.index + '/' + job.plan.length + ' · ' +
          Math.max(0, Math.ceil((stage.duration + warmup - elapsed) / 1000)) + ' s restantes';
      }
      slowFrames = delta > 180 ? slowFrames + 1 : 0;
      if (delta > 1500 || slowFrames >= 6 || stage.samples.length >= 90000) {
        endStage(job, 'protección de rendimiento');
        finish('Prueba detenida por la protección de rendimiento.');
        return;
      }
      if (elapsed >= stage.duration + warmup) {
        endStage(job, 'completa');
        setTimeout(function () { advance(job); }, 180);
        return;
      }
      try {
        draw(stage, elapsed, Math.min(delta / 1000, 0.05));
        app.raf(frame);
      } catch (error) {
        app.error(error);
        endStage(job, 'error');
        finish('Prueba detenida por un error de dibujo.');
      }
    }
    app.raf(frame);
  }

  function advance(job) {
    try { next(job); } catch (error) {
      app.error(error);
      if (job.stage) { endStage(job, 'error'); }
      finish('Prueba detenida al preparar la escena.');
    }
  }

  function begin(longRun) {
    if (active) { return; }
    var plan = [];
    function add(size, objects) {
      plan.push({ width: size[0], height: size[1], objects: objects,
        duration: longRun ? 300000 : 3500, mode: longRun ? '5 min' : 'progresiva' });
    }
    try {
      context = context || canvas.getContext('2d', { alpha: false });
      if (!context || !app.raf) { throw new Error('Se requieren Canvas 2D y requestAnimationFrame.'); }
      atlas = atlas || makeAtlas();
    } catch (error) {
      app.error(error);
      app.byId('progress').textContent = error.message;
      return;
    }
    if (longRun) {
      var size = sizes[app.byId('resolution').selectedIndex];
      var recommendation = app.data.recommendation;
      add(size, recommendation && recommendation.width === size[0] ? recommendation.testedObjects : 240);
    }
    else {
      sizes.forEach(function (size) { loads.forEach(function (objects) { add(size, objects); }); });
    }
    active = { plan: plan, index: 0, stage: null };
    run.disabled = soak.disabled = true;
    stop.disabled = false;
    stop.focus();
    advance(active);
  }

  function interrupt(state) {
    if (!active) { return; }
    if (active.stage) { endStage(active, state); }
    finish('Prueba detenida · ' + state + '.');
  }
  run.onclick = function () { begin(false); };
  soak.onclick = function () { begin(true); };
  stop.onclick = function () { interrupt('cancelada'); };
  document.addEventListener('visibilitychange', function () { if (document.hidden) { interrupt('pestaña oculta'); } });
}(window.party));
