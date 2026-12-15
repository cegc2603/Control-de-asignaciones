/* Preferencias de la barra del cronograma que deben sobrevivir a una recarga.
   Orden por defecto: fecha, más recientes primero. Lo que el usuario elija se recuerda en este dispositivo. */
(function () {
  'use strict';
  var KEY = 'bbva_sort_order_v1';
  var DEFAULT = 'DATE_DESC';
  var sel = document.getElementById('sortOrder');
  if (!sel) return;

  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) { /* almacenamiento no disponible */ }
  var wanted = saved || DEFAULT;
  var valid = Array.prototype.some.call(sel.options, function (o) { return o.value === wanted; });
  sel.value = valid ? wanted : DEFAULT;

  sel.addEventListener('change', function () {
    try { localStorage.setItem(KEY, sel.value); } catch (e) { /* sin almacenamiento: se queda solo en esta sesión */ }
  });
})();
