/* Proyecciones: comparativa histórica Proveedor vs. Cuadrilla, separación pequeñas/grandes,
   gráfica mensual, pipeline, cobranza esperada y rentabilidad interactiva por estado.
   Solo lee los datos ya cargados (udas, gastos). No modifica registros. */
(function () {
  'use strict';

  var DONE = ['Completado', 'Completada', 'Por cobrar', 'Pagada'];
  var GROUPS = [
    ['TRAMITE', 'En trámite'], ['OBRA', 'En obra'], ['COBRO', 'Por cobrar'],
    ['PAGADA', 'Pagadas'], ['PAUSA', 'En pausa'], ['CANCEL', 'Canceladas']
  ];
  var COLORS = { TRAMITE: '#EBA028', OBRA: '#1C66B0', COBRO: '#3FB984', PAGADA: '#1E9E68', PAUSA: '#8FA3BD', CANCEL: '#CF3E3E' };

  function el(id) { return document.getElementById(id); }
  function pad(n) { return String(n).padStart(2, '0'); }
  function esc(s) { return typeof escapeText === 'function' ? escapeText(String(s == null ? '' : s)) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function mxn(n, dec) {
    var d = dec || 0;
    return (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('es-MX', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function compact(n) {
    var a = Math.abs(n), s = n < 0 ? '-' : '';
    if (a >= 1e6) return s + '$' + (a / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
    if (a >= 1e3) return s + '$' + Math.round(a / 1e3) + 'k';
    return s + '$' + Math.round(a);
  }
  function venta(u) { return grossSale(parseFloat(u.venta) || 0); }
  function expenseMap() {
    var m = new Map();
    gastos.forEach(function (g) { m.set(g.uda, (m.get(g.uda) || 0) + (parseFloat(g.monto) || 0)); });
    return m;
  }
  function stateOf(u) {
    var raw = u.region || '';
    return (typeof DocTools !== 'undefined' && DocTools && DocTools.stateName ? DocTools.stateName(raw) : raw) || raw || 'Sin estado';
  }
  function inScope(u, exp, scope) {
    if (typeof matchesProyScope === 'function') return matchesProyScope(u, exp, scope);
    return true;
  }
  function niceStep(x) {
    if (!(x > 0)) return 1;
    var p = Math.pow(10, Math.floor(Math.log10(x))), f = x / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  }
  function empty(msg) { return '<div class="proy-empty">' + msg + '</div>'; }

  var NS = 'http://www.w3.org/2000/svg';
  function svgEl(name, attrs, text) {
    var n = document.createElementNS(NS, name);
    for (var k in attrs) { if (Object.prototype.hasOwnProperty.call(attrs, k)) n.setAttribute(k, attrs[k]); }
    if (text != null) n.textContent = text;
    return n;
  }

  /* ---------- 3. Comparativa histórica mes a mes: Proveedor vs. Cuadrilla ---------- */
  function renderCompareSection(prod, sim) {
    var kpiHost = el('proy-compare-kpis');
    var chartHost = el('proy-compare-chart');
    var tbody = el('tbody-proy-compare');
    if (!tbody || !sim) return;

    var months = prod.months.filter(function (m) { return m.key !== 'SIN-FECHA'; });
    if (!months.length) {
      if (kpiHost) kpiHost.innerHTML = '';
      if (chartHost) { chartHost.replaceChildren(); chartHost.innerHTML = empty('No hay meses con obras terminadas en este alcance para comparar.'); }
      tbody.innerHTML = '<tr><td colspan="8" class="proy-empty">Selecciona otro estado o tamaño con obras terminadas para ver el comparativo mes a mes.</td></tr>';
      return;
    }

    var totVenta = 0, totProvGasto = 0, totCrewCosto = 0, won = 0;
    var rows = months.map(function (m) {
      var mat = Math.round(m.ventaIva * (sim.matPct / 100) * 100) / 100;
      var crewCost = Math.round((sim.monthlyFixed + mat) * 100) / 100;
      var provUtil = m.utilidad;
      var crewUtil = Math.round((m.ventaIva - crewCost) * 100) / 100;
      var diff = Math.round((crewUtil - provUtil) * 100) / 100;
      totVenta += m.ventaIva;
      totProvGasto += m.gasto;
      totCrewCosto += crewCost;
      if (diff >= 0) won++;
      return {
        key: m.key, label: m.label, count: m.count, ventaIva: m.ventaIva,
        provGasto: m.gasto, provUtil: provUtil,
        crewCost: crewCost, matCost: mat, crewUtil: crewUtil, diff: diff
      };
    });

    var totProvUtil = Math.round((totVenta - totProvGasto) * 100) / 100;
    var totCrewUtil = Math.round((totVenta - totCrewCosto) * 100) / 100;
    var totDiff = Math.round((totCrewUtil - totProvUtil) * 100) / 100;

    if (kpiHost) {
      kpiHost.innerHTML =
        '<span>Gasto Proveedor:<b style="color:var(--red)">' + mxn(Math.round(totProvGasto)) + '</b></span>' +
        '<span>Costo Cuadrilla + Mat.:<b style="color:var(--blue)">' + mxn(Math.round(totCrewCosto)) + '</b></span>' +
        '<span>Balance acumulado:<b style="color:' + (totDiff >= 0 ? 'var(--green)' : 'var(--red)') + '">' + (totDiff >= 0 ? '+' : '') + mxn(Math.round(totDiff)) + '</b></span>' +
        '<span>Conviene cuadrilla:<b>' + won + ' de ' + rows.length + ' meses</b></span>';
    }

    if (chartHost) {
      chartHost.replaceChildren();
      var chartRows = rows.slice(-12);
      var W = 860, H = 240, L = 54, R = 16, T = 22, B = 34, iw = W - L - R, ih = H - T - B;
      var maxVal = 1000;
      chartRows.forEach(function (r) { maxVal = Math.max(maxVal, r.provGasto, r.crewCost); });
      var step = niceStep(maxVal / 4);
      var top = Math.ceil(maxVal / step) * step;
      var y = function (v) { return T + ih * (1 - v / top); };

      var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Comparativa mensual Gasto Proveedor vs Costo Cuadrilla' });
      for (var v = 0; v <= top + step / 1000; v += step) {
        var yy = y(v);
        svg.appendChild(svgEl('line', { x1: L, x2: W - R, y1: yy.toFixed(1), y2: yy.toFixed(1), stroke: v === 0 ? '#9FB0C6' : '#E6ECF3', 'stroke-width': v === 0 ? 1.5 : 1 }));
        svg.appendChild(svgEl('text', { x: L - 8, y: (yy + 4).toFixed(1), 'text-anchor': 'end', 'font-size': 11, fill: '#7C8DA6' }, compact(v)));
      }

      var gw = iw / chartRows.length, bw = Math.max(10, Math.min(28, gw * 0.28)), gap = 5;
      var shortLabels = chartRows.length > 7;
      chartRows.forEach(function (r, i) {
        var cx = L + gw * i + gw / 2;
        var x0 = cx - (bw * 2 + gap) / 2;
        var pair = [
          { v: r.provGasto, c: '#E06D6D', n: 'Gasto real Proveedor' },
          { v: r.crewCost, c: '#1C66B0', n: 'Costo Cuadrilla + Mat.' }
        ];
        pair.forEach(function (b, j) {
          var yTop = y(b.v), h = Math.max(2, y(0) - yTop);
          var rect = svgEl('rect', { x: (x0 + j * (bw + gap)).toFixed(1), y: yTop.toFixed(1), width: bw.toFixed(1), height: h.toFixed(1), rx: 4, fill: b.c });
          rect.appendChild(svgEl('title', {}, r.label + ' · ' + b.n + ': ' + mxn(Math.round(b.v))));
          svg.appendChild(rect);
        });
        if (gw >= 58) {
          var badgeY = Math.min(y(r.provGasto), y(r.crewCost)) - 6;
          svg.appendChild(svgEl('text', {
            x: cx.toFixed(1), y: Math.max(13, badgeY).toFixed(1), 'text-anchor': 'middle',
            'font-size': 10.5, 'font-weight': 700, fill: r.diff >= 0 ? '#127A4D' : '#BE2E2E'
          }, (r.diff >= 0 ? '+' : '') + compact(r.diff)));
        }
        var lbl = shortLabels ? r.label.replace(/\s20(\d\d)$/, ' $1') : r.label;
        svg.appendChild(svgEl('text', { x: cx.toFixed(1), y: H - 11, 'text-anchor': 'middle', 'font-size': 11.5, 'font-weight': 600, fill: '#4A5B75' }, lbl));
      });
      chartHost.appendChild(svg);
    }

    var bodyHtml = rows.map(function (r) {
      var pill = r.diff >= 0
        ? '<span class="pill pill-green">+' + mxn(Math.round(r.diff)) + ' con cuadrilla</span>'
        : '<span class="pill pill-red">' + mxn(Math.round(r.diff)) + ' peso fijo</span>';
      return '<tr>' +
        '<td><b>' + esc(r.label) + '</b></td>' +
        '<td><span class="pill pill-gray">' + r.count + '</span></td>' +
        '<td><b>' + mxn(r.ventaIva, 0) + '</b></td>' +
        '<td style="color:var(--red)">' + mxn(r.provGasto, 0) + '</td>' +
        '<td style="font-weight:700;color:' + (r.provUtil >= 0 ? 'var(--green)' : 'var(--red)') + '">' + (r.provUtil >= 0 ? '+' : '') + mxn(r.provUtil, 0) + '</td>' +
        '<td style="color:var(--blue)">' + mxn(r.crewCost, 0) + ' <small style="color:var(--ink-3)">(fijo + ' + mxn(r.matCost, 0) + ' mat.)</small></td>' +
        '<td style="font-weight:700;color:' + (r.crewUtil >= 0 ? 'var(--green)' : 'var(--red)') + '">' + (r.crewUtil >= 0 ? '+' : '') + mxn(r.crewUtil, 0) + '</td>' +
        '<td>' + pill + '</td>' +
      '</tr>';
    }).join('');

    var totPill = totDiff >= 0
      ? '<span class="pill pill-green">+' + mxn(Math.round(totDiff)) + ' ahorro neto</span>'
      : '<span class="pill pill-red">' + mxn(Math.round(totDiff)) + ' neto</span>';

    bodyHtml += '<tr class="compare-total-row">' +
      '<td><b>TOTAL (' + rows.length + ' meses)</b></td>' +
      '<td><b>' + prod.totalCount + '</b></td>' +
      '<td><b>' + mxn(totVenta, 0) + '</b></td>' +
      '<td style="color:var(--red)"><b>' + mxn(totProvGasto, 0) + '</b></td>' +
      '<td style="color:' + (totProvUtil >= 0 ? 'var(--green)' : 'var(--red)') + '"><b>' + (totProvUtil >= 0 ? '+' : '') + mxn(totProvUtil, 0) + '</b></td>' +
      '<td style="color:var(--blue)"><b>' + mxn(totCrewCosto, 0) + '</b></td>' +
      '<td style="color:' + (totCrewUtil >= 0 ? 'var(--green)' : 'var(--red)') + '"><b>' + (totCrewUtil >= 0 ? '+' : '') + mxn(totCrewUtil, 0) + '</b></td>' +
      '<td>' + totPill + '</td>' +
    '</tr>';

    tbody.innerHTML = bodyHtml;
  }

  /* ---------- 5. Utilidad separada: Obras pequeñas vs. Obras grandes ---------- */
  var SIZE_KEY = 'bbva_proy_size_split_v1';
  var sizeWired = false;

  function loadSizePrefs() {
    var thrEl = el('proy-size-threshold'), basEl = el('proy-size-basis');
    if (!thrEl || !basEl) return;
    try {
      var saved = JSON.parse(localStorage.getItem(SIZE_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        if (typeof saved.threshold === 'number' && saved.threshold >= 0) thrEl.value = String(saved.threshold);
        if (['venta_iva', 'venta_net', 'costo'].indexOf(saved.basis) > -1) basEl.value = saved.basis;
      }
    } catch (e) {}
  }

  function saveSizePrefs(threshold, basis) {
    try { localStorage.setItem(SIZE_KEY, JSON.stringify({ threshold: threshold, basis: basis })); } catch (e) {}
  }

  function wireSizeControls() {
    if (sizeWired) return;
    var thrEl = el('proy-size-threshold'), basEl = el('proy-size-basis');
    if (!thrEl || !basEl) return;
    sizeWired = true;
    loadSizePrefs();
    var onChange = function () {
      var t = Math.max(0, parseFloat(thrEl.value) || 0);
      saveSizePrefs(t, basEl.value);
      if (typeof renderProyeccionesView === 'function') renderProyeccionesView();
      else renderSizeSplit(typeof getProyScopeFilter === 'function' ? getProyScopeFilter() : null);
    };
    thrEl.addEventListener('input', onChange);
    basEl.addEventListener('change', onChange);
  }

  function renderSizeSplit(scope) {
    var summaryHost = el('proy-size-summary');
    var tbody = el('tbody-proy-size-mes');
    if (!summaryHost || !tbody) return;
    wireSizeControls();

    var thrEl = el('proy-size-threshold'), basEl = el('proy-size-basis');
    var threshold = Math.max(0, parseFloat(thrEl ? thrEl.value : 100000) || 100000);
    var basis = basEl ? basEl.value : 'venta_iva';
    var exp = expenseMap();
    var activeRegion = scope && scope.region ? scope.region : 'ALL';

    var small = { n: 0, v: 0, g: 0, u: 0 };
    var large = { n: 0, v: 0, g: 0, u: 0 };
    var byMonth = new Map();

    udas.forEach(function (u) {
      if (DONE.indexOf(u.estatus) < 0) return;
      if (activeRegion !== 'ALL' && stateOf(u) !== activeRegion) return;
      var vNet = parseFloat(u.venta) || 0;
      var vIva = venta(u);
      var gReal = exp.get(u.uda) || 0;
      var util = Math.round((vIva - gReal) * 100) / 100;

      var metric = basis === 'venta_net' ? vNet : (basis === 'costo' ? gReal : vIva);
      var isLarge = metric >= threshold;
      var bucket = isLarge ? large : small;
      bucket.n++;
      bucket.v = Math.round((bucket.v + vIva) * 100) / 100;
      bucket.g = Math.round((bucket.g + gReal) * 100) / 100;
      bucket.u = Math.round((bucket.u + util) * 100) / 100;

      var d = parseDate(u.fFin || u.fFact || u.fPago || u.fLim || u.fAsig || '');
      var key = d ? (d.getFullYear() + '-' + pad(d.getMonth() + 1)) : 'SIN-FECHA';
      var label = d ? (function (t) { return t.charAt(0).toUpperCase() + t.slice(1); })(d.toLocaleDateString('es-MX', { month: 'short', year: 'numeric' }).replace(/\./g, '')) : 'Sin fecha de fin';
      if (!byMonth.has(key)) byMonth.set(key, { key: key, label: label, sn: 0, su: 0, ln: 0, lu: 0 });
      var m = byMonth.get(key);
      if (isLarge) { m.ln++; m.lu = Math.round((m.lu + util) * 100) / 100; }
      else { m.sn++; m.su = Math.round((m.su + util) * 100) / 100; }
    });

    function cardHtml(title, tag, b, cls) {
      var margin = b.v > 0 ? Math.round((b.u / b.v) * 1000) / 10 : 0;
      var avgU = b.n > 0 ? Math.round((b.u / b.n) * 100) / 100 : 0;
      var selectedCls = (scope && ((cls === 'small' && scope.size === 'SMALL') || (cls === 'large' && scope.size === 'LARGE'))) ? ' is-active-size' : '';
      return '<div class="size-box ' + cls + selectedCls + '">' +
        '<div class="size-box-head"><strong>' + title + '</strong><span class="pill ' + (cls === 'large' ? 'pill-blue' : 'pill-gray') + '">' + tag + '</span></div>' +
        '<div class="size-box-util" style="color:' + (b.u >= 0 ? 'var(--green)' : 'var(--red)') + '">' + (b.u >= 0 ? '+' : '') + mxn(b.u) + ' <small>utilidad c/IVA</small></div>' +
        '<div class="size-box-meta">' +
          '<span>Obras: <b>' + b.n + '</b></span>' +
          '<span>Venta c/IVA: <b>' + mxn(b.v) + '</b></span>' +
          '<span>Gasto: <b style="color:var(--red)">' + mxn(b.g) + '</b></span>' +
          '<span>Margen: <b>' + margin + '%</b></span>' +
          '<span>Prom./obra: <b>' + mxn(avgU) + '</b></span>' +
        '</div>' +
      '</div>';
    }

    var thrLabel = mxn(threshold);
    summaryHost.innerHTML =
      cardHtml('Obras pequeñas', '< ' + thrLabel, small, 'small') +
      cardHtml('Obras grandes', '≥ ' + thrLabel, large, 'large');

    if (!byMonth.size) {
      tbody.innerHTML = '<tr><td colspan="6" class="proy-empty">Aún no hay obras terminadas en este estado.</td></tr>';
      return;
    }

    tbody.innerHTML = Array.from(byMonth.values()).sort(function (a, b) { return a.key.localeCompare(b.key); }).map(function (m) {
      var tot = Math.round((m.su + m.lu) * 100) / 100;
      return '<tr>' +
        '<td><b>' + esc(m.label) + '</b></td>' +
        '<td><span class="pill pill-gray">' + m.sn + '</span></td>' +
        '<td style="font-weight:700;color:' + (m.su >= 0 ? 'var(--green)' : 'var(--red)') + '">' + (m.sn ? ((m.su >= 0 ? '+' : '') + mxn(m.su)) : '---') + '</td>' +
        '<td><span class="pill pill-blue">' + m.ln + '</span></td>' +
        '<td style="font-weight:700;color:' + (m.lu >= 0 ? 'var(--green)' : 'var(--red)') + '">' + (m.ln ? ((m.lu >= 0 ? '+' : '') + mxn(m.lu)) : '---') + '</td>' +
        '<td style="font-weight:800;color:' + (tot >= 0 ? 'var(--green)' : 'var(--red)') + '">' + (tot >= 0 ? '+' : '') + mxn(tot) + '</td>' +
      '</tr>';
    }).join('');
  }

  /* ---------- Gráfica: venta, gasto y utilidad por mes ---------- */
  function renderChart(prod) {
    var host = el('proy-chart');
    if (!host) return;
    host.replaceChildren();
    var months = prod.months.filter(function (m) { return m.key !== 'SIN-FECHA'; }).slice(-12);
    if (!months.length) { host.innerHTML = empty('Aún no hay obras terminadas en este alcance para graficar.'); return; }

    var W = 720, H = 290, L = 50, R = 12, T = 18, B = 34, iw = W - L - R, ih = H - T - B;
    var vals = [0];
    months.forEach(function (m) { vals.push(m.ventaIva, m.gasto, m.utilidad); });
    var max = Math.max.apply(null, vals), min = Math.min.apply(null, vals);
    var step = niceStep((max - min) / 4);
    var top = Math.ceil(max / step) * step, bot = Math.floor(min / step) * step;
    if (top === bot) top = bot + step;
    var y = function (v) { return T + ih * (1 - (v - bot) / (top - bot)); };

    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Venta, gasto y utilidad por mes' });

    for (var v = bot; v <= top + step / 1000; v += step) {
      var yy = y(v), zero = Math.abs(v) < step / 1000;
      svg.appendChild(svgEl('line', { x1: L, x2: W - R, y1: yy.toFixed(1), y2: yy.toFixed(1), stroke: zero ? '#9FB0C6' : '#E6ECF3', 'stroke-width': zero ? 1.5 : 1 }));
      svg.appendChild(svgEl('text', { x: L - 8, y: (yy + 4).toFixed(1), 'text-anchor': 'end', 'font-size': 11, fill: '#7C8DA6' }, compact(v)));
    }

    var gw = iw / months.length, bw = Math.max(8, Math.min(22, gw * 0.2)), gap = 3;
    var shortLabels = months.length > 6;
    months.forEach(function (m, i) {
      var cx = L + gw * i + gw / 2;
      var bars = [
        { v: m.ventaIva, c: '#1C66B0', n: 'Venta' },
        { v: m.gasto, c: '#E07878', n: 'Gasto' },
        { v: m.utilidad, c: m.utilidad >= 0 ? '#1E9E68' : '#CF3E3E', n: 'Utilidad' }
      ];
      var x0 = cx - (bw * 3 + gap * 2) / 2;
      bars.forEach(function (b, j) {
        var yTop = Math.min(y(b.v), y(0)), h = Math.max(1.5, Math.abs(y(b.v) - y(0)));
        var rect = svgEl('rect', { x: (x0 + j * (bw + gap)).toFixed(1), y: yTop.toFixed(1), width: bw.toFixed(1), height: h.toFixed(1), rx: 3, fill: b.c });
        rect.appendChild(svgEl('title', {}, m.label + ' · ' + b.n + ': ' + mxn(b.v)));
        svg.appendChild(rect);
      });
      if (gw >= 64) {
        var ly = m.utilidad >= 0 ? y(m.utilidad) - 6 : y(m.utilidad) + 14;
        svg.appendChild(svgEl('text', {
          x: (x0 + 2 * (bw + gap) + bw / 2).toFixed(1), y: ly.toFixed(1), 'text-anchor': 'middle',
          'font-size': 10.5, 'font-weight': 700, fill: m.utilidad >= 0 ? '#16784F' : '#B02F2F'
        }, compact(m.utilidad)));
      }
      var lbl = shortLabels ? m.label.replace(/\s20(\d\d)$/, ' $1') : m.label;
      svg.appendChild(svgEl('text', { x: cx.toFixed(1), y: H - 12, 'text-anchor': 'middle', 'font-size': 11.5, 'font-weight': 600, fill: '#4A5B75' }, lbl));
    });
    host.appendChild(svg);
  }

  /* ---------- Pipeline: cuánta venta hay en cada etapa ---------- */
  function renderPipeline(scope) {
    var host = el('proy-pipeline');
    if (!host) return;
    var exp = expenseMap();
    var sums = {};
    GROUPS.forEach(function (g) { sums[g[0]] = { n: 0, v: 0 }; });
    udas.forEach(function (u) {
      if (!inScope(u, exp, scope)) return;
      for (var i = 0; i < GROUPS.length; i++) {
        var k = GROUPS[i][0];
        if ((FILTER_GROUPS[k] || []).indexOf(u.estatus) > -1) { sums[k].n++; sums[k].v += venta(u); break; }
      }
    });
    var max = 1;
    GROUPS.forEach(function (g) { max = Math.max(max, sums[g[0]].v); });
    var html = '<div class="pl-wrap">';
    GROUPS.forEach(function (g) {
      var k = g[0], s = sums[k], pct = Math.max(s.v > 0 ? 3 : 0, Math.round(s.v / max * 100));
      html += '<div class="pl-row' + (k === 'CANCEL' ? ' muted' : '') + '"><span class="pl-name">' + g[1] + '<small>' + s.n + (s.n === 1 ? ' obra' : ' obras') + '</small></span>' +
        '<div class="pl-track"><i class="pl-bar" style="width:' + pct + '%;background:' + COLORS[k] + '"></i></div><b>' + mxn(s.v) + '</b></div>';
    });
    var pending = sums.TRAMITE.v + sums.OBRA.v + sums.PAUSA.v + sums.COBRO.v;
    html += '<div class="pl-total"><span>Venta por ingresar</span><b>' + mxn(pending) + '</b><small>En trámite, en obra, en pausa y por cobrar (c/IVA). Las canceladas no cuentan.</small></div></div>';
    host.innerHTML = html;
  }

  /* ---------- Cobranza esperada por mes ---------- */
  function renderCobros(scope) {
    var tbody = el('tbody-proy-cobros'), sub = el('proy-cobros-sub');
    if (!tbody) return;
    var exp = expenseMap();
    var globalPay = parseInt((el('globalSlaPay') || {}).value, 10) || 120;
    var now = new Date(TODAY), curKey = now.getFullYear() + '-' + pad(now.getMonth() + 1);
    var rows = new Map(), total = 0, overdue = 0;

    udas.forEach(function (u) {
      if (u.estatus !== 'Por cobrar') return;
      if (!inScope(u, exp, scope)) return;
      var v = venta(u);
      total += v;
      var base = parseDate(u.fFact) || parseDate(u.fFin);
      var sla = u.slaPay === 0 ? 0 : (u.slaPay || globalPay);
      var key, label;
      if (!base) { key = 'ZZ'; label = 'Sin fecha de factura ni fin de obra'; }
      else if (!sla) { key = 'ZY'; label = 'Sin plazo de pago definido'; }
      else {
        var est = addDays(base, sla);
        key = est.getFullYear() + '-' + pad(est.getMonth() + 1);
        var t = est.toLocaleDateString('es-MX', { month: 'long', year: 'numeric' });
        label = t.charAt(0).toUpperCase() + t.slice(1);
        if (est < now) overdue += v;
      }
      if (!rows.has(key)) rows.set(key, { key: key, label: label, n: 0, v: 0 });
      var r = rows.get(key); r.n++; r.v += v;
    });

    if (sub) sub.textContent = rows.size ? 'Por cobrar: ' + mxn(total) + ' · Ya vencido: ' + mxn(overdue) : 'Fecha estimada = factura (o fin de obra) + plazo de pago.';
    if (!rows.size) { tbody.innerHTML = '<tr><td colspan="4" class="proy-empty">No hay obras por cobrar en este alcance.</td></tr>'; return; }
    tbody.innerHTML = Array.from(rows.values()).sort(function (a, b) { return a.key.localeCompare(b.key); }).map(function (r) {
      var pill = '<span class="pill pill-blue">Próximo</span>';
      if (r.key === 'ZZ' || r.key === 'ZY') pill = '<span class="pill">Sin fecha</span>';
      else if (r.key < curKey) pill = '<span class="pill pill-red">Vencido</span>';
      else if (r.key === curKey) pill = '<span class="pill pill-warn">Este mes</span>';
      return '<tr><td><b>' + esc(r.label) + '</b></td><td><span class="pill pill-blue">' + r.n + '</span></td><td><b>' + mxn(r.v, 2) + '</b></td><td>' + pill + '</td></tr>';
    }).join('');
  }

  /* ---------- 4. Rentabilidad por estado (interactiva: clic filtra toda la vista) ---------- */
  function renderRegions(scope) {
    var tbody = el('tbody-proy-region');
    if (!tbody) return;
    var exp = expenseMap(), map = new Map();
    var sizeOnlyScope = scope ? { region: 'ALL', size: scope.size, threshold: scope.threshold, basis: scope.basis } : null;
    var activeRegion = scope && scope.region ? scope.region : 'ALL';

    udas.forEach(function (u) {
      if (DONE.indexOf(u.estatus) < 0) return;
      if (sizeOnlyScope && !inScope(u, exp, sizeOnlyScope)) return;
      var name = stateOf(u);
      if (!map.has(name)) map.set(name, { name: name, n: 0, v: 0, g: 0 });
      var r = map.get(name); r.n++; r.v += venta(u); r.g += exp.get(u.uda) || 0;
    });
    if (!map.size) { tbody.innerHTML = '<tr><td colspan="6" class="proy-empty">Aún no hay obras terminadas.</td></tr>'; return; }
    tbody.innerHTML = Array.from(map.values()).sort(function (a, b) { return (b.v - b.g) - (a.v - a.g); }).map(function (r) {
      var util = r.v - r.g, margin = r.v > 0 ? Math.round(util / r.v * 1000) / 10 : 0;
      var isSel = activeRegion === r.name;
      var safeArg = /^[-\p{L}\p{N}_. ]{1,100}$/u.test(r.name) ? ("onclick=\"selectProyeccionRegion('" + esc(r.name) + "')\"") : '';
      return '<tr class="' + (isSel ? 'region-selected' : '') + '" ' + safeArg + ' title="Clic para filtrar toda la vista en ' + esc(r.name) + '">' +
        '<td><b>' + esc(r.name) + '</b>' + (isSel ? ' <span class="pill pill-aqua">Filtrado</span>' : '') + '</td>' +
        '<td><span class="pill pill-blue">' + r.n + '</span></td>' +
        '<td>' + mxn(r.v) + '</td>' +
        '<td style="color:var(--red)">' + mxn(r.g) + '</td>' +
        '<td style="font-weight:700;color:' + (util >= 0 ? 'var(--green)' : 'var(--red)') + '">' + (util >= 0 ? '+' : '') + mxn(util) + '</td>' +
        '<td><span class="pill ' + (util >= 0 ? 'pill-green' : 'pill-red') + '">' + margin + '%</span></td></tr>';
    }).join('');
  }


  /* ---------- 3B. Simulación por Servicio Individual + Gasto de Material Aproximado ---------- */
  var SRV_KEY = 'bbva_proy_service_sim_v1';
  var srvState = null;
  var srvWired = false;
  var latestSimRef = null;

  function loadSrvState() {
    if (srvState) return srvState;
    srvState = { statusFilter: 'DONE', selected: {}, items: {} };
    try {
      var raw = JSON.parse(localStorage.getItem(SRV_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        if (['DONE', 'ACTIVE', 'ALL_VALID'].indexOf(raw.statusFilter) > -1) srvState.statusFilter = raw.statusFilter;
        if (raw.selected && typeof raw.selected === 'object') srvState.selected = raw.selected;
        if (raw.items && typeof raw.items === 'object') srvState.items = raw.items;
      }
    } catch (e) {}
    return srvState;
  }

  function saveSrvState() {
    if (!srvState) return;
    try { localStorage.setItem(SRV_KEY, JSON.stringify(srvState)); } catch (e) {}
  }

  function inferMaterialExpenses(code) {
    var sum = 0;
    gastos.forEach(function (g) {
      if (g.uda === code && g.cat === 'Materiales') sum += (parseFloat(g.monto) || 0);
    });
    return Math.round(sum * 100) / 100;
  }

  function inferExtraExpenses(code) {
    var sum = 0;
    gastos.forEach(function (g) {
      if (g.uda === code && ['Viáticos', 'Transporte', 'Vuelos'].indexOf(g.cat) > -1) sum += (parseFloat(g.monto) || 0);
    });
    return Math.round(sum * 100) / 100;
  }

  function defaultSrvEntry(u, sim) {
    var vIva = venta(u);
    var matReal = inferMaterialExpenses(u.uda);
    var pct = sim ? (sim.matPct || 20) : 20;
    var matDefault = matReal > 0 ? matReal : Math.round(vIva * (pct / 100));
    var extReal = inferExtraExpenses(u.uda);
    var daysGuess = 2;
    if (vIva >= 100000) daysGuess = 10;
    else if (vIva >= 50000) daysGuess = 5;
    else if (vIva >= 25000) daysGuess = 3;
    return {
      days: daysGuess,
      mat: matDefault,
      matSrc: matReal > 0 ? 'gastos' : ('est ' + pct + '%'),
      extra: extReal > 0 ? Math.round(extReal) : 0
    };
  }

  function getSrvEntry(u, sim) {
    var st = loadSrvState();
    if (!st.items[u.uda]) {
      st.items[u.uda] = defaultSrvEntry(u, sim);
    }
    return st.items[u.uda];
  }

  function getFilteredServices(scope) {
    var st = loadSrvState();
    var exp = expenseMap();
    var cancelSet = ['Cancelado', 'Cancelada', 'Desestimado', 'Desestimada'];
    return udas.filter(function (u) {
      if (cancelSet.indexOf(u.estatus) > -1) return false;
      var isDone = DONE.indexOf(u.estatus) > -1;
      if (st.statusFilter === 'DONE' && !isDone) return false;
      if (st.statusFilter === 'ACTIVE' && isDone) return false;
      if (!inScope(u, exp, scope)) return false;
      return true;
    });
  }

  function computeServicesSummary(list, sim) {
    var st = loadSrvState();
    var exp = expenseMap();
    var dailyRate = sim ? sim.dailyCrewCost : 1583.33;
    var selCount = 0, totDays = 0, totVenta = 0, totProvGasto = 0, totMat = 0, totExtra = 0, totCrewLabor = 0, totCrewCost = 0;
    var selectedRows = [];

    list.forEach(function (u) {
      if (!st.selected[u.uda]) return;
      var entry = getSrvEntry(u, sim);
      var vIva = venta(u);
      var provG = exp.get(u.uda) || (parseFloat(u.costo) || 0);
      var days = Math.max(0, parseFloat(entry.days) || 0);
      var mat = Math.max(0, parseFloat(entry.mat) || 0);
      var extra = Math.max(0, parseFloat(entry.extra) || 0);
      var labor = Math.round(days * dailyRate * 100) / 100;
      var crewC = Math.round((labor + mat + extra) * 100) / 100;
      var saving = Math.round((provG - crewC) * 100) / 100;

      selCount++;
      totDays += days;
      totVenta += vIva;
      totProvGasto += provG;
      totMat += mat;
      totExtra += extra;
      totCrewLabor += labor;
      totCrewCost += crewC;
      selectedRows.push({
        uda: u.uda, sucursal: u.sucursal, cr: u.cr, desc: u.desc, estatus: u.estatus,
        ventaIva: vIva, provGasto: provG, days: days, mat: mat, extra: extra,
        labor: labor, crewCost: crewC, saving: saving
      });
    });

    var totSaving = Math.round((totProvGasto - totCrewCost) * 100) / 100;
    var provUtil = Math.round((totVenta - totProvGasto) * 100) / 100;
    var crewUtil = Math.round((totVenta - totCrewCost) * 100) / 100;

    return {
      selCount: selCount, totalListed: list.length, dailyRate: dailyRate,
      totDays: Math.round(totDays * 10) / 10,
      totVenta: totVenta, totProvGasto: totProvGasto,
      totMat: totMat, totExtra: totExtra, totCrewLabor: totCrewLabor, totCrewCost: totCrewCost,
      totSaving: totSaving, provUtil: provUtil, crewUtil: crewUtil,
      selectedRows: selectedRows
    };
  }

  window.getSelectedServicesProposalData = function (sim) {
    var scope = typeof getProyScopeFilter === 'function' ? getProyScopeFilter() : null;
    var list = getFilteredServices(scope);
    return computeServicesSummary(list, sim);
  };

  function refreshServiceKpisAndRow(udaCode) {
    var scope = typeof getProyScopeFilter === 'function' ? getProyScopeFilter() : null;
    var sim = latestSimRef || (typeof readCrewSimMetrics === 'function' ? readCrewSimMetrics() : null);
    var list = getFilteredServices(scope);
    var sum = computeServicesSummary(list, sim);
    renderServicesKpiBar(sum, sim);

    if (udaCode) {
      var u = udas.find(function (x) { return x.uda === udaCode; });
      var tr = document.querySelector('#tbody-proy-services tr[data-uda="' + CSS.escape(udaCode) + '"]');
      if (u && tr) {
        var exp = expenseMap();
        var entry = getSrvEntry(u, sim);
        var provG = exp.get(u.uda) || (parseFloat(u.costo) || 0);
        var daily = sim ? sim.dailyCrewCost : 1583.33;
        var labor = Math.round((parseFloat(entry.days) || 0) * daily);
        var crewC = Math.round(labor + (parseFloat(entry.mat) || 0) + (parseFloat(entry.extra) || 0));
        var diff = Math.round(provG - crewC);
        var cCell = tr.querySelector('.srv-crew-cell');
        var dCell = tr.querySelector('.srv-diff-cell');
        if (cCell) {
          cCell.innerHTML = '<b>' + mxn(crewC) + '</b><small style="display:block;color:var(--ink-3);font-size:11px">M.O. ' + mxn(labor) + ' + Mat. ' + mxn(Math.round(entry.mat || 0)) + '</small>';
        }
        if (dCell) {
          dCell.innerHTML = '<span class="pill ' + (diff >= 0 ? 'pill-green' : 'pill-red') + '">' + (diff >= 0 ? '+' : '') + mxn(diff) + '</span>';
        }
      }
    }
  }

  function renderServicesKpiBar(sum, sim) {
    var host = el('proy-srv-kpis');
    if (!host) return;
    var dailyTxt = mxn(Math.round(sum.dailyRate));
    if (sum.selCount === 0) {
      host.innerHTML =
        '<div class="srv-banner-empty">' +
          '<b>0 servicios seleccionados</b> · Marca con la casilla ✓ uno o varios servicios de la tabla de abajo (ej. el cajero de 9 vueltas o la base de TV) para simular cuánto te costarían con tu cuadrilla (' + dailyTxt + '/día) + material aproximado frente a lo que cobró el proveedor.' +
        '</div>';
      return;
    }
    var weeksEq = sim && sim.daysWeek ? (Math.round((sum.totDays / sim.daysWeek) * 10) / 10) : 0;
    host.innerHTML =
      '<div class="srv-kpi-grid">' +
        '<div class="srv-kpi"><span>Servicios marcados</span><b>' + sum.selCount + ' de ' + sum.totalListed + '</b><small>' + sum.totDays + ' días de cuadrilla (~' + weeksEq + ' sem)</small></div>' +
        '<div class="srv-kpi"><span>Venta c/IVA seleccionada</span><b>' + mxn(Math.round(sum.totVenta)) + '</b><small>Ingreso bruto de esos tickets</small></div>' +
        '<div class="srv-kpi"><span>Gasto Real Proveedor</span><b style="color:var(--red)">' + mxn(Math.round(sum.totProvGasto)) + '</b><small>Utilidad real: ' + (sum.provUtil >= 0 ? '+' : '') + mxn(Math.round(sum.provUtil)) + '</small></div>' +
        '<div class="srv-kpi"><span>Costo Cuadrilla + Material aprox.</span><b style="color:var(--blue)">' + mxn(Math.round(sum.totCrewCost)) + '</b><small>M.O. ' + mxn(Math.round(sum.totCrewLabor)) + ' · Mat. ' + mxn(Math.round(sum.totMat)) + (sum.totExtra > 0 ? ' · Extra ' + mxn(Math.round(sum.totExtra)) : '') + '</small></div>' +
        '<div class="srv-kpi highlight"><span>Ahorro / Mayor Utilidad</span><b style="color:' + (sum.totSaving >= 0 ? 'var(--green)' : 'var(--red)') + '">' + (sum.totSaving >= 0 ? '+' : '') + mxn(Math.round(sum.totSaving)) + '</b><small>Utilidad con cuadrilla: ' + (sum.crewUtil >= 0 ? '+' : '') + mxn(Math.round(sum.crewUtil)) + '</small></div>' +
      '</div>';
  }

  function wireServicesDelegation() {
    if (srvWired) return;
    var tbody = el('tbody-proy-services');
    var statusSel = el('proy-srv-status');
    if (!tbody || !statusSel) return;
    srvWired = true;

    var st = loadSrvState();
    statusSel.value = st.statusFilter;

    statusSel.addEventListener('change', function () {
      st.statusFilter = statusSel.value;
      saveSrvState();
      renderServicesSimulator(typeof getProyScopeFilter === 'function' ? getProyScopeFilter() : null, latestSimRef);
    });

    var btnLoss = el('btn-srv-select-loss');
    if (btnLoss) {
      btnLoss.addEventListener('click', function () {
        var scope = typeof getProyScopeFilter === 'function' ? getProyScopeFilter() : null;
        var list = getFilteredServices(scope);
        var exp = expenseMap();
        list.forEach(function (u) {
          var vIva = venta(u), g = exp.get(u.uda) || (parseFloat(u.costo) || 0);
          var margin = vIva > 0 ? ((vIva - g) / vIva) : -1;
          st.selected[u.uda] = (g > 0 && margin < 0.35);
        });
        saveSrvState();
        renderServicesSimulator(scope, latestSimRef);
      });
    }

    var btnAll = el('btn-srv-select-all');
    if (btnAll) {
      btnAll.addEventListener('click', function () {
        var scope = typeof getProyScopeFilter === 'function' ? getProyScopeFilter() : null;
        getFilteredServices(scope).forEach(function (u) { st.selected[u.uda] = true; });
        saveSrvState();
        renderServicesSimulator(scope, latestSimRef);
      });
    }

    var btnClear = el('btn-srv-clear-all');
    if (btnClear) {
      btnClear.addEventListener('click', function () {
        st.selected = {};
        saveSrvState();
        renderServicesSimulator(typeof getProyScopeFilter === 'function' ? getProyScopeFilter() : null, latestSimRef);
      });
    }

    tbody.addEventListener('change', function (e) {
      var t = e.target;
      var tr = t.closest('tr[data-uda]');
      if (!tr) return;
      var code = tr.getAttribute('data-uda');
      if (t.classList.contains('srv-chk')) {
        st.selected[code] = t.checked;
        tr.classList.toggle('srv-row-on', t.checked);
        saveSrvState();
        refreshServiceKpisAndRow(code);
      }
    });

    tbody.addEventListener('input', function (e) {
      var t = e.target;
      var tr = t.closest('tr[data-uda]');
      if (!tr) return;
      var code = tr.getAttribute('data-uda');
      var u = udas.find(function (x) { return x.uda === code; });
      if (!u) return;
      var entry = getSrvEntry(u, latestSimRef);
      if (t.classList.contains('srv-in-days')) {
        entry.days = Math.max(0, parseFloat(t.value) || 0);
      } else if (t.classList.contains('srv-in-mat')) {
        entry.mat = Math.max(0, parseFloat(t.value) || 0);
        entry.matSrc = 'manual';
      } else if (t.classList.contains('srv-in-extra')) {
        entry.extra = Math.max(0, parseFloat(t.value) || 0);
      }
      if (!st.selected[code]) {
        st.selected[code] = true;
        var chk = tr.querySelector('.srv-chk');
        if (chk) chk.checked = true;
        tr.classList.add('srv-row-on');
      }
      saveSrvState();
      refreshServiceKpisAndRow(code);
    });

    tbody.addEventListener('click', function (e) {
      var btn = e.target.closest('.srv-mat-preset');
      if (!btn) return;
      var tr = btn.closest('tr[data-uda]');
      if (!tr) return;
      var code = tr.getAttribute('data-uda');
      var u = udas.find(function (x) { return x.uda === code; });
      if (!u) return;
      var entry = getSrvEntry(u, latestSimRef);
      var pct = parseFloat(btn.getAttribute('data-pct'));
      var vIva = venta(u);
      entry.mat = Math.round(vIva * (pct / 100));
      entry.matSrc = 'est ' + pct + '%';
      var matInput = tr.querySelector('.srv-in-mat');
      if (matInput) matInput.value = String(entry.mat);
      if (!st.selected[code]) {
        st.selected[code] = true;
        var chk = tr.querySelector('.srv-chk');
        if (chk) chk.checked = true;
        tr.classList.add('srv-row-on');
      }
      saveSrvState();
      refreshServiceKpisAndRow(code);
    });
  }

  function renderServicesSimulator(scope, sim) {
    var tbody = el('tbody-proy-services');
    if (!tbody) return;
    latestSimRef = sim;
    wireServicesDelegation();

    var st = loadSrvState();
    var list = getFilteredServices(scope);
    var exp = expenseMap();

    // Auto-select costly tickets the very first time if nothing is selected yet
    if (Object.keys(st.selected).length === 0 && list.length > 0) {
      list.slice(0, 5).forEach(function (u) { st.selected[u.uda] = true; });
      saveSrvState();
    }

    var sum = computeServicesSummary(list, sim);
    renderServicesKpiBar(sum, sim);

    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="10" class="proy-empty">No hay servicios en este filtro de estado / tamaño / estatus.</td></tr>';
      return;
    }

    var daily = sim ? sim.dailyCrewCost : 1583.33;
    tbody.innerHTML = list.map(function (u) {
      var entry = getSrvEntry(u, sim);
      var vIva = venta(u);
      var provG = exp.get(u.uda) || (parseFloat(u.costo) || 0);
      var provUtil = Math.round(vIva - provG);
      var isChecked = !!st.selected[u.uda];
      var labor = Math.round((parseFloat(entry.days) || 0) * daily);
      var crewC = Math.round(labor + (parseFloat(entry.mat) || 0) + (parseFloat(entry.extra) || 0));
      var diff = Math.round(provG - crewC);
      var visitsCount = typeof parseRealVisitas === 'function' ? parseRealVisitas(u).length : (Array.isArray(u.visitas) ? u.visitas.length : 0);

      return '<tr data-uda="' + esc(u.uda) + '" class="' + (isChecked ? 'srv-row-on' : '') + '">' +
        '<td style="text-align:center"><input type="checkbox" class="srv-chk" aria-label="Incluir servicio" ' + (isChecked ? 'checked' : '') + '></td>' +
        '<td class="srv-name-cell">' +
          '<b>' + esc(u.sucursal) + '</b> <small style="color:var(--ink-3)">CR ' + esc(u.cr) + ' · ' + esc(stateOf(u)) + '</small>' +
          '<div class="srv-desc" title="' + esc(u.desc) + '">' + esc(u.desc) + '</div>' +
          (visitsCount > 0 ? '<span class="pill pill-aqua" style="margin-top:3px">' + visitsCount + ' visita(s) previas</span>' : '') +
        '</td>' +
        '<td><span class="pill pill-gray">' + esc(typeof displayStatus === 'function' ? displayStatus(u.estatus) : u.estatus) + '</span></td>' +
        '<td><b>' + mxn(Math.round(vIva)) + '</b></td>' +
        '<td>' +
          '<b style="color:var(--red)">' + mxn(Math.round(provG)) + '</b>' +
          '<small style="display:block;font-size:11px;color:' + (provUtil >= 0 ? 'var(--green)' : 'var(--red)') + '">Util: ' + (provUtil >= 0 ? '+' : '') + mxn(provUtil) + '</small>' +
        '</td>' +
        '<td>' +
          '<input type="number" class="srv-input srv-in-days" min="0.5" max="120" step="0.5" value="' + esc(entry.days) + '">' +
          '<small style="display:block;font-size:10.5px;color:var(--ink-3)">días (' + mxn(Math.round(daily)) + '/d)</small>' +
        '</td>' +
        '<td>' +
          '<input type="number" class="srv-input srv-in-mat" min="0" step="200" value="' + esc(Math.round(entry.mat || 0)) + '">' +
          '<div class="srv-presets" title="Estimar material rápido como % de la venta sin cotizar aún">' +
            '<button type="button" class="srv-mat-preset" data-pct="10">10%</button>' +
            '<button type="button" class="srv-mat-preset" data-pct="20">20%</button>' +
            '<button type="button" class="srv-mat-preset" data-pct="35">35%</button>' +
          '</div>' +
        '</td>' +
        '<td>' +
          '<input type="number" class="srv-input srv-in-extra" min="0" step="100" value="' + esc(Math.round(entry.extra || 0)) + '">' +
          '<small style="display:block;font-size:10.5px;color:var(--ink-3)">casetas / viáticos</small>' +
        '</td>' +
        '<td class="srv-crew-cell">' +
          '<b>' + mxn(crewC) + '</b>' +
          '<small style="display:block;color:var(--ink-3);font-size:11px">M.O. ' + mxn(labor) + ' + Mat. ' + mxn(Math.round(entry.mat || 0)) + '</small>' +
        '</td>' +
        '<td class="srv-diff-cell">' +
          '<span class="pill ' + (diff >= 0 ? 'pill-green' : 'pill-red') + '">' + (diff >= 0 ? '+' : '') + mxn(diff) + '</span>' +
        '</td>' +
      '</tr>';
    }).join('');
  }

  window.renderProyeccionesExtra = function (prod, sim) {
    try {
      wireSizeControls();
      var scope = typeof getProyScopeFilter === 'function' ? getProyScopeFilter() : null;
      var data = prod || computeMonthlyProduction(scope);
      var simData = sim || (typeof readCrewSimMetrics === 'function' ? readCrewSimMetrics(data) : null);
      renderCompareSection(data, simData);
      renderServicesSimulator(scope, simData);
      renderRegions(scope);
      renderSizeSplit(scope);
      renderChart(data);
      renderPipeline(scope);
      renderCobros(scope);
    } catch (err) {
      if (window.console) console.error('Proyecciones (secciones extra):', err);
    }
  };
})();
