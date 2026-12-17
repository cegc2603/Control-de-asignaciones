/* ============================================================================
   MODO MÓVIL INTELIGENTE — Detección automática de celular, inicio en Calendario,
   gestos swipe de mes, modo Tarjetas en Gantt y experiencia tipo App nativa.
   ============================================================================ */
(function () {
  'use strict';

  var VIEW_KEY = 'bbva_last_main_view_v1';
  var GANTT_MOB_MODE_KEY = 'bbva_mob_gantt_mode_v1';
  var autoLandingDone = false;
  var ganttMobMode = 'list'; // 'list' | 'chart'
  var ganttFiltersOpen = false;

  function detectPhoneDevice() {
    var ua = navigator.userAgent || '';
    var uaPhone = /Android.*Mobile|iPhone|iPod|Windows Phone|BlackBerry|Opera Mini|IEMobile/i.test(ua);
    var smallViewport = window.matchMedia('(max-width: 820px)').matches;
    var coarsePointer = window.matchMedia('(pointer: coarse)').matches;
    return smallViewport && (coarsePointer || uaPhone || window.innerWidth <= 768);
  }

  function syncDeviceAttribute() {
    var isPhone = detectPhoneDevice();
    document.documentElement.dataset.device = isPhone ? 'mobile' : 'desktop';
    document.body.classList.toggle('is-mobile-device', isPhone);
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

  // Recordar qué pestaña eligió el usuario en esta sesión
  function wrapSwitchMainView() {
    if (typeof window.switchMainView !== 'function' || window.switchMainView._mobWrapped) return;
    var orig = window.switchMainView;
    var wrapped = function (view) {
      try { sessionStorage.setItem(VIEW_KEY, view); } catch (e) {}
      var res = orig.apply(this, arguments);
      // Al cambiar de pestaña en móvil, subir el scroll del contenedor al inicio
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

  // En celular, aterrizar automáticamente en Calendario al entrar a la app (ideal para revisión ejecutiva)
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
    var targetView = remembered || 'calendario';

    var navBtn = document.getElementById('nav-' + targetView);
    if (navBtn && !navBtn.classList.contains('hidden') && typeof window.switchMainView === 'function') {
      window.switchMainView(targetView);
    }
  }

  // Gestos táctiles y respuesta visual en Calendario
  function wireCalendarMobileTouch() {
    var calView = document.getElementById('view-calendario');
    if (!calView || calView.dataset.mobWired === '1') return;
    calView.dataset.mobWired = '1';

    // Gesto swipe horizontal en la cuadrícula del mes (izquierda = mes siguiente, derecha = mes anterior)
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

    // Al tocar un día en celular, resaltar feedback en la agenda inferior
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

  // Permitir tocar la descripción del Drawer en móvil para expandirla o contraerla
  document.addEventListener('click', function (e) {
    var desc = e.target.closest('#drawer-desc');
    if (desc) desc.classList.toggle('is-expanded');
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

    var appEl = document.getElementById('app');
    if (appEl && 'MutationObserver' in window) {
      new MutationObserver(function () {
        wrapSwitchMainView();
        checkAutoLanding();
      }).observe(appEl, { attributes: true, attributeFilter: ['class'] });
    }
  }

  window.addEventListener('resize', function () {
    syncDeviceAttribute();
  });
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
    checkAutoLanding();
  });
})();
