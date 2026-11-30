(function () {
  'use strict';
  var app = window.party = {
    data: { schema: 1, startedAt: new Date().toISOString(), device: {}, remote: [], graphics: [], network: {}, errors: [] },
    byId: function (id) { return document.getElementById(id); },
    now: function () { return window.performance && performance.now ? performance.now() : Date.now(); },
    error: function (message) {
      var errors = app.data.errors;
      var list = app.byId('errors');
      if (errors.length === 30) {
        errors.shift();
        list.removeChild(list.firstChild);
      }
      errors.push(String(message).slice(0, 500));
      var item = document.createElement('li');
      item.textContent = errors[errors.length - 1];
      list.appendChild(item);
    }
  };
  window.addEventListener('error', function (event) {
    app.error(event.message ? event.message + ' (' + event.lineno + ')' : 'Error al cargar ' + (event.target.src || event.target.href || 'un recurso'));
  }, true);
  window.addEventListener('unhandledrejection', function (event) { app.error(event.reason); });
  app.byId('boot').textContent = 'JavaScript ES5 en ejecución.';
}());
