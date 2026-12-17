/* Buscador del cronograma: borrar, contador de resultados y atajo "/".
   Solo agrega comportamiento de interfaz; el filtrado sigue en app.js (renderAll). */
(function () {
  'use strict';
  var input = document.getElementById('searchInput');
  if (!input) return;
  var clearBtn = document.getElementById('search-clear');
  var count = document.getElementById('search-count');
  var list = document.getElementById('left-list');

  function refilter() {
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function updateCount() {
    if (!count) return;
    if (!input.value.trim() || !list) { count.textContent = ''; return; }
    var shown = list.querySelectorAll('.grp').length;
    var total = typeof udas !== 'undefined' && Array.isArray(udas) ? udas.length : shown;
    count.textContent = shown + ' de ' + total;
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', function () {
      input.value = '';
      refilter();
      input.focus();
    });
  }

  input.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (input.value) { input.value = ''; refilter(); e.stopPropagation(); }
    else input.blur();
  });

  input.addEventListener('input', updateCount);
  if (list && 'MutationObserver' in window) {
    new MutationObserver(updateCount).observe(list, { childList: true });
  }

  document.addEventListener('keydown', function (e) {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    var t = e.target;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    if (!input.offsetParent) return; // el cronograma no está visible
    e.preventDefault();
    input.focus();
    input.select();
  });

  updateCount();
})();
