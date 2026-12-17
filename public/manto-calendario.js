/* ============================================================================
   MANTO · CALENDARIO DE LEVANTAMIENTOS PARA COTIZACIONES
   Idéntico visualmente al calendario BBVA, dedicado exclusivamente a agendar
   levantamientos de Manto con Cliente, Fecha, Hora, Dirección (Maps) y
   Descripción de lo que se hará. Sincronizado en el servidor.
   ============================================================================ */
(function () {
  'use strict';

  var MONTHS_ES = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
  ];

  var mcal = {
    subView: 'reportes', // 'reportes' | 'calendario'
    year: TODAY.getFullYear(),
    month: TODAY.getMonth(),
    selectedISO: formatDateISO(TODAY),
    mode: 'grid', // 'grid' | 'agenda'
    items: [],
    loaded: false,
    loading: false,
    saving: false,
    editingId: '',
    wired: false
  };

  function el(id) { return document.getElementById(id); }
  function pad(n) { return String(n).padStart(2, '0'); }
  function isoOf(y, m, d) { return y + '-' + pad(m + 1) + '-' + pad(d); }
  function esc(s) {
    return typeof escapeText === 'function'
      ? escapeText(String(s == null ? '' : s))
      : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
  }
  function mapsUrlOf(dir) {
    var clean = String(dir || '').trim();
    if (!clean) return '';
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(clean);
  }
  function splitTimeParts(hhmm) {
    if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return null;
    var parts = hhmm.split(':');
    var h = parseInt(parts[0], 10);
    var m = parts[1];
    var ampm = h >= 12 ? 'p. m.' : 'a. m.';
    var h12 = h % 12 || 12;
    return { hm: h12 + ':' + m, ampm: ampm };
  }
  function formatTimeLabel(hhmm) {
    var tp = splitTimeParts(hhmm);
    return tp ? (tp.hm + ' ' + tp.ampm) : '';
  }
  function formatLongDateES(isoStr) {
    var d = parseDate(isoStr);
    if (!d) return isoStr;
    var s = d.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  /* ---------- Cambio de sub-vista dentro de Manto ---------- */
  window.switchMantoSubView = function (sub) {
    mcal.subView = sub === 'calendario' ? 'calendario' : 'reportes';
    var bRep = el('btn-manto-sub-rep');
    var bCal = el('btn-manto-sub-cal');
    var pRep = el('manto-subview-reportes');
    var pCal = el('manto-subview-calendario');
    if (bRep) bRep.classList.toggle('on', mcal.subView === 'reportes');
    if (bCal) bCal.classList.toggle('on', mcal.subView === 'calendario');
    if (pRep) pRep.classList.toggle('hidden', mcal.subView !== 'reportes');
    if (pCal) pCal.classList.toggle('hidden', mcal.subView !== 'calendario');
    if (mcal.subView === 'calendario') {
      if (!mcal.loaded) loadMantoLevantamientos();
      else renderMantoCalendario();
    }
  };

  async function loadMantoLevantamientos() {
    if (mcal.loading) return;
    mcal.loading = true;
    try {
      var res = await api('manto-levantamientos', { subAction: 'list' });
      mcal.items = Array.isArray(res.items) ? res.items : [];
      mcal.loaded = true;
    } catch (e) {
      // keep existing items on transient error
    } finally {
      mcal.loading = false;
      renderMantoCalendario();
    }
  }
  window.loadMantoLevantamientos = loadMantoLevantamientos;

  /* ---------- Renderizado de tarjetas ---------- */
  function renderLevCard(item) {
    var tp = splitTimeParts(item.hora);
    var timeHtml = tp
      ? ('<div class="cal-tl-time has-time"><strong>' + esc(tp.hm) + '</strong><span>' + esc(tp.ampm) + '</span></div>')
      : '<div class="cal-tl-time all-day"><span>Sin</span><span>hora</span></div>';
    var mUrl = mapsUrlOf(item.direccion);
    var mapsBtn = mUrl
      ? ('<a href="' + esc(mUrl) + '" target="_blank" rel="noopener noreferrer" class="cal-maps-btn" title="Abrir dirección en Google Maps">' +
           '<i class="fa-solid fa-location-dot"></i><span>Maps</span>' +
         '</a>')
      : '';

    return '<article class="cal-tl-item ev-visit" data-mlev-edit="' + esc(item.id) + '" role="button" tabindex="0">' +
      timeHtml +
      '<div class="cal-tl-body">' +
        '<div class="cal-di-top">' +
          '<span class="cal-di-badge">Levantamiento</span>' +
          '<span class="cal-di-meta">' + esc(formatShort(item.fecha)) + (item.hora ? (' · ' + esc(formatTimeLabel(item.hora))) : '') + '</span>' +
        '</div>' +
        '<div class="cal-di-title">' + esc(item.cliente) + '</div>' +
        '<div class="cal-di-desc">' + esc(item.descripcion || 'Levantamiento para cotización') + '</div>' +
        '<div class="cal-card-foot">' +
          (item.direccion ? '<span class="cal-card-addr" title="' + esc(item.direccion) + '">' + esc(item.direccion) + '</span>' : '<span class="cal-card-addr">Sin dirección</span>') +
          '<div class="cal-card-btns">' + mapsBtn + '</div>' +
        '</div>' +
      '</div>' +
    '</article>';
  }

  function renderTodayStrip(items) {
    var strip = el('mcal-today-strip');
    if (!strip) return;
    var todayISO = formatDateISO(TODAY);
    var tomISO = formatDateISO(addDays(TODAY, 1));
    var near = items.filter(function (it) { return it.fecha === todayISO || it.fecha === tomISO; });
    if (!near.length) {
      strip.classList.add('hidden');
      strip.innerHTML = '';
      return;
    }
    strip.classList.remove('hidden');
    strip.innerHTML =
      '<div class="cal-ts-head">' +
        '<strong><i class="fa-solid fa-calendar-days"></i> Levantamientos próximos (Hoy / Mañana)</strong>' +
        '<span>' + near.length + (near.length === 1 ? ' agendado' : ' agendados') + '</span>' +
      '</div>' +
      '<div class="cal-ts-cards">' +
        near.map(function (it) {
          var dayLbl = it.fecha === todayISO ? 'Hoy' : 'Mañana';
          var timeTag = it.hora ? formatTimeLabel(it.hora) : 'Sin hora';
          var mUrl = mapsUrlOf(it.direccion);
          return '<div class="cal-ts-card" data-mlev-edit="' + esc(it.id) + '" role="button" tabindex="0">' +
            '<div class="cal-ts-top-line">' +
              '<span class="cal-ts-when"><b>' + dayLbl + '</b> · ' + esc(timeTag) + '</span>' +
              (mUrl ? ('<a href="' + esc(mUrl) + '" target="_blank" rel="noopener noreferrer" class="cal-ts-maps" title="Abrir en Google Maps"><i class="fa-solid fa-location-dot"></i> Maps</a>') : '') +
            '</div>' +
            '<strong>' + esc(it.cliente) + '</strong>' +
            '<small>' + esc(it.descripcion || it.direccion || 'Levantamiento') + '</small>' +
          '</div>';
        }).join('') +
      '</div>';
  }

  function renderMonthGrid(byDate) {
    var grid = el('mcal-days-grid');
    if (!grid) return;
    var y = mcal.year, m = mcal.month;
    var firstDay = new Date(y, m, 1);
    var daysInMonth = new Date(y, m + 1, 0).getDate();
    var startOffset = (firstDay.getDay() + 6) % 7;
    var prevMonthDays = new Date(y, m, 0).getDate();
    var totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
    var todayISO = formatDateISO(TODAY);

    var cellsHtml = '';
    for (var i = 0; i < totalCells; i++) {
      var cellDateObj;
      var isOutside = false;
      if (i < startOffset) {
        cellDateObj = new Date(y, m - 1, prevMonthDays - startOffset + i + 1);
        isOutside = true;
      } else if (i >= startOffset + daysInMonth) {
        cellDateObj = new Date(y, m + 1, i - (startOffset + daysInMonth) + 1);
        isOutside = true;
      } else {
        cellDateObj = new Date(y, m, i - startOffset + 1);
      }

      var iso = isoOf(cellDateObj.getFullYear(), cellDateObj.getMonth(), cellDateObj.getDate());
      var dow = cellDateObj.getDay();
      var isWeekend = dow === 0 || dow === 6;
      var isToday = iso === todayISO;
      var isSelected = iso === mcal.selectedISO;
      var dayItems = byDate.get(iso) || [];
      var shown = dayItems.slice(0, 3);
      var extra = dayItems.length - shown.length;

      var cls = 'cal-day' +
        (isOutside ? ' outside' : '') +
        (isWeekend ? ' wknd' : '') +
        (isToday ? ' is-today' : '') +
        (isSelected ? ' is-selected' : '');

      var dotsHtml = dayItems.length
        ? ('<div class="cal-day-dots" aria-hidden="true">' + dayItems.slice(0, 4).map(function () { return '<i style="background:#4F46E5"></i>'; }).join('') + '</div>')
        : '<div class="cal-day-dots" aria-hidden="true"></div>';

      cellsHtml += '<div class="' + cls + '" data-mcal-date="' + iso + '" role="button" tabindex="0">' +
        '<div class="cal-day-top">' +
          '<span class="cal-day-num">' + cellDateObj.getDate() + '</span>' +
        '</div>' +
        dotsHtml +
        '<div class="cal-day-events">' +
          shown.map(function (it) {
            var lbl = it.hora ? formatTimeLabel(it.hora) : 'Levant.';
            return '<div class="cal-ev-pill ev-visit" data-mlev-edit="' + esc(it.id) + '" title="' + esc(it.cliente + ' — ' + (it.descripcion || '')) + '">' +
              '<b>' + esc(lbl) + '</b> <span>' + esc(it.cliente) + '</span>' +
            '</div>';
          }).join('') +
          (extra > 0 ? ('<div class="cal-ev-more">+' + extra + ' más…</div>') : '') +
        '</div>' +
      '</div>';
    }
    grid.innerHTML = cellsHtml;
  }

  function renderAgendaMode(monthItems) {
    var host = el('mcal-agenda-list');
    if (!host) return;
    if (!monthItems.length) {
      host.innerHTML = '<div class="proy-empty">No hay levantamientos agendados en ' + esc(MONTHS_ES[mcal.month] + ' ' + mcal.year) + '. Usa <b>+ Agendar levantamiento</b> para registrar uno.</div>';
      return;
    }
    var grouped = new Map();
    monthItems.forEach(function (it) {
      if (!grouped.has(it.fecha)) grouped.set(it.fecha, []);
      grouped.get(it.fecha).push(it);
    });
    var todayISO = formatDateISO(TODAY);
    var tomISO = formatDateISO(addDays(TODAY, 1));
    var html = '';
    grouped.forEach(function (list, iso) {
      var isToday = iso === todayISO;
      var isTom = iso === tomISO;
      var isSel = iso === mcal.selectedISO;
      html += '<div class="cal-ag-group' + (isToday ? ' today' : '') + (isSel ? ' is-selected' : '') + '" data-mag-date="' + esc(iso) + '">' +
        '<div class="cal-ag-date">' +
          '<strong>' + esc(formatLongDateES(iso)) + '</strong>' +
          (isToday ? '<span class="pill pill-blue">Hoy</span>' : (isTom ? '<span class="pill pill-aqua">Mañana</span>' : '')) +
        '</div>' +
        '<div class="cal-ag-items">' +
          list.map(renderLevCard).join('') +
        '</div>' +
      '</div>';
    });
    host.innerHTML = html;
  }

  function renderDaySidebar(byDate, allItems) {
    var selISO = mcal.selectedISO;
    var lbl = el('mcal-selected-date-label');
    var cnt = el('mcal-selected-count');
    var listHost = el('mcal-day-detail-list');
    var upHost = el('mcal-upcoming-list');

    if (lbl) lbl.textContent = formatLongDateES(selISO);
    var dayList = byDate.get(selISO) || [];
    if (cnt) cnt.textContent = dayList.length + (dayList.length === 1 ? ' levantamiento' : ' levantamientos');

    if (listHost) {
      if (!dayList.length) {
        listHost.innerHTML = '<div class="cal-side-empty">Sin levantamientos en esta fecha.<br><button type="button" class="btn btn-line btn-xs" style="margin-top:8px" data-mlev-add="' + esc(selISO) + '"><i class="fa-solid fa-plus"></i> Agendar en este día</button></div>';
      } else {
        listHost.innerHTML = dayList.map(renderLevCard).join('');
      }
    }

    if (upHost) {
      var todayISO = formatDateISO(TODAY);
      var in14ISO = formatDateISO(addDays(TODAY, 14));
      var upcoming = allItems.filter(function (it) { return it.fecha >= todayISO && it.fecha <= in14ISO; }).slice(0, 12);
      if (!upcoming.length) {
        upHost.innerHTML = '<div class="cal-side-empty">Sin levantamientos próximos en los siguientes 14 días.</div>';
      } else {
        upHost.innerHTML = upcoming.map(function (it) {
          var upTime = it.hora ? ('<small class="cal-up-time">' + esc(formatTimeLabel(it.hora)) + '</small>') : '';
          return '<div class="cal-up-row" data-mlev-edit="' + esc(it.id) + '" role="button" tabindex="0">' +
            '<div class="cal-up-date">' + esc(formatShort(it.fecha)) + upTime + '</div>' +
            '<div class="cal-up-info">' +
              '<strong>' + esc(it.cliente) + '</strong>' +
              '<span>' + esc(it.descripcion || it.direccion || 'Levantamiento') + '</span>' +
            '</div>' +
          '</div>';
        }).join('');
      }
    }
  }

  function syncModeDom() {
    var isAg = mcal.mode === 'agenda';
    var root = el('manto-subview-calendario');
    if (root) root.setAttribute('data-cal-mode', mcal.mode);
    el('mcal-mode-grid')?.classList.toggle('on', !isAg);
    el('mcal-mode-agenda')?.classList.toggle('on', isAg);
    el('mcal-grid-wrap')?.classList.toggle('hidden', isAg);
    el('mcal-agenda-wrap')?.classList.toggle('hidden', !isAg);
  }

  function wireEvents() {
    if (mcal.wired) return;
    var root = el('manto-subview-calendario');
    if (!root) return;
    mcal.wired = true;

    root.addEventListener('click', function (e) {
      if (e.target.closest('.cal-maps-btn, .cal-ts-maps')) {
        e.stopPropagation();
        return;
      }
      var addTrig = e.target.closest('[data-mlev-add]');
      if (addTrig) {
        e.stopPropagation();
        window.openMantoLevModal(null, addTrig.getAttribute('data-mlev-add'));
        return;
      }
      var editTrig = e.target.closest('[data-mlev-edit]');
      if (editTrig) {
        e.stopPropagation();
        window.openMantoLevModal(editTrig.getAttribute('data-mlev-edit'));
        return;
      }
      var dayCell = e.target.closest('[data-mcal-date]');
      if (dayCell) {
        var iso = dayCell.getAttribute('data-mcal-date');
        mcal.selectedISO = iso;
        var dObj = parseDate(iso);
        if (dObj && (dObj.getFullYear() !== mcal.year || dObj.getMonth() !== mcal.month)) {
          mcal.year = dObj.getFullYear();
          mcal.month = dObj.getMonth();
        }
        renderMantoCalendario();
      }
    });
  }

  function renderMantoCalendario() {
    if (!el('manto-subview-calendario')) return;
    wireEvents();

    var titleEl = el('mcal-month-title');
    if (titleEl) titleEl.textContent = MONTHS_ES[mcal.month] + ' ' + mcal.year;

    var allItems = (mcal.items || []).slice().sort(function (a, b) {
      return (a.fecha || '').localeCompare(b.fecha || '') || (a.hora || '99:99').localeCompare(b.hora || '99:99');
    });

    var byDate = new Map();
    allItems.forEach(function (it) {
      if (!byDate.has(it.fecha)) byDate.set(it.fecha, []);
      byDate.get(it.fecha).push(it);
    });

    var monthPrefix = mcal.year + '-' + pad(mcal.month + 1);
    var monthItems = allItems.filter(function (it) { return (it.fecha || '').startsWith(monthPrefix); });
    var todayISO = formatDateISO(TODAY);
    var tomISO = formatDateISO(addDays(TODAY, 1));
    var nearCnt = allItems.filter(function (it) { return it.fecha === todayISO || it.fecha === tomISO; }).length;

    var kpiHost = el('mcal-kpis');
    if (kpiHost) {
      kpiHost.innerHTML =
        '<span>Este mes:<b style="color:#4F46E5">' + monthItems.length + '</b></span>' +
        '<span>Hoy / Mañana:<b style="color:var(--blue)">' + nearCnt + '</b></span>' +
        '<span>Total agendados:<b>' + allItems.length + '</b></span>';
    }

    var badgeCnt = el('manto-cal-tab-cnt');
    if (badgeCnt) badgeCnt.textContent = String(allItems.length);

    renderTodayStrip(allItems);
    syncModeDom();
    if (mcal.mode === 'grid') renderMonthGrid(byDate);
    else renderAgendaMode(monthItems);
    renderDaySidebar(byDate, allItems);
  }
  window.renderMantoCalendario = renderMantoCalendario;

  window.mcalShiftMonth = function (delta) {
    var d = new Date(mcal.year, mcal.month + delta, 1);
    mcal.year = d.getFullYear();
    mcal.month = d.getMonth();
    var todayISO = formatDateISO(TODAY);
    var prefix = mcal.year + '-' + pad(mcal.month + 1);
    mcal.selectedISO = todayISO.startsWith(prefix) ? todayISO : (prefix + '-01');
    renderMantoCalendario();
  };

  window.mcalGoToday = function () {
    mcal.year = TODAY.getFullYear();
    mcal.month = TODAY.getMonth();
    mcal.selectedISO = formatDateISO(TODAY);
    renderMantoCalendario();
  };

  window.mcalGoTomorrow = function () {
    var tom = addDays(TODAY, 1);
    mcal.year = tom.getFullYear();
    mcal.month = tom.getMonth();
    mcal.selectedISO = formatDateISO(tom);
    renderMantoCalendario();
  };

  window.mcalSetViewMode = function (mode) {
    mcal.mode = mode === 'agenda' ? 'agenda' : 'grid';
    renderMantoCalendario();
  };

  /* ---------- Modal Agendar / Editar Levantamiento ---------- */
  window.syncMantoLevMapsBtn = function () {
    var inp = el('mlev-direccion');
    var btn = el('btn-mlev-maps');
    if (!btn) return;
    var url = mapsUrlOf(inp ? inp.value : '');
    if (url) {
      btn.href = url;
      btn.classList.remove('is-disabled');
    } else {
      btn.href = '#';
      btn.classList.add('is-disabled');
    }
  };

  window.openMantoLevModal = function (id, presetDate) {
    var item = id ? mcal.items.find(function (x) { return x.id === id; }) : null;
    mcal.editingId = item ? item.id : '';
    el('mlev-modal-title').textContent = item ? 'Editar levantamiento' : 'Agendar levantamiento';
    el('mlev-cliente').value = item ? (item.cliente || '') : '';
    el('mlev-fecha').value = item ? (item.fecha || '') : (presetDate || mcal.selectedISO || formatDateISO(TODAY));
    el('mlev-hora').value = item ? (item.hora || '') : '';
    el('mlev-direccion').value = item ? (item.direccion || '') : '';
    el('mlev-desc').value = item ? (item.descripcion || '') : '';
    el('btn-mlev-delete')?.classList.toggle('hidden', !item);
    el('mlev-status').textContent = '';
    window.syncMantoLevMapsBtn();
    el('mantoLevModal')?.classList.add('open');
    setTimeout(function () { el('mlev-cliente')?.focus(); }, 30);
  };

  window.closeMantoLevModal = function () {
    el('mantoLevModal')?.classList.remove('open');
    mcal.editingId = '';
  };

  window.saveMantoLev = async function () {
    if (mcal.saving) return;
    var cliente = (el('mlev-cliente')?.value || '').trim();
    var fecha = (el('mlev-fecha')?.value || '').trim();
    var hora = (el('mlev-hora')?.value || '').trim();
    var direccion = (el('mlev-direccion')?.value || '').trim();
    var descripcion = (el('mlev-desc')?.value || '').trim();
    var st = el('mlev-status');

    if (!cliente) { st.textContent = 'Escribe el nombre del cliente.'; el('mlev-cliente')?.focus(); return; }
    if (!fecha) { st.textContent = 'Selecciona la fecha del levantamiento.'; el('mlev-fecha')?.focus(); return; }

    mcal.saving = true;
    st.textContent = 'Guardando en el servidor…';
    var btn = el('btn-mlev-save');
    if (btn) btn.disabled = true;
    try {
      var res = await api('manto-levantamientos', {
        subAction: 'upsert',
        item: {
          id: mcal.editingId || undefined,
          cliente: cliente,
          fecha: fecha,
          hora: hora,
          direccion: direccion,
          descripcion: descripcion
        }
      });
      mcal.items = Array.isArray(res.items) ? res.items : mcal.items;
      mcal.loaded = true;
      var dObj = parseDate(fecha);
      if (dObj) {
        mcal.year = dObj.getFullYear();
        mcal.month = dObj.getMonth();
        mcal.selectedISO = fecha;
      }
      window.closeMantoLevModal();
      renderMantoCalendario();
    } catch (e) {
      st.textContent = e.message || 'No se pudo guardar el levantamiento.';
    } finally {
      mcal.saving = false;
      if (btn) btn.disabled = false;
    }
  };

  window.deleteMantoLev = async function () {
    if (!mcal.editingId || mcal.saving) return;
    if (!confirm('¿Eliminar este levantamiento del calendario de Manto?')) return;
    mcal.saving = true;
    var st = el('mlev-status');
    st.textContent = 'Eliminando…';
    try {
      var res = await api('manto-levantamientos', {
        subAction: 'delete',
        id: mcal.editingId
      });
      mcal.items = Array.isArray(res.items) ? res.items : mcal.items;
      window.closeMantoLevModal();
      renderMantoCalendario();
    } catch (e) {
      st.textContent = e.message || 'No se pudo eliminar.';
    } finally {
      mcal.saving = false;
    }
  };
})();
