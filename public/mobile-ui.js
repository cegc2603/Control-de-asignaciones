/* ============================================================================
   MODO MÓVIL Y APP INSTALADA (PWA) — v66
   - Detección automática de celular / PWA standalone
   - Inicio inteligente en Calendario y memoria de pestaña activa
   - Gestos swipe en Calendario y en el Visor de Vistas Previas (Anterior/Siguiente)
   - Botón "Atrás" nativo en Android / PWA: cierra modales y Drawer antes de salir
   - Auto-refresco al volver a abrir la App desde segundo plano
   ============================================================================ */
(function () {
  'use strict';

  var VIEW_KEY = 'bbva_last_main_view_v1';
  var GANTT_MOB_MODE_KEY = 'bbva_mob_gantt_mode_v1';
  var autoLandingDone = false;
  var ganttMobMode = 'list'; // 'list' | 'chart'
  var ganttFiltersOpen = false;
  var overlayHistoryPushed = false;
  var handlingPopState = false;

  function isStandalonePWA() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
  }

  function detectPhoneDevice() {
    var ua = navigator.userAgent || '';
    var uaPhone = /Android.*Mobile|iPhone|iPod|Windows Phone|BlackBerry|Opera Mini|IEMobile/i.test(ua);
    var smallViewport = window.matchMedia('(max-width: 820px)').matches;
    var coarsePointer = window.matchMedia('(pointer: coarse)').matches;
    return smallViewport && (coarsePointer || uaPhone || window.innerWidth <= 768);
  }

  function syncDeviceAttribute() {
    var isPhone = detectPhoneDevice();
    var isPwa = isStandalonePWA();
    document.documentElement.dataset.device = isPhone ? 'mobile' : 'desktop';
    document.documentElement.dataset.pwa = isPwa ? 'standalone' : 'browser';
    document.body.classList.toggle('is-mobile-device', isPhone);
    document.body.classList.toggle('is-pwa-standalone', isPwa);
    applyMobileGanttState();
    return isPhone;
  }

  function applyMobileGanttState() {
    var viewGantt = document.getElementById('view-gantt');
    if (!viewGantt) return;
    var isMobile = document.body.classList.contains('is-mobile-device') || window.innerWidth <= 820;
    viewGantt.dataset.mobMode = isMobile ? ganttMobMode : 'desktop';
    viewGantt.classList.toggle('mob-filters-open', ganttFiltersOpen);

    var btnList = document.getElementById('mob-gantt-list');
    var btnChart = document.getElementById('mob-gantt-chart');
    if (btnList) btnList.classList.toggle('on', ganttMobMode === 'list');
    if (btnChart) btnChart.classList.toggle('on', ganttMobMode === 'chart');

    var btnFilt = document.getElementById('mob-filter-toggle');
    if (btnFilt) {
      btnFilt.classList.toggle('on', ganttFiltersOpen);
      btnFilt.setAttribute('aria-expanded', String(ganttFiltersOpen));
    }
  }

  window.setMobileGanttMode = function (mode) {
    ganttMobMode = mode === 'chart' ? 'chart' : 'list';
    try { sessionStorage.setItem(GANTT_MOB_MODE_KEY, ganttMobMode); } catch (e) {}
    applyMobileGanttState();
    if (ganttMobMode === 'chart') {
      if (typeof zoomMode !== 'undefined' && zoomMode === 'fit' && typeof setZoom === 'function') {
        setZoom('win');
      } else if (typeof renderAll === 'function') {
        requestAnimationFrame(function () {
          renderAll();
          if (typeof scrollToToday === 'function') scrollToToday();
        });
      }
    }
  };

  window.toggleMobileGanttFilters = function () {
    ganttFiltersOpen = !ganttFiltersOpen;
    applyMobileGanttState();
  };

  function wrapSwitchMainView() {
    if (typeof window.switchMainView !== 'function' || window.switchMainView._mobWrapped) return;
    var orig = window.switchMainView;
    var wrapped = function (view) {
      try { sessionStorage.setItem(VIEW_KEY, view); } catch (e) {}
      var res = orig.apply(this, arguments);
      if (document.body.classList.contains('is-mobile-device')) {
        var pane = document.getElementById('view-' + view);
        var scroller = pane && pane.querySelector('.page-wrap');
        if (scroller) scroller.scrollTop = 0;
      }
      return res;
    };
    wrapped._mobWrapped = true;
    window.switchMainView = wrapped;
  }

  function checkAutoLanding() {
    if (autoLandingDone) return;
    var appEl = document.getElementById('app');
    var loginEl = document.getElementById('login');
    if (!appEl || appEl.classList.contains('hidden')) return;
    if (loginEl && !loginEl.classList.contains('hidden')) return;
    autoLandingDone = true;

    wrapSwitchMainView();
    var isPhone = syncDeviceAttribute();
    if (!isPhone) return;

    var remembered = null;
    try { remembered = sessionStorage.getItem(VIEW_KEY); } catch (e) {}
    var reqView = '';
    try { reqView = new URLSearchParams(window.location.search).get('view') || ''; } catch (e) {}
    var targetView = reqView || remembered || 'calendario';

    var navBtn = document.getElementById('nav-' + targetView);
    if (navBtn && !navBtn.classList.contains('hidden') && typeof window.switchMainView === 'function') {
      window.switchMainView(targetView);
    }
  }

  /* ---------- Gestos táctiles en Calendario y Visor de Archivos ---------- */
  function wireCalendarMobileTouch() {
    var calView = document.getElementById('view-calendario');
    if (calView && calView.dataset.mobWired !== '1') {
      calView.dataset.mobWired = '1';
      var gridWrap = document.getElementById('cal-grid-wrap');
      if (gridWrap) {
        var sx = 0, sy = 0, tracking = false;
        gridWrap.addEventListener('touchstart', function (e) {
          if (e.touches.length !== 1) return;
          sx = e.touches[0].clientX;
          sy = e.touches[0].clientY;
          tracking = true;
        }, { passive: true });

        gridWrap.addEventListener('touchend', function (e) {
          if (!tracking || !e.changedTouches.length) return;
          tracking = false;
          var dx = e.changedTouches[0].clientX - sx;
          var dy = e.changedTouches[0].clientY - sy;
          if (Math.abs(dx) > 62 && Math.abs(dx) > Math.abs(dy) * 1.8) {
            if (typeof window.calShiftMonth === 'function') {
              window.calShiftMonth(dx < 0 ? 1 : -1);
            }
          }
        }, { passive: true });
      }

      calView.addEventListener('click', function (e) {
        if (!document.body.classList.contains('is-mobile-device')) return;
        var dayCell = e.target.closest('[data-cal-date]');
        if (!dayCell) return;
        var sideCard = calView.querySelector('.cal-side-card');
        if (sideCard) {
          sideCard.classList.remove('mob-flash');
          void sideCard.offsetWidth;
          sideCard.classList.add('mob-flash');
        }
      });
    }

    // Swipe horizontal en el modal de Vista Previa para cambiar de comprobante/documento
    var prevBody = document.getElementById('gasto-preview-body');
    if (prevBody && prevBody.dataset.mobWired !== '1') {
      prevBody.dataset.mobWired = '1';
      var px = 0, py = 0, pTrack = false;
      prevBody.addEventListener('touchstart', function (e) {
        if (e.touches.length !== 1) return;
        px = e.touches[0].clientX;
        py = e.touches[0].clientY;
        pTrack = true;
      }, { passive: true });
      prevBody.addEventListener('touchend', function (e) {
        if (!pTrack || !e.changedTouches.length) return;
        pTrack = false;
        var dx = e.changedTouches[0].clientX - px;
        var dy = e.changedTouches[0].clientY - py;
        if (Math.abs(dx) > 68 && Math.abs(dx) > Math.abs(dy) * 1.8) {
          if (typeof window.stepGastoPreview === 'function') {
            window.stepGastoPreview(dx < 0 ? 1 : -1);
          }
        }
      }, { passive: true });
    }
  }

  /* ---------- Botón "Atrás" nativo en App / Celular ---------- */
  function hasOpenOverlay() {
    var drawer = document.getElementById('drawer');
    var modal = document.querySelector('.modal.open');
    return Boolean((drawer && drawer.classList.contains('open')) || modal);
  }

  function syncOverlayHistory() {
    if (handlingPopState) return;
    if (!document.body.classList.contains('is-mobile-device') && !isStandalonePWA()) return;
    var open = hasOpenOverlay();
    if (open && !overlayHistoryPushed) {
      try {
        history.pushState({ bbvaOverlay: true }, '');
        overlayHistoryPushed = true;
      } catch (_) {}
    } else if (!open && overlayHistoryPushed) {
      overlayHistoryPushed = false;
    }
  }

  window.addEventListener('popstate', function () {
    if (!overlayHistoryPushed) return;
    handlingPopState = true;
    overlayHistoryPushed = false;
    try {
      var prevModal = document.getElementById('gastoPreviewModal');
      if (prevModal && prevModal.classList.contains('open') && typeof window.closeGastoPreviewModal === 'function') {
        window.closeGastoPreviewModal();
        return;
      }
      var cmdModal = document.getElementById('cmdModal');
      if (cmdModal && cmdModal.classList.contains('open') && typeof window.closeCommandPalette === 'function') {
        window.closeCommandPalette();
        return;
      }
      var anyModal = document.querySelector('.modal.open');
      if (anyModal) {
        var closeBtn = anyModal.querySelector('.modal-head .x');
        if (closeBtn) closeBtn.click();
        else anyModal.classList.remove('open');
        return;
      }
      var drawer = document.getElementById('drawer');
      if (drawer && drawer.classList.contains('open')) {
        if (drawer.classList.contains('has-photo-viewer') && typeof window.closeFiaPhotoViewer === 'function') {
          window.closeFiaPhotoViewer();
        } else if (typeof window.closeDrawer === 'function') {
          window.closeDrawer();
        }
      }
    } finally {
      setTimeout(function () {
        handlingPopState = false;
        syncOverlayHistory();
      }, 60);
    }
  });

  // Tocar descripción en Drawer móvil para expandir/contraer
  document.addEventListener('click', function (e) {
    var desc = e.target.closest('#drawer-desc');
    if (desc) desc.classList.toggle('is-expanded');
  });

  // Al volver a la App instalada después de estar en segundo plano, sincronizar estado
  window.addEventListener('pageshow', function (e) {
    if (e.persisted && typeof pollState === 'function') {
      try { pollState(); } catch (_) {}
    }
  });

  function initMobileExperience() {
    try {
      var savedMode = sessionStorage.getItem(GANTT_MOB_MODE_KEY);
      if (savedMode === 'chart' || savedMode === 'list') ganttMobMode = savedMode;
    } catch (e) {}

    syncDeviceAttribute();
    wrapSwitchMainView();
    wireCalendarMobileTouch();
    checkAutoLanding();

    if ('MutationObserver' in window) {
      var appEl = document.getElementById('app');
      if (appEl) {
        new MutationObserver(function () {
          wrapSwitchMainView();
          checkAutoLanding();
        }).observe(appEl, { attributes: true, attributeFilter: ['class'] });
      }
      var drawerEl = document.getElementById('drawer');
      if (drawerEl) {
        new MutationObserver(syncOverlayHistory).observe(drawerEl, { attributes: true, attributeFilter: ['class'] });
      }
      document.querySelectorAll('.modal').forEach(function (m) {
        new MutationObserver(syncOverlayHistory).observe(m, { attributes: true, attributeFilter: ['class'] });
      });
    }
  }

  window.addEventListener('resize', syncDeviceAttribute);
  window.addEventListener('orientationchange', function () {
    setTimeout(syncDeviceAttribute, 120);
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initMobileExperience);
  } else {
    initMobileExperience();
  }
  window.addEventListener('load', function () {
    wrapSwitchMainView();
    wireCalendarMobileTouch();
    checkAutoLanding();
  });
})();
