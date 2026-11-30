(function (app) {
  'use strict';
  var downloadUrl;
  var data = app.data;

  function decimal(value) { return value === null ? '—' : value.toFixed(1); }

  app.renderNetwork = function () {
    app.byId('network-report').textContent = 'WebSocket · ' + app.describeNetwork(data.network.websocket) +
      ' | WebRTC · ' + app.describeNetwork(data.network.webrtc);
  };

  app.renderDevice = function () {
    var device = data.device;
    function flag(value) { return value === undefined ? 'pendiente' : value ? 'sí' : 'no'; }
    app.byId('report-device').textContent =
      'Tizen ' + (device.tizenReported || 'sin dato') + ' · Chromium declarado ' +
      (device.chromiumReported || 'sin dato') + ' · ES5 ' + flag(device.es5) + ' · Canvas 2D ' +
      flag(device.canvas2d) + ' · WebGL 1/2 ' + flag(device.webgl1) + '/' + flag(device.webgl2) +
      ' · rAF ' + flag(device.animationFrameCallback) + ' · audio ' + flag(device.webAudio) +
      ' · pantalla completa ' + flag(device.fullscreenEntered) +
      ' · teclas registradas ' + data.remote.length;
  };

  app.renderReport = function () {
    var tbody = app.byId('results');
    var latest = {};
    tbody.textContent = '';
    data.graphics.forEach(function (item) {
      var row = document.createElement('tr');
      var size = item.width + ' × ' + item.height;
      var values = [size, item.objects, decimal(item.fps),
        [decimal(item.p50Ms), decimal(item.p95Ms), decimal(item.p99Ms)].join(' / '),
        item.over33Ms, item.over50Ms, decimal(item.worstBlockFps), item.mode + ' · ' + item.state];
      values.forEach(function (value) {
        var cell = document.createElement('td');
        cell.textContent = value;
        row.appendChild(cell);
      });
      tbody.appendChild(row);
      if (item.mode === 'progresiva') { latest[size + '/' + item.objects] = item; }
    });
    var grid = app.byId('fps-grid');
    grid.textContent = '';
    app.graphicsPlan.sizes.forEach(function (dimensions) {
      var size = dimensions.join(' × ');
      var row = document.createElement('tr');
      var label = document.createElement('th');
      label.scope = 'row';
      label.textContent = size;
      row.appendChild(label);
      app.graphicsPlan.loads.forEach(function (count) {
        var cell = document.createElement('td');
        var item = latest[size + '/' + count];
        cell.textContent = item ? decimal(item.fps) + (item.state === 'completa' ? '' : ' *') : '—';
        if (item) { cell.title = item.state; }
        row.appendChild(cell);
      });
      grid.appendChild(row);
    });
    var good = Object.keys(latest).map(function (key) { return latest[key]; }).filter(function (item) {
      return item.state === 'completa' && item.fps >= 55 && item.p95Ms <= 22 && item.worstBlockFps >= 50;
    });
    // Prioriza una carga sostenible antes de subir la resolución.
    good.sort(function (a, b) {
      return Math.min(240, b.objects) - Math.min(240, a.objects) || b.width - a.width || b.objects - a.objects;
    });
    var best = good[0];
    data.recommendation = best ? {
      width: best.width, height: best.height, testedObjects: best.objects,
      quality: best.objects >= 240 ? 'normal' : best.objects >= 80 ? 'reducida' : 'mínima',
      needsSoakConfirmation: !data.graphics.some(function (item) {
        return item.mode === '5 min' && item.state === 'completa' && item.width === best.width &&
          item.height === best.height && item.objects === best.objects && item.fps >= 55 &&
          item.p95Ms <= 22 && item.worstBlockFps >= 50;
      })
    } : null;
    var recommendation = data.recommendation;
    var lastSoak = data.graphics.filter(function (item) { return item.mode === '5 min'; }).pop();
    var soakNote = lastSoak ? ' · Última prueba de 5 min ' + lastSoak.width + ' × ' + lastSoak.height +
      ' / ' + lastSoak.objects + ' objetos · ' + lastSoak.state + ' · ' + decimal(lastSoak.fps) + ' FPS' : '';
    app.byId('summary').textContent = recommendation ?
      'Resolución recomendada ' + best.width + ' × ' + best.height + ' · calidad ' + recommendation.quality +
      ' · capacidad observada ' + best.objects + ' objetos y ocho jugadores simulados · ' +
      (recommendation.needsSoakConfirmation ? 'pendiente de confirmar con prueba prolongada' : 'verificada en prueba prolongada') :
      data.graphics.length ? 'Sin resolución validada para el objetivo de 60 FPS con las etapas registradas.' : 'Pendiente de mediciones.';
    app.byId('summary').textContent += soakNote;
    app.renderDevice();
    app.renderNetwork();
  };

  app.byId('export').onclick = function () {
    app.renderReport();
    var json = JSON.stringify(data, null, 2);
    var box = app.byId('json');
    var link = app.byId('download');
    box.value = json;
    box.hidden = false;
    if (window.Blob && window.URL && URL.createObjectURL) {
      if (downloadUrl) { URL.revokeObjectURL(downloadUrl); }
      downloadUrl = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      link.href = downloadUrl;
      link.hidden = false;
    }
  };
  app.renderReport();
}(window.party));
