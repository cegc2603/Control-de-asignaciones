/* ============================================================================
   CONTROL OPERATIVO PREMIUM — ENTERPRISE UI CONTROLLER
   - Navegación Híbrida: menú lateral contraíble (Ctrl+B) + breadcrumb dinámico
   - Modo Enfoque (Zen) para dar protagonismo total al Cronograma Gantt (tecla Z)
   - Divisor arrastrable para ajustar el ancho de la lista del Gantt
   - Paleta de Comandos Rápidos (Ctrl+K / Cmd+K) para saltar a cualquier UDA o módulo
   - Sincronización automática del perfil activo en el pie del menú lateral
   ============================================================================ */
(function () {
  'use strict';

  var SB_KEY = 'bbva_ent_sb_collapsed_v1';
  var ZEN_KEY = 'bbva_ent_gantt_zen_v1';
  var LEFT_W_KEY = 'bbva_ent_gantt_left_w_v1';

  var VIEW_TITLES = {
    gantt: 'Activas',
    calendario: 'Calendario',
    completadas: 'Completadas',
    canceladas: 'Canceladas',
    gastos: 'Control de Gastos',
    proyecciones: 'Proyecciones y Simulador',
    manto: 'Manto · Reportes Preventivos',
    guia: 'Guía del Puesto'
  };

  var cmdItems = [];
  var cmdActiveIdx = 0;

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return typeof escapeText === 'function'
      ? escapeText(String(s == null ? '' : s))
      : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
  }

  function triggerGanttReflow() {
    var ganttPane = el('view-gantt');
    if (!ganttPane || ganttPane.classList.contains('hidden')) return;
    if (typeof renderAll === 'function') {
      requestAnimationFrame(function () { renderAll(); });
    }
  }

  /* ---------- 1. Menú Lateral Contraíble (Ctrl+B) ---------- */
  function applySidebarCollapsed(collapsed, skipAnimReflow) {
    document.body.classList.toggle('sb-collapsed', !!collapsed);
    try { localStorage.setItem(SB_KEY, collapsed ? '1' : '0'); } catch (e) {}
    if (!skipAnimReflow) {
      setTimeout(triggerGanttReflow, 240);
    }
  }

  window.toggleEnterpriseSidebar = function () {
    var next = !document.body.classList.contains('sb-collapsed');
    applySidebarCollapsed(next, false);
  };

  /* ---------- 2. Modo Enfoque (Zen) del Cronograma Gantt ---------- */
  function applyGanttZen(on) {
    document.body.classList.toggle('gantt-zen', !!on);
    var btn = el('btn-ent-zen');
    if (btn) {
      btn.classList.toggle('on', !!on);
      btn.setAttribute('aria-pressed', String(!!on));
    }
    try { localStorage.setItem(ZEN_KEY, on ? '1' : '0'); } catch (e) {}
    triggerGanttReflow();
  }

  window.toggleGanttFocusMode = function () {
    var ganttPane = el('view-gantt');
    if (ganttPane && ganttPane.classList.contains('hidden') && typeof window.switchMainView === 'function') {
      window.switchMainView('gantt');
    }
    applyGanttZen(!document.body.classList.contains('gantt-zen'));
  };

  /* ---------- 3. Breadcrumb Contextual y Visibilidad del Botón Enfoque ---------- */
  function syncActiveViewHeader(viewName) {
    var v = viewName;
    if (!v) {
      var activeBtn = document.querySelector('.main-nav .nav-tab.active');
      if (activeBtn && activeBtn.id) v = activeBtn.id.replace(/^nav-/, '');
    }
    var titleEl = el('ent-view-title');
    if (titleEl && VIEW_TITLES[v]) titleEl.textContent = VIEW_TITLES[v];

    var zenBtn = el('btn-ent-zen');
    if (zenBtn) zenBtn.classList.toggle('hidden', v && v !== 'gantt');
  }

  function wrapEnterpriseSwitchView() {
    if (typeof window.switchMainView !== 'function' || window.switchMainView._entWrapped) return;
    var orig = window.switchMainView;
    var wrapped = function (view) {
      var res = orig.apply(this, arguments);
      syncActiveViewHeader(view);
      return res;
    };
    wrapped._entWrapped = true;
    window.switchMainView = wrapped;
  }

  /* ---------- 4. Sincronización del Usuario Activo en el Sidebar ---------- */
  function syncSidebarUserBadge() {
    var nameEl = el('ent-user-name');
    var roleEl = el('ent-user-role');
    var avEl = el('ent-user-avatar');
    var permBadge = el('permission-badge');
    if (!nameEl || !avEl) return;

    var uname = '';
    if (typeof getCurrentUser === 'function') {
      try { uname = getCurrentUser() || ''; } catch (e) {}
    }
    if (!uname && typeof currentAccount !== 'undefined' && currentAccount && currentAccount.username) {
      uname = currentAccount.username;
    }
    if (uname) {
      nameEl.textContent = uname;
      avEl.textContent = uname.slice(0, 2).toUpperCase();
    }
    if (roleEl && permBadge && permBadge.textContent.trim()) {
      roleEl.textContent = permBadge.textContent.trim();
    }
  }

  /* ---------- 5. Divisor Redimensionable de la Columna Izquierda del Gantt ---------- */
  function installGanttSplitter() {
    var leftCol = document.querySelector('#view-gantt .left');
    if (!leftCol || leftCol.querySelector('.ent-gantt-resizer')) return;

    try {
      var savedW = parseInt(localStorage.getItem(LEFT_W_KEY) || '', 10);
      if (savedW >= 340 && savedW <= 760) {
        document.documentElement.style.setProperty('--left', savedW + 'px');
      }
    } catch (e) {}

    var handle = document.createElement('div');
    handle.className = 'ent-gantt-resizer';
    handle.title = 'Arrastra para ajustar el ancho de la lista (doble clic para restablecer)';
    leftCol.appendChild(handle);

    var dragging = false;
    handle.addEventListener('pointerdown', function (e) {
      if (window.innerWidth <= 820) return;
      e.preventDefault();
      dragging = true;
      handle.classList.add('is-dragging');
      handle.setPointerCapture(e.pointerId);
    });

    handle.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      var rect = leftCol.getBoundingClientRect();
      var nextW = Math.round(Math.max(340, Math.min(760, e.clientX - rect.left)));
      document.documentElement.style.setProperty('--left', nextW + 'px');
    });

    function finishDrag() {
      if (!dragging) return;
      dragging = false;
      handle.classList.remove('is-dragging');
      var curW = Math.round(leftCol.getBoundingClientRect().width);
      try { localStorage.setItem(LEFT_W_KEY, String(curW)); } catch (e) {}
      triggerGanttReflow();
    }
    handle.addEventListener('pointerup', finishDrag);
    handle.addEventListener('pointercancel', finishDrag);

    handle.addEventListener('dblclick', function () {
      document.documentElement.style.setProperty('--left', '520px');
      try { localStorage.removeItem(LEFT_W_KEY); } catch (e) {}
      triggerGanttReflow();
    });
  }

  /* ---------- 6. Paleta de Comandos Rápidos (Ctrl+K / Cmd+K) ---------- */
  function buildCommandItems(query) {
    var q = String(query || '').toLowerCase().trim();
    var results = [];

    var navEntries = [
      { id: 'calendario', icon: 'fa-calendar-days', title: 'Ir a Calendario', sub: 'Visitas con horario, inicios y vencimientos' },
      { id: 'gantt', icon: 'fa-bars-staggered', title: 'Ir a Activas', sub: 'Asignaciones activas en cronograma Gantt' },
      { id: 'completadas', icon: 'fa-check-circle', title: 'Ir a Completadas', sub: 'Obras por cobrar, pagadas y línea Gantt' },
      { id: 'canceladas', icon: 'fa-ban', title: 'Ir a Canceladas', sub: 'Asignaciones canceladas o desestimadas' },
      { id: 'gastos', icon: 'fa-receipt', title: 'Ir a Control de Gastos', sub: 'Movimientos y resumen financiero por UDA' },
      { id: 'proyecciones', icon: 'fa-chart-line', title: 'Ir a Proyecciones', sub: 'Simulador de cuadrilla propia vs. proveedor' },
      { id: 'manto', icon: 'fa-wrench', title: 'Ir a Manto · Reportes Preventivos', sub: 'Generador independiente Antes / Después' },
      { id: 'guia', icon: 'fa-book-open', title: 'Ir a Guía del Puesto', sub: 'Flujo BBVA, macro de Fichero/Carátula, extras y cierre' }
    ];

    navEntries.forEach(function (n) {
      if (typeof currentAccount !== 'undefined' && currentAccount && currentAccount.isProvider && n.id !== 'calendario' && n.id !== 'gantt') return;
      var navBtn = el('nav-' + n.id);
      if (navBtn && navBtn.classList.contains('hidden')) return;
      if (!q || n.title.toLowerCase().indexOf(q) !== -1 || n.sub.toLowerCase().indexOf(q) !== -1) {
        results.push({
          group: 'Módulos y acciones',
          icon: n.icon,
          title: n.title,
          sub: n.sub,
          meta: 'Módulo',
          run: function () { if (typeof window.switchMainView === 'function') window.switchMainView(n.id); }
        });
      }
    });

    var newUdaBtn = document.querySelector('[onclick="openNewUdaModal()"]');
    if (newUdaBtn && !newUdaBtn.classList.contains('hidden') && (!q || 'nueva uda crear asignacion'.indexOf(q) !== -1)) {
      results.push({
        group: 'Módulos y acciones',
        icon: 'fa-plus',
        title: 'Crear Nueva UDA',
        sub: 'Registrar una nueva asignación en el cronograma',
        meta: 'Acción',
        run: function () { if (typeof openNewUdaModal === 'function') openNewUdaModal(); }
      });
    }

    if (!q || 'modo enfoque zen ampliar gantt'.indexOf(q) !== -1) {
      results.push({
        group: 'Módulos y acciones',
        icon: 'fa-expand-wide',
        title: 'Alternar Modo Enfoque en Gantt',
        sub: 'Ocultar o mostrar barras secundarias para maximizar el cronograma',
        meta: 'Atajo Z',
        run: function () { window.toggleGanttFocusMode(); }
      });
    }

    if (typeof udas !== 'undefined' && Array.isArray(udas)) {
      var matchedUdas = [];
      for (var i = 0; i < udas.length; i++) {
        var u = udas[i];
        if (typeof Access !== 'undefined' && Access && typeof currentAccount !== 'undefined' && currentAccount) {
          if (!Access.canViewUda(currentAccount, u)) continue;
        }
        var regionTxt = (typeof DocTools !== 'undefined' && DocTools && DocTools.stateName) ? DocTools.stateName(u.region || '') : (u.region || '');
        var hay = [u.uda, u.sucursal, u.cr, u.os, regionTxt, u.estatus, u.desc, u.encargado].join(' ').toLowerCase();
        if (!q || hay.indexOf(q) !== -1) {
          matchedUdas.push({ u: u, idx: i, regionTxt: regionTxt });
          if (matchedUdas.length >= (q ? 24 : 8)) break;
        }
      }
      matchedUdas.forEach(function (item) {
        results.push({
          group: 'Asignaciones (UDAs)',
          icon: 'fa-bars-staggered',
          title: (item.u.sucursal || item.u.uda) + ' · CR ' + (item.u.cr || 'S/N'),
          sub: item.u.uda + (item.regionTxt ? (' · ' + item.regionTxt) : '') + ' — ' + (item.u.desc || ''),
          meta: (typeof displayStatus === 'function' ? displayStatus(item.u.estatus) : item.u.estatus) || 'UDA',
          run: function () { if (typeof openDrawer === 'function') openDrawer(item.idx); }
        });
      });
    }

    return results;
  }

  function renderCommandResults() {
    var host = el('ent-cmd-results');
    if (!host) return;
    if (!cmdItems.length) {
      host.innerHTML = '<div class="ent-cmd-empty">Sin resultados para tu búsqueda.</div>';
      return;
    }
    if (cmdActiveIdx >= cmdItems.length) cmdActiveIdx = 0;
    if (cmdActiveIdx < 0) cmdActiveIdx = cmdItems.length - 1;

    var html = '';
    var lastGroup = '';
    cmdItems.forEach(function (it, idx) {
      if (it.group !== lastGroup) {
        lastGroup = it.group;
        html += '<div class="ent-cmd-group">' + esc(lastGroup) + '</div>';
      }
      html +=
        '<button type="button" class="ent-cmd-item' + (idx === cmdActiveIdx ? ' is-active' : '') + '" data-cmd-idx="' + idx + '">' +
          '<div class="ent-cmd-main">' +
            '<i class="fa-solid ' + esc(it.icon) + '"></i>' +
            '<div class="ent-cmd-txt">' +
              '<strong>' + esc(it.title) + '</strong>' +
              '<small>' + esc(it.sub) + '</small>' +
            '</div>' +
          '</div>' +
          '<span class="ent-cmd-meta">' + esc(it.meta) + '</span>' +
        '</button>';
    });
    host.innerHTML = html;

    var activeNode = host.querySelector('.ent-cmd-item.is-active');
    if (activeNode) activeNode.scrollIntoView({ block: 'nearest' });
  }

  window.openCommandPalette = function () {
    var modal = el('cmdModal');
    var inp = el('ent-cmd-input');
    if (!modal || !inp) return;
    modal.classList.add('open');
    inp.value = '';
    cmdActiveIdx = 0;
    cmdItems = buildCommandItems('');
    renderCommandResults();
    setTimeout(function () { inp.focus(); }, 20);
  };

  window.closeCommandPalette = function () {
    var modal = el('cmdModal');
    if (modal) modal.classList.remove('open');
  };

  function runSelectedCommand(idx) {
    var item = cmdItems[idx];
    if (!item) return;
    window.closeCommandPalette();
    item.run();
  }

  function wireCommandPalette() {
    var modal = el('cmdModal');
    var inp = el('ent-cmd-input');
    var host = el('ent-cmd-results');
    if (!modal || !inp || !host || modal.dataset.wired === '1') return;
    modal.dataset.wired = '1';

    inp.addEventListener('input', function () {
      cmdActiveIdx = 0;
      cmdItems = buildCommandItems(inp.value);
      renderCommandResults();
    });

    inp.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        cmdActiveIdx = (cmdActiveIdx + 1) % Math.max(1, cmdItems.length);
        renderCommandResults();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        cmdActiveIdx = (cmdActiveIdx - 1 + Math.max(1, cmdItems.length)) % Math.max(1, cmdItems.length);
        renderCommandResults();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        runSelectedCommand(cmdActiveIdx);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        window.closeCommandPalette();
      }
    });

    host.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-cmd-idx]');
      if (!btn) return;
      runSelectedCommand(parseInt(btn.getAttribute('data-cmd-idx'), 10));
    });
  }

  /* ---------- 7. Atajos Globales de Teclado ---------- */
  document.addEventListener('keydown', function (e) {
    var appEl = el('app');
    if (!appEl || appEl.classList.contains('hidden')) return;

    // Ctrl+K / Cmd+K -> Paleta de Comandos
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      var modal = el('cmdModal');
      if (modal && modal.classList.contains('open')) window.closeCommandPalette();
      else window.openCommandPalette();
      return;
    }

    // Ctrl+B / Cmd+B -> Contraer / Expandir Menú Lateral
    if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'B')) {
      var tag = (e.target && e.target.tagName || '').toLowerCase();
      if (tag !== 'input' && tag !== 'textarea') {
        e.preventDefault();
        window.toggleEnterpriseSidebar();
        return;
      }
    }

    // Tecla Z (fuera de campos de texto y sin modales) -> Modo Enfoque en Gantt
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'z' || e.key === 'Z')) {
      var t = e.target;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      if (document.querySelector('.modal.open') || document.querySelector('#drawer.open')) return;
      var ganttPane = el('view-gantt');
      if (ganttPane && !ganttPane.classList.contains('hidden')) {
        e.preventDefault();
        window.toggleGanttFocusMode();
      }
    }
  });

  function initEnterpriseShell() {
    try {
      if (localStorage.getItem(SB_KEY) === '1') applySidebarCollapsed(true, true);
      if (localStorage.getItem(ZEN_KEY) === '1') applyGanttZen(true);
    } catch (e) {}

    wrapEnterpriseSwitchView();
    installGanttSplitter();
    wireCommandPalette();
    syncActiveViewHeader();
    syncSidebarUserBadge();

    var permBadge = el('permission-badge');
    if (permBadge && 'MutationObserver' in window) {
      new MutationObserver(syncSidebarUserBadge).observe(permBadge, { childList: true, characterData: true, subtree: true });
    }
    var appEl = el('app');
    if (appEl && 'MutationObserver' in window) {
      new MutationObserver(function () {
        wrapEnterpriseSwitchView();
        syncActiveViewHeader();
        syncSidebarUserBadge();
      }).observe(appEl, { attributes: true, attributeFilter: ['class'] });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initEnterpriseShell);
  } else {
    initEnterpriseShell();
  }
  window.addEventListener('load', function () {
    wrapEnterpriseSwitchView();
    syncActiveViewHeader();
    syncSidebarUserBadge();
  });
})();
