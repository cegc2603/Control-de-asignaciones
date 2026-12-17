/* ============================================================================
   CALENDARIO EJECUTIVO — Vista mensual + Agenda + Alertas de compromisos
   Muestra visitas, certificaciones, inicios/fines de obra, límites compromiso y
   cierres administrativos a partir de las asignaciones existentes.
   Solo lectura visual: al hacer clic en cualquier evento abre el detalle de la UDA.
   ============================================================================ */
(function () {
  'use strict';

  var EVENT_TYPES = [
    { key: 'VISITA', label: 'Visitas programadas',       desc: 'Levantamientos y visitas en sitio', cls: 'ev-visit', dot: '#4F46E5' },
    { key: 'OBRA',   label: 'Obra (inicio / cierre)',    desc: 'Arranque, ejecución y término',     cls: 'ev-exec',  dot: '#1D4ED8' },
    { key: 'CERT',   label: 'Certificación y llegada',   desc: 'Llegada UDA, envío o reagenda',    cls: 'ev-cert',  dot: '#D97706' },
    { key: 'LIMITE', label: 'Límites y vencimientos',    desc: 'Plazos o alertas vencidas',         cls: 'ev-late',  dot: '#DC2626' },
    { key: 'COBRO',  label: 'Facturas y pagos',          desc: 'Facturación y cobros',              cls: 'ev-pay',   dot: '#15803D' }
  ];

  var MONTHS_ES = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
  ];

  var calState = {
    year: TODAY.getFullYear(),
    month: TODAY.getMonth(), // 0..11
    selectedISO: formatDateISO(TODAY),
    mode: 'grid', // 'grid' | 'agenda'
    enabledTypes: { OBRA: true, LIMITE: true, VISITA: true, CERT: true, COBRO: true },
    overdueOpen: false,
    wired: false
  };

  function el(id) { return document.getElementById(id); }
  function pad(n) { return String(n).padStart(2, '0'); }
  function isoOf(y, m, d) { return y + '-' + pad(m + 1) + '-' + pad(d); }
  function formatTimeLabel(hhmm) {
    if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return '';
    var parts = hhmm.split(':');
    var h = parseInt(parts[0], 10);
    var m = parts[1];
    var ampm = h >= 12 ? 'p. m.' : 'a. m.';
    var h12 = h % 12;
    if (h12 === 0) h12 = 12;
    return h12 + ':' + m + ' ' + ampm;
  }
  function splitTimeParts(hhmm) {
    if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return null;
    var parts = hhmm.split(':');
    var h = parseInt(parts[0], 10);
    var m = parts[1];
    var ampm = h >= 12 ? 'p. m.' : 'a. m.';
    var h12 = h % 12;
    if (h12 === 0) h12 = 12;
    return { hm: h12 + ':' + m, ampm: ampm };
  }

  var STATE_TIMEZONE_MAP = {
    'Baja California': 'America/Tijuana',
    'Baja California Sur': 'America/Mazatlan',
    'Nayarit': 'America/Mazatlan',
    'Sinaloa': 'America/Mazatlan',
    'Sonora': 'America/Hermosillo',
    'Quintana Roo': 'America/Cancun',
    'Nuevo León': 'America/Monterrey'
  };

  function siteTimeZoneForRegion(regionName) {
    return STATE_TIMEZONE_MAP[regionName] || 'America/Mexico_City';
  }

  function tzOffsetMinutes(tz, refDate) {
    try {
      var fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        hourCycle: 'h23'
      });
      var parts = fmt.formatToParts(refDate);
      var map = {};
      for (var i = 0; i < parts.length; i++) map[parts[i].type] = parts[i].value;
      var asUtc = Date.UTC(
        parseInt(map.year, 10),
        parseInt(map.month, 10) - 1,
        parseInt(map.day, 10),
        parseInt(map.hour, 10) % 24,
        parseInt(map.minute, 10),
        parseInt(map.second, 10)
      );
      return Math.round((asUtc - refDate.getTime()) / 60000);
    } catch (e) {
      return -refDate.getTimezoneOffset();
    }
  }

  function convertSiteTimeToLocal(dateStr, hhmm, regionName) {
    if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm) || !dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      return { localTime: '', siteTime: '', diffMinutes: 0, shiftedDate: dateStr };
    }
    var siteTz = siteTimeZoneForRegion(regionName);
    var dp = dateStr.split('-');
    var tp = hhmm.split(':');
    var y = parseInt(dp[0], 10), mo = parseInt(dp[1], 10) - 1, d = parseInt(dp[2], 10);
    var h = parseInt(tp[0], 10), mi = parseInt(tp[1], 10);

    var wallUtc = new Date(Date.UTC(y, mo, d, h, mi, 0));
    var siteOff = tzOffsetMinutes(siteTz, wallUtc);
    var instant = new Date(wallUtc.getTime() - siteOff * 60000);
    var siteOff2 = tzOffsetMinutes(siteTz, instant);
    if (siteOff2 !== siteOff) {
      instant = new Date(wallUtc.getTime() - siteOff2 * 60000);
      siteOff = siteOff2;
    }

    var localTz = '';
    try { localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    var localOff = localTz ? tzOffsetMinutes(localTz, instant) : -instant.getTimezoneOffset();
    var diff = localOff - siteOff;

    var localWall = new Date(instant.getTime() + localOff * 60000);
    var localHHMM = pad(localWall.getUTCHours()) + ':' + pad(localWall.getUTCMinutes());
    var shiftedISO = localWall.getUTCFullYear() + '-' + pad(localWall.getUTCMonth() + 1) + '-' + pad(localWall.getUTCDate());
    return {
      localTime: localHHMM,
      siteTime: hhmm,
      diffMinutes: diff,
      shiftedDate: shiftedISO
    };
  }

  function mapsUrlOf(dir) {
    var clean = String(dir || '').trim();
    if (!clean) return '';
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(clean);
  }

  function renderCardQuickActions(udaCode, direccion) {
    var mUrl = mapsUrlOf(direccion);
    var isProv = !!(typeof currentAccount !== 'undefined' && currentAccount && currentAccount.isProvider);
    var mapsBtn = mUrl
      ? ('<a href="' + esc(mUrl) + '" target="_blank" rel="noopener noreferrer" class="cal-maps-btn" title="Abrir dirección en Google Maps: ' + esc(direccion) + '">' +
           '<i class="fa-solid fa-location-dot"></i><span>Maps</span>' +
         '</a>')
      : '';
    var fotoBtn = isProv
      ? ('<button type="button" class="cal-foto-btn" data-cal-foto-uda="' + esc(udaCode) + '" title="Generar reporte / Subir fotos">' +
           '<i class="fa-solid fa-camera"></i><span>Fotos</span>' +
         '</button>')
      : '';
    if (!mapsBtn && !fotoBtn && !direccion) return '';
    return '<div class="cal-card-foot">' +
      (direccion ? '<span class="cal-card-addr" title="' + esc(direccion) + '">' + esc(direccion) + '</span>' : '<span></span>') +
      '<div class="cal-card-btns">' + mapsBtn + fotoBtn + '</div>' +
    '</div>';
  }

  function renderTimelineCard(ev, showEncargado) {
    var tp = splitTimeParts(ev.time);
    var timeHtml = tp
      ? ('<div class="cal-tl-time has-time"><strong>' + esc(tp.hm) + '</strong><span>' + esc(tp.ampm) + '</span></div>')
      : '<div class="cal-tl-time all-day"><span>Todo el</span><span>día</span></div>';
    var badgeClean = ev.time ? ev.badge.replace(/^\d{1,2}:\d{2}\s*[ap]\.\s*m\.\s*·\s*/i, '') : ev.badge;
    var metaParts = [];
    if (ev.cr) metaParts.push('CR ' + ev.cr);
    if (ev.region) metaParts.push(ev.region);
    if (showEncargado && ev.encargado) metaParts.push(ev.encargado);
    return '<article class="cal-tl-item ' + typeClass(ev.type, ev.urgent) + '" data-cal-uda="' + esc(ev.uda) + '" role="button" tabindex="0">' +
      timeHtml +
      '<div class="cal-tl-body">' +
        '<div class="cal-di-top">' +
          '<span class="cal-di-badge">' + esc(badgeClean) + '</span>' +
          '<span class="cal-di-meta">' + esc(metaParts.join(' · ')) + '</span>' +
        '</div>' +
        '<div class="cal-di-title">' + esc(ev.sucursal) + '</div>' +
        '<div class="cal-di-desc">' + esc(ev.detail) + '</div>' +
        renderCardQuickActions(ev.uda, ev.direccion) +
      '</div>' +
    '</article>';
  }
  function renderTodayVisitsStrip(allEvents) {
    var strip = el('cal-today-visits-strip');
    if (!strip) return;
    var todayISO = formatDateISO(TODAY);
    var tomISO = formatDateISO(addDays(TODAY, 1));
    var visits = allEvents.filter(function (ev) {
      return (ev.type === 'VISITA' || ev.type === 'OBRA') && (ev.date === todayISO || ev.date === tomISO);
    });
    if (!visits.length) {
      strip.classList.add('hidden');
      strip.innerHTML = '';
      return;
    }
    strip.classList.remove('hidden');
    strip.innerHTML =
      '<div class="cal-ts-head">' +
        '<strong><i class="fa-solid fa-calendar-days"></i> Agenda próxima (Hoy / Mañana)</strong>' +
        '<span>' + visits.length + (visits.length === 1 ? ' programado' : ' programados') + '</span>' +
      '</div>' +
      '<div class="cal-ts-cards">' +
        visits.map(function (ev) {
          var dayLbl = ev.date === todayISO ? 'Hoy' : 'Mañana';
          var tp = splitTimeParts(ev.time);
          var timeTag = tp ? (tp.hm + ' ' + tp.ampm) : 'Sin hora';
          var mUrl = mapsUrlOf(ev.direccion);
          return '<div class="cal-ts-card" data-cal-uda="' + esc(ev.uda) + '" role="button" tabindex="0">' +
            '<div class="cal-ts-top-line">' +
              '<span class="cal-ts-when"><b>' + dayLbl + '</b> · ' + esc(timeTag) + '</span>' +
              (mUrl ? ('<a href="' + esc(mUrl) + '" target="_blank" rel="noopener noreferrer" class="cal-ts-maps" title="Abrir en Google Maps"><i class="fa-solid fa-location-dot"></i> Maps</a>') : '') +
            '</div>' +
            '<strong>' + esc(ev.sucursal) + '</strong>' +
            '<small>' + esc(ev.detail) + '</small>' +
          '</div>';
        }).join('') +
      '</div>';
  }
  function esc(s) {
    return typeof escapeText === 'function'
      ? escapeText(String(s == null ? '' : s))
      : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
  }

  function stateOf(u) {
    var raw = u.region || '';
    return (typeof DocTools !== 'undefined' && DocTools && DocTools.stateName ? DocTools.stateName(raw) : raw) || raw || 'Sin estado';
  }

  function isCancelled(u) {
    return ['Cancelado', 'Cancelada', 'Desestimado', 'Desestimada'].indexOf(u.estatus) > -1;
  }

  function isCompleted(u) {
    return ['Completado', 'Completada', 'Por cobrar', 'Pagada'].indexOf(u.estatus) > -1;
  }

  function canSeeUda(u) {
    if (typeof Access !== 'undefined' && Access && typeof currentAccount !== 'undefined' && currentAccount) {
      return Access.canViewUda(currentAccount, u);
    }
    return true;
  }

  /* Extrae todos los hitos con fecha de cada asignación visible */
  function collectAllEvents(filterRegion, filterEncargado) {
    var events = [];
    var todayISO = formatDateISO(TODAY);
    var isAdminViewer = typeof currentAccount !== 'undefined' && currentAccount && currentAccount.role === 'admin';
    var globalCert = parseInt((el('globalSlaCert') || {}).value, 10) || 7;
    var globalExec = parseInt((el('globalSlaExec') || {}).value, 10) || 15;

    udas.forEach(function (u, idx) {
      if (!canSeeUda(u)) return;
      if (isCancelled(u)) return;

      var regionName = stateOf(u);
      if (filterRegion && filterRegion !== 'ALL' && regionName !== filterRegion) return;
      var enc = (u.encargado || '').trim();
      if (filterEncargado && filterEncargado !== 'ALL' && enc !== filterEncargado) return;

      var done = isCompleted(u);

      function pushEv(dateStr, typeKey, badge, title, detail, urgent, activeSpanEnd, timeStr) {
        if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
        if (!calState.enabledTypes[typeKey]) return;
        var rawTime = (timeStr && /^\d{2}:\d{2}$/.test(timeStr)) ? timeStr : '';
        var finalDate = dateStr;
        var localTime = rawTime;
        var siteTimeLabel = '';
        var finalBadge = badge;
        var finalDetail = detail || u.desc || '';

        if (rawTime) {
          var conv = convertSiteTimeToLocal(dateStr, rawTime, regionName);
          localTime = conv.localTime || rawTime;
          finalDate = conv.shiftedDate || dateStr;
          var localLbl = formatTimeLabel(localTime);
          var rawLbl = formatTimeLabel(rawTime);
          if (conv.diffMinutes !== 0) {
            siteTimeLabel = rawLbl + ' hora ' + regionName;
            if (rawLbl && finalBadge.indexOf(rawLbl) === 0) {
              finalBadge = localLbl + finalBadge.slice(rawLbl.length);
            }
            finalDetail = (finalDetail ? (finalDetail + ' · ') : '') + 'Horario sitio: ' + siteTimeLabel;
          }
        }

        events.push({
          date: finalDate,
          time: localTime,
          timeLabel: formatTimeLabel(localTime),
          siteTimeLabel: siteTimeLabel,
          endDate: activeSpanEnd || '',
          type: typeKey,
          badge: finalBadge,
          title: title,
          detail: finalDetail,
          uda: u.uda,
          udaIdx: idx,
          sucursal: u.sucursal || u.uda,
          cr: u.cr || '',
          direccion: String(u.direccion || '').trim(),
          region: regionName,
          estatus: u.estatus,
          encargado: enc,
          urgent: !!urgent
        });
      }

      var sMeta = typeof getUdaScheduleMeta === 'function' ? getUdaScheduleMeta(u) : { hCertProg: u.hCertProg || '', hIni: u.hIni || '', certReagenda: false, certMotivo: '' };
      var certDone = !!u.fVisitaCert || !!u.fCert;
      var waitingReagenda = !certDone && !!sMeta.certReagenda;

      // 1. Certificaciones y llegada
      if (u.fAsig) {
        pushEv(u.fAsig, 'CERT', 'Llegada', 'Llegó UDA · ' + u.sucursal, u.desc, false);
      }
      if (u.fCertProg) {
        var certTime = sMeta.hCertProg || '';
        var certTLbl = formatTimeLabel(certTime);
        var certBaseBadge = certDone ? 'Cert. lista' : (waitingReagenda ? 'Por reagendar' : 'Visita cert.');
        var certDetail = certDone
          ? 'Visita de certificación ya atendida'
          : (waitingReagenda
              ? ('Esperando reagendación' + (sMeta.certMotivo ? (' · ' + sMeta.certMotivo) : ''))
              : 'Programada para levantamiento / certificación');
        pushEv(
          u.fCertProg,
          waitingReagenda ? 'CERT' : 'VISITA',
          certTLbl ? (certTLbl + ' · ' + certBaseBadge) : certBaseBadge,
          (waitingReagenda ? 'Por reagendar certificación · ' : 'Visita certificación · ') + u.sucursal,
          certDetail,
          !certDone && !waitingReagenda && u.fCertProg < todayISO,
          '',
          certTime
        );
      } else if (waitingReagenda && u.fAsig) {
        pushEv(
          u.fAsig,
          'CERT',
          'Por reagendar',
          'Por reagendar certificación · ' + u.sucursal,
          'Esperando reagendación' + (sMeta.certMotivo ? (' · ' + sMeta.certMotivo) : ''),
          false
        );
      }
      if (u.fVisitaCert && u.fVisitaCert !== u.fCertProg) {
        pushEv(u.fVisitaCert, 'VISITA', 'Visita cert.', 'Certificación en sitio · ' + u.sucursal, u.desc, false);
      }
      if (u.fCert) {
        pushEv(u.fCert, 'CERT', 'Cert. enviada', 'Certificación enviada · ' + u.sucursal, u.desc, false);
      } else if (isAdminViewer && (u.fVisitaCert || u.fCertProg) && !done && !waitingReagenda) {
        var certRefDate = u.fVisitaCert || u.fCertProg;
        var dVis = parseDate(certRefDate);
        if (dVis) {
          var limCertVisISO = formatDateISO(addDays(dVis, 2));
          var certVisLate = limCertVisISO < todayISO;
          pushEv(
            limCertVisISO,
            'LIMITE',
            certVisLate ? 'Cert. vencida' : 'Entregar cert.',
            (certVisLate ? 'Certificación vencida · ' : 'Entregar certificación · ') + u.sucursal,
            'Plazo de 2 días tras visita (' + formatShort(certRefDate) + ')',
            certVisLate || limCertVisISO === todayISO
          );
        }
      } else if (u.fAsig && !done && !waitingReagenda) {
        var slaCert = u.slaCert === 0 ? 0 : (u.slaCert || globalCert);
        if (slaCert > 0) {
          var dAsig = parseDate(u.fAsig);
          if (dAsig) {
            var limCertISO = formatDateISO(addDays(dAsig, slaCert));
            var certLate = limCertISO < todayISO;
            pushEv(
              limCertISO,
              'LIMITE',
              certLate ? 'Cert. vencida' : 'Vence cert.',
              (certLate ? 'Certificación vencida · ' : 'Límite certificación · ') + u.sucursal,
              'Plazo de ' + slaCert + ' días desde llegada del correo',
              certLate || limCertISO === todayISO
            );
          }
        }
      }

      if (u.alcancesPend && u.fCot) {
        pushEv(u.fCot, 'CERT', 'Cotización', 'Cotización enviada · ' + u.sucursal, u.desc, false);
      }

      // 2. Visitas previas o administrativas registradas en el arreglo u.visitas
      var realVis = typeof parseRealVisitas === 'function' ? parseRealVisitas(u) : (Array.isArray(u.visitas) ? u.visitas : []);
      realVis.forEach(function (v) {
        if (v && v.f) {
          var tLbl = formatTimeLabel(v.h || '');
          var badgeTxt = tLbl ? (tLbl + ' · Visita') : 'Visita';
          pushEv(v.f, 'VISITA', badgeTxt, 'Visita · ' + u.sucursal, v.n ? ('Nota: ' + v.n) : u.desc, false, '', v.h || '');
        }
      });

      // 3. Inicio y término de obra
      if (u.fIni) {
        var spanEnd = u.fFin || u.fLim || '';
        var iniTime = sMeta.hIni || '';
        var iniTLbl = formatTimeLabel(iniTime);
        pushEv(u.fIni, 'OBRA', iniTLbl ? (iniTLbl + ' · Inicio obra') : 'Inicio obra', 'Inicio de obra · ' + u.sucursal, u.desc, false, spanEnd, iniTime);
      }
      if (u.fFin) {
        pushEv(u.fFin, 'OBRA', 'Fin obra', 'Obra terminada · ' + u.sucursal, u.desc, false);
        // Recordatorio de entrega de cierre (10 días naturales tras fin de obra) — exclusivo para el administrador
        var closeComplete = !!(u.ppt && u.actaEnt && u.caratula);
        var closeDays = (u.slaClose === 0) ? 0 : 10;
        if (isAdminViewer && !closeComplete && !done && closeDays > 0) {
          var dFin = parseDate(u.fFin);
          if (dFin) {
            var limCloseISO = formatDateISO(addDays(dFin, closeDays));
            var closeLate = limCloseISO < todayISO;
            pushEv(
              limCloseISO,
              'LIMITE',
              closeLate ? 'Cierre vencido' : 'Entregar cierre',
              'Entrega expediente cierre · ' + u.sucursal,
              '10 días naturales tras fin de obra (PPT, Carátula, Actas)',
              closeLate || limCloseISO === todayISO
            );
          }
        }
      }

      // 4. Límite compromiso de obra
      var limObraISO = u.fLim || '';
      if (!limObraISO && u.fIni && !u.fFin) {
        var slaExec = u.slaExec === 0 ? 0 : (u.slaExec || globalExec);
        var dIni = parseDate(u.fIni);
        if (dIni && slaExec > 0) limObraISO = formatDateISO(addDays(dIni, slaExec));
      }
      if (limObraISO && !u.fFin) {
        var obraLate = !done && limObraISO < todayISO;
        pushEv(
          limObraISO,
          'LIMITE',
          obraLate ? 'Obra vencida' : 'Compromiso',
          (obraLate ? 'Compromiso vencido · ' : 'Límite compromiso · ') + u.sucursal,
          u.desc,
          obraLate || limObraISO === todayISO
        );
      }

      // 5. Facturación y pago
      if (u.fFact) {
        pushEv(u.fFact, 'COBRO', 'Factura', 'Factura cargada · ' + u.sucursal, u.desc, false);
      }
      if (u.fPago) {
        pushEv(u.fPago, 'COBRO', 'Pagada', 'Pago recibido · ' + u.sucursal, u.desc, false);
      }
    });

    // Ordenar eventos por fecha y prioridad visual (urgentes/límites primero)
    var priority = { LIMITE: 1, OBRA: 2, VISITA: 3, CERT: 4, COBRO: 5 };
    events.sort(function (a, b) {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      if (a.urgent !== b.urgent) return a.urgent ? -1 : 1;
      if (a.time && b.time && a.time !== b.time) return a.time.localeCompare(b.time);
      if (a.time && !b.time) return -1;
      if (!a.time && b.time) return 1;
      return (priority[a.type] || 9) - (priority[b.type] || 9);
    });

    return events;
  }

  /* Cuenta obras activas en ejecución durante cualquier día del mes */
  function countActiveWorksInMonth(monthPrefix, filterRegion, filterEncargado) {
    var count = 0;
    var mStart = monthPrefix + '-01';
    var mEnd = monthPrefix + '-31';
    udas.forEach(function (u) {
      if (!canSeeUda(u) || isCancelled(u)) return;
      if (filterRegion && filterRegion !== 'ALL' && stateOf(u) !== filterRegion) return;
      if (filterEncargado && filterEncargado !== 'ALL' && (u.encargado || '').trim() !== filterEncargado) return;
      if (u.estatus === 'En obra' || u.estatus === 'En cierre') {
        count++;
        return;
      }
      if (u.fIni) {
        var end = u.fFin || u.fLim || u.fIni;
        if (u.fIni <= mEnd && end >= mStart) count++;
      }
    });
    return count;
  }

  function syncCalendarDropdowns() {
    var regSel = el('cal-filter-region');
    var encSel = el('cal-filter-encargado');
    if (regSel) {
      var prevR = regSel.value || 'ALL';
      var states = Array.from(new Set(udas.filter(function (u) { return canSeeUda(u) && !isCancelled(u); }).map(stateOf))).filter(Boolean).sort(function (a, b) { return a.localeCompare(b, 'es'); });
      regSel.replaceChildren();
      regSel.add(new Option('Todos los estados', 'ALL'));
      states.forEach(function (s) { regSel.add(new Option(s, s)); });
      regSel.value = states.indexOf(prevR) > -1 ? prevR : 'ALL';
    }
    if (encSel) {
      var prevE = encSel.value || 'ALL';
      var encs = Array.from(new Set(udas.filter(function (u) { return canSeeUda(u) && !isCancelled(u); }).map(function (u) { return (u.encargado || '').trim(); }))).filter(Boolean).sort(function (a, b) { return a.localeCompare(b, 'es'); });
      encSel.replaceChildren();
      encSel.add(new Option('Todos los encargados', 'ALL'));
      encs.forEach(function (e) { encSel.add(new Option(e, e)); });
      encSel.value = encs.indexOf(prevE) > -1 ? prevE : 'ALL';
    }
  }

  function formatLongDateES(isoStr) {
    var d = parseDate(isoStr);
    if (!d) return isoStr;
    var s = d.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function typeClass(typeKey, urgent) {
    if (urgent) return 'ev-urgent';
    var found = EVENT_TYPES.find(function (t) { return t.key === typeKey; });
    return found ? found.cls : 'ev-cert';
  }

  function renderTypeChips(monthEvents) {
    var host = el('cal-type-chips');
    if (!host) return;
    host.innerHTML = EVENT_TYPES.map(function (t) {
      var on = !!calState.enabledTypes[t.key];
      var cnt = monthEvents.filter(function (e) { return e.type === t.key; }).length;
      return '<button type="button" class="cal-chip' + (on ? ' on' : '') + '" data-cal-type="' + t.key + '" aria-pressed="' + on + '">' +
        '<i style="background:' + t.dot + '"></i>' + esc(t.label) +
        (on ? (' <b>' + cnt + '</b>') : '') +
      '</button>';
    }).join('');
  }

  function renderCalendarKpis(monthEvents, activeWorks, overdueEvents) {
    var host = el('cal-kpis');
    if (!host) return;
    var overdueAll = overdueEvents.length;
    var visits = monthEvents.filter(function (e) { return e.type === 'VISITA'; }).length;
    var limits = monthEvents.filter(function (e) { return e.type === 'LIMITE'; }).length;
    var activeCls = calState.overdueOpen ? ' is-open' : '';
    var hasAlertCls = overdueAll > 0 ? ' has-alerts' : '';
    host.innerHTML =
      '<span title="Obras activas o en ejecución este mes">En obra / activas:<b style="color:var(--blue)">' + activeWorks + '</b></span>' +
      '<span title="Visitas programadas en este mes">Visitas del mes:<b style="color:#4F46E5">' + visits + '</b></span>' +
      '<span title="Límites y compromisos del mes">Compromisos del mes:<b>' + limits + '</b></span>' +
      '<button type="button" class="cal-kpi-btn' + activeCls + hasAlertCls + '" onclick="calToggleOverduePanel()" title="Clic para ver cuáles asignaciones están vencidas" aria-expanded="' + calState.overdueOpen + '">' +
        'Alertas vencidas:<b style="color:' + (overdueAll > 0 ? 'var(--red)' : 'var(--green)') + '">' + overdueAll + '</b>' +
        '<i class="fa-solid fa-chevron-down"></i>' +
      '</button>';

    renderOverdueDrawerPanel(overdueEvents);
  }

  function renderOverdueDrawerPanel(overdueEvents) {
    var panel = el('cal-overdue-panel');
    if (!panel) return;
    if (!calState.overdueOpen) {
      panel.classList.add('hidden');
      panel.innerHTML = '';
      return;
    }
    panel.classList.remove('hidden');
    if (!overdueEvents.length) {
      panel.innerHTML =
        '<div class="cal-ov-head">' +
          '<strong>Alertas vencidas (0)</strong>' +
          '<button type="button" class="btn btn-line btn-xs" onclick="calToggleOverduePanel()">Cerrar</button>' +
        '</div>' +
        '<div class="cal-ov-empty">Todo al día: no tienes visitas, certificaciones ni compromisos vencidos con los filtros actuales.</div>';
      return;
    }

    var todayObj = TODAY;
    panel.innerHTML =
      '<div class="cal-ov-head">' +
        '<div>' +
          '<strong>Alertas vencidas (' + overdueEvents.length + ')</strong>' +
          '<span>Haz clic en cualquiera para abrir la UDA, reprogramarla o marcarla como esperando reagendación.</span>' +
        '</div>' +
        '<button type="button" class="btn btn-line btn-xs" onclick="calToggleOverduePanel()">Ocultar</button>' +
      '</div>' +
      '<div class="cal-ov-grid">' +
        overdueEvents.map(function (ev) {
          var dEv = parseDate(ev.date);
          var lateDays = dEv ? Math.max(1, Math.round((todayObj - dEv) / 86400000)) : 1;
          var cleanBadge = ev.time ? ev.badge.replace(/^\d{1,2}:\d{2}\s*[ap]\.\s*m\.\s*·\s*/i, '') : ev.badge;
          return '<button type="button" class="cal-ov-card" data-cal-uda="' + esc(ev.uda) + '">' +
            '<div class="cal-ov-top">' +
              '<span class="pill pill-red">' + esc(cleanBadge) + ' · hace ' + lateDays + ' d</span>' +
              '<span class="cal-ov-date">' + esc(formatShort(ev.date)) + (ev.timeLabel ? (' · ' + esc(ev.timeLabel)) : '') + '</span>' +
            '</div>' +
            '<strong>' + esc(ev.sucursal) + '</strong>' +
            '<small>CR ' + esc(ev.cr || 'S/N') + ' · ' + esc(ev.region) + (ev.encargado ? (' · ' + esc(ev.encargado)) : '') + '</small>' +
            '<p>' + esc(ev.detail) + '</p>' +
          '</button>';
        }).join('') +
      '</div>';
  }

  window.calToggleOverduePanel = function () {
    calState.overdueOpen = !calState.overdueOpen;
    renderCalendarioView();
  };

  function renderMonthGrid(byDate) {
    var grid = el('cal-days-grid');
    if (!grid) return;

    var y = calState.year, m = calState.month;
    var firstDay = new Date(y, m, 1);
    var daysInMonth = new Date(y, m + 1, 0).getDate();
    // Lunes = 0 ... Domingo = 6
    var startOffset = (firstDay.getDay() + 6) % 7;
    var prevMonthDays = new Date(y, m, 0).getDate();
    var totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
    var todayISO = formatDateISO(TODAY);

    // Calcular también qué obras están "En obra" durante cada día para mostrar cintilla sutil de ocupación
    var activeSpans = udas.filter(function (u) {
      return canSeeUda(u) && !isCancelled(u) && u.fIni && (u.fFin || u.fLim || u.estatus === 'En obra');
    }).map(function (u) {
      return {
        start: u.fIni,
        end: u.fFin || u.fLim || todayISO,
        sucursal: u.sucursal
      };
    });

    var cellsHtml = '';
    for (var i = 0; i < totalCells; i++) {
      var cellDateObj;
      var isOutside = false;
      if (i < startOffset) {
        var pd = prevMonthDays - startOffset + i + 1;
        cellDateObj = new Date(y, m - 1, pd);
        isOutside = true;
      } else if (i >= startOffset + daysInMonth) {
        var nd = i - (startOffset + daysInMonth) + 1;
        cellDateObj = new Date(y, m + 1, nd);
        isOutside = true;
      } else {
        cellDateObj = new Date(y, m, i - startOffset + 1);
      }

      var iso = isoOf(cellDateObj.getFullYear(), cellDateObj.getMonth(), cellDateObj.getDate());
      var dow = cellDateObj.getDay();
      var isWeekend = dow === 0 || dow === 6;
      var isToday = iso === todayISO;
      var isSelected = iso === calState.selectedISO;
      var dayEvents = byDate.get(iso) || [];

      var runningCount = 0;
      for (var s = 0; s < activeSpans.length; s++) {
        if (iso >= activeSpans[s].start && iso <= activeSpans[s].end) runningCount++;
      }

      var shown = dayEvents.slice(0, 3);
      var extra = dayEvents.length - shown.length;

      var cls = 'cal-day' +
        (isOutside ? ' outside' : '') +
        (isWeekend ? ' wknd' : '') +
        (isToday ? ' is-today' : '') +
        (isSelected ? ' is-selected' : '');

      var dotColors = dayEvents.slice(0, 4).map(function (ev) {
        if (ev.urgent) return '#D63B3B';
        var tObj = EVENT_TYPES.find(function (t) { return t.key === ev.type; });
        return tObj ? tObj.dot : '#1B6EC2';
      });
      if (!dotColors.length && runningCount > 0) dotColors.push('#93C2F2');
      var dotsHtml = dotColors.length
        ? ('<div class="cal-day-dots" aria-hidden="true">' + dotColors.map(function (c) { return '<i style="background:' + c + '"></i>'; }).join('') + '</div>')
        : '<div class="cal-day-dots" aria-hidden="true"></div>';

      cellsHtml += '<div class="' + cls + '" data-cal-date="' + iso + '" role="button" tabindex="0" aria-label="' + esc(formatLongDateES(iso)) + ', ' + dayEvents.length + ' eventos">' +
        '<div class="cal-day-top">' +
          '<span class="cal-day-num">' + cellDateObj.getDate() + '</span>' +
          (runningCount > 0 ? ('<span class="cal-running-tag" title="' + runningCount + ' obra(s) en ejecución este día">' + runningCount + ' en obra</span>') : '') +
        '</div>' +
        dotsHtml +
        '<div class="cal-day-events">' +
          shown.map(function (ev) {
            return '<div class="cal-ev-pill ' + typeClass(ev.type, ev.urgent) + '" data-cal-uda="' + esc(ev.uda) + '" title="' + esc(ev.badge + ' · ' + ev.sucursal + ' — ' + ev.detail) + '">' +
              '<b>' + esc(ev.badge) + '</b> <span>' + esc(ev.sucursal) + '</span>' +
            '</div>';
          }).join('') +
          (extra > 0 ? ('<div class="cal-ev-more">+' + extra + ' más…</div>') : '') +
        '</div>' +
      '</div>';
    }

    grid.innerHTML = cellsHtml;
  }

  function renderAgendaMode(monthEvents) {
    var host = el('cal-agenda-list');
    if (!host) return;
    if (!monthEvents.length) {
      host.innerHTML = '<div class="proy-empty">No hay eventos registrados en ' + esc(MONTHS_ES[calState.month] + ' ' + calState.year) + ' con los filtros actuales.</div>';
      return;
    }

    var grouped = new Map();
    monthEvents.forEach(function (ev) {
      if (!grouped.has(ev.date)) grouped.set(ev.date, []);
      grouped.get(ev.date).push(ev);
    });

    var todayISO = formatDateISO(TODAY);
    var tomISO = formatDateISO(addDays(TODAY, 1));
    var html = '';
    grouped.forEach(function (list, iso) {
      var isToday = iso === todayISO;
      var isTom = iso === tomISO;
      var isSel = iso === calState.selectedISO;
      html += '<div class="cal-ag-group' + (isToday ? ' today' : '') + (isSel ? ' is-selected' : '') + '" data-ag-date="' + esc(iso) + '">' +
        '<div class="cal-ag-date">' +
          '<strong>' + esc(formatLongDateES(iso)) + '</strong>' +
          (isToday ? '<span class="pill pill-blue">Hoy</span>' : (isTom ? '<span class="pill pill-aqua">Mañana</span>' : '')) +
        '</div>' +
        '<div class="cal-ag-items">' +
          list.map(function (ev) { return renderTimelineCard(ev, true); }).join('') +
        '</div>' +
      '</div>';
    });

    host.innerHTML = html;
  }

  function renderDaySidebar(byDate, allEvents) {
    var selISO = calState.selectedISO;
    var lbl = el('cal-selected-date-label');
    var cnt = el('cal-selected-count');
    var listHost = el('cal-day-detail-list');
    var upHost = el('cal-upcoming-list');

    if (lbl) lbl.textContent = formatLongDateES(selISO);
    var dayList = byDate.get(selISO) || [];

    // También listar obras que están en plena ejecución ese día aunque su inicio/fin sea otro día
    var runningToday = udas.filter(function (u) {
      if (!canSeeUda(u) || isCancelled(u) || !u.fIni) return false;
      var end = u.fFin || u.fLim || formatDateISO(TODAY);
      return selISO >= u.fIni && selISO <= end && !dayList.some(function (e) { return e.uda === u.uda; });
    });

    var totalItems = dayList.length + runningToday.length;
    if (cnt) cnt.textContent = totalItems + (totalItems === 1 ? ' actividad' : ' actividades');

    if (listHost) {
      if (!totalItems) {
        listHost.innerHTML = '<div class="cal-side-empty">Sin actividades en esta fecha.</div>';
      } else {
        var html = dayList.map(function (ev) { return renderTimelineCard(ev, true); }).join('');

        if (runningToday.length) {
          html += runningToday.map(function (u) {
            return '<article class="cal-detail-item ev-exec" data-cal-uda="' + esc(u.uda) + '" role="button" tabindex="0">' +
              '<div class="cal-di-top">' +
                '<span class="cal-di-badge">Obra en curso</span>' +
                '<span class="cal-di-meta">CR ' + esc(u.cr) + ' · ' + esc(stateOf(u)) + '</span>' +
              '</div>' +
              '<div class="cal-di-title">' + esc(u.sucursal) + '</div>' +
              '<div class="cal-di-desc">' + esc(u.desc) + '</div>' +
              renderCardQuickActions(u.uda, String(u.direccion || '').trim()) +
            '</article>';
          }).join('');
        }
        listHost.innerHTML = html;
      }
    }

    // Próximos 14 días + alertas vencidas (visión ejecutiva para el jefe)
    if (upHost) {
      var todayISO = formatDateISO(TODAY);
      var in14ISO = formatDateISO(addDays(TODAY, 14));
      var alerts = allEvents.filter(function (ev) {
        if (ev.urgent) return true;
        return ev.date >= todayISO && ev.date <= in14ISO && (ev.type === 'LIMITE' || ev.type === 'VISITA' || ev.type === 'OBRA');
      }).slice(0, 12);

      if (!alerts.length) {
        upHost.innerHTML = '<div class="cal-side-empty">Todo al día: sin vencimientos ni compromisos críticos en los próximos 14 días.</div>';
      } else {
        upHost.innerHTML = alerts.map(function (ev) {
          var upTime = ev.timeLabel ? ('<small class="cal-up-time">' + esc(ev.timeLabel) + '</small>') : '';
          var upBadge = ev.time ? ev.badge.replace(/^\d{1,2}:\d{2}\s*[ap]\.\s*m\.\s*·\s*/i, '') : ev.badge;
          return '<div class="cal-up-row' + (ev.urgent ? ' is-urgent' : '') + '" data-cal-uda="' + esc(ev.uda) + '" role="button" tabindex="0">' +
            '<div class="cal-up-date">' + esc(formatShort(ev.date)) + upTime + '</div>' +
            '<div class="cal-up-info">' +
              '<strong>' + esc(ev.sucursal) + '</strong>' +
              '<span>' + esc(upBadge) + ' · ' + esc(ev.region) + '</span>' +
            '</div>' +
          '</div>';
        }).join('');
      }
    }
  }

  function wireCalendarEvents() {
    if (calState.wired) return;
    var root = el('view-calendario');
    if (!root) return;
    calState.wired = true;

    var btnModeGrid = el('cal-mode-grid');
    var btnModeAgenda = el('cal-mode-agenda');
    if (btnModeGrid) btnModeGrid.addEventListener('click', function (e) { e.preventDefault(); window.calSetViewMode('grid'); });
    if (btnModeAgenda) btnModeAgenda.addEventListener('click', function (e) { e.preventDefault(); window.calSetViewMode('agenda'); });

    root.addEventListener('click', function (e) {
      var chip = e.target.closest('[data-cal-type]');
      if (chip) {
        var tk = chip.getAttribute('data-cal-type');
        calState.enabledTypes[tk] = !calState.enabledTypes[tk];
        // Si apagó todos, reactivar todos
        var anyOn = Object.keys(calState.enabledTypes).some(function (k) { return calState.enabledTypes[k]; });
        if (!anyOn) EVENT_TYPES.forEach(function (t) { calState.enabledTypes[t.key] = true; });
        renderCalendarioView();
        return;
      }

      var mapsAnchor = e.target.closest('.cal-maps-btn, .cal-ts-maps');
      if (mapsAnchor) {
        e.stopPropagation();
        return;
      }

      var fotoTrigger = e.target.closest('[data-cal-foto-uda]');
      if (fotoTrigger) {
        e.stopPropagation();
        var fCode = fotoTrigger.getAttribute('data-cal-foto-uda');
        if (fCode && typeof window.openDrawerToEvidencias === 'function') window.openDrawerToEvidencias(fCode);
        return;
      }

      var udaTrigger = e.target.closest('[data-cal-uda]');
      if (udaTrigger) {
        e.stopPropagation();
        var code = udaTrigger.getAttribute('data-cal-uda');
        if (code && typeof openDrawerByUda === 'function') openDrawerByUda(code);
        return;
      }

      var dayCell = e.target.closest('[data-cal-date]');
      if (dayCell) {
        var iso = dayCell.getAttribute('data-cal-date');
        calState.selectedISO = iso;
        var dObj = parseDate(iso);
        if (dObj && (dObj.getFullYear() !== calState.year || dObj.getMonth() !== calState.month)) {
          calState.year = dObj.getFullYear();
          calState.month = dObj.getMonth();
        }
        renderCalendarioView();
        if (window.innerWidth <= 820) {
          var sideCard = document.querySelector('#view-calendario .cal-side-card');
          if (sideCard) {
            sideCard.classList.remove('mob-flash');
            void sideCard.offsetWidth;
            sideCard.classList.add('mob-flash');
            sideCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        }
      }
    });

    root.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var udaTrigger = e.target.closest('[data-cal-uda]');
      if (udaTrigger) {
        e.preventDefault();
        udaTrigger.click();
        return;
      }
      var dayCell = e.target.closest('[data-cal-date]');
      if (dayCell) {
        e.preventDefault();
        dayCell.click();
      }
    });
  }

  window.updateCalendarCounter = function () {
    var cntEl = el('cnt-cal');
    if (!cntEl) return;
    var todayISO = formatDateISO(TODAY);
    var in7ISO = formatDateISO(addDays(TODAY, 7));
    var all = collectAllEvents('ALL', 'ALL');
    var upcomingOrLate = all.filter(function (ev) {
      return ev.urgent || (ev.date >= todayISO && ev.date <= in7ISO);
    }).length;
    cntEl.textContent = upcomingOrLate;
  };

  window.calShiftMonth = function (delta) {
    var d = new Date(calState.year, calState.month + delta, 1);
    calState.year = d.getFullYear();
    calState.month = d.getMonth();
    var todayISO = formatDateISO(TODAY);
    var prefix = calState.year + '-' + pad(calState.month + 1);
    calState.selectedISO = todayISO.startsWith(prefix) ? todayISO : (prefix + '-01');
    renderCalendarioView();
  };

  function scrollToAgendaDate(targetISO) {
    if (calState.mode !== 'agenda') return;
    requestAnimationFrame(function () {
      var host = el('cal-agenda-list');
      if (!host) return;
      var groups = Array.from(host.querySelectorAll('.cal-ag-group[data-ag-date]'));
      if (!groups.length) return;
      var targetNode = groups.find(function (g) { return g.getAttribute('data-ag-date') === targetISO; });
      if (!targetNode) {
        targetNode = groups.find(function (g) { return g.getAttribute('data-ag-date') >= targetISO; }) || groups[groups.length - 1];
      }
      if (!targetNode) return;

      targetNode.classList.remove('ag-flash');
      void targetNode.offsetWidth;
      targetNode.classList.add('ag-flash');

      // En móvil scrollea .cal-page-wrap; en escritorio ancho puede scrollear .cal-agenda-wrap o .cal-page-wrap
      var agWrap = el('cal-agenda-wrap');
      var pageWrap = document.querySelector('#view-calendario .cal-page-wrap');
      if (agWrap && agWrap.scrollHeight > agWrap.clientHeight + 8 && getComputedStyle(agWrap).overflowY !== 'visible') {
        var topInAg = targetNode.getBoundingClientRect().top - agWrap.getBoundingClientRect().top + agWrap.scrollTop - 8;
        agWrap.scrollTo({ top: Math.max(0, topInAg), behavior: 'smooth' });
      } else if (pageWrap) {
        var topInPage = targetNode.getBoundingClientRect().top - pageWrap.getBoundingClientRect().top + pageWrap.scrollTop - 12;
        pageWrap.scrollTo({ top: Math.max(0, topInPage), behavior: 'smooth' });
      } else {
        targetNode.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  }

  window.calGoToday = function () {
    var iso = formatDateISO(TODAY);
    calState.year = TODAY.getFullYear();
    calState.month = TODAY.getMonth();
    calState.selectedISO = iso;
    renderCalendarioView();
    if (calState.mode === 'agenda') {
      scrollToAgendaDate(iso);
    } else if (window.innerWidth <= 820) {
      var sideCard = document.querySelector('#view-calendario .cal-side-card');
      if (sideCard) sideCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  window.calGoTomorrow = function () {
    var tom = addDays(TODAY, 1);
    var iso = formatDateISO(tom);
    calState.year = tom.getFullYear();
    calState.month = tom.getMonth();
    calState.selectedISO = iso;
    renderCalendarioView();
    if (calState.mode === 'agenda') {
      scrollToAgendaDate(iso);
    } else if (window.innerWidth <= 820) {
      var sideCard = document.querySelector('#view-calendario .cal-side-card');
      if (sideCard) sideCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  window.calToggleMobileFilters = function () {
    var root = el('view-calendario');
    var btn = el('cal-mob-filter-btn');
    if (!root) return;
    var open = root.classList.toggle('cal-mob-filters-open');
    if (btn) {
      btn.classList.toggle('on', open);
      btn.setAttribute('aria-expanded', String(open));
    }
  };

  function syncCalModeDom() {
    var isAg = calState.mode === 'agenda';
    var root = el('view-calendario');
    var bGrid = el('cal-mode-grid'), bAg = el('cal-mode-agenda');
    var wGrid = el('cal-grid-wrap'), wAg = el('cal-agenda-wrap');
    if (root) root.setAttribute('data-cal-mode', calState.mode);
    if (bGrid) { bGrid.classList.toggle('on', !isAg); bGrid.setAttribute('aria-pressed', String(!isAg)); }
    if (bAg)   { bAg.classList.toggle('on', isAg);   bAg.setAttribute('aria-pressed', String(isAg)); }
    if (wGrid) wGrid.classList.toggle('hidden', isAg);
    if (wAg)   wAg.classList.toggle('hidden', !isAg);
  }

  window.calSetViewMode = function (mode) {
    var nextMode = mode === 'agenda' ? 'agenda' : 'grid';
    var switchedToAgenda = nextMode === 'agenda' && calState.mode !== 'agenda';
    calState.mode = nextMode;
    syncCalModeDom();
    renderCalendarioView();
    if (switchedToAgenda) {
      scrollToAgendaDate(calState.selectedISO || formatDateISO(TODAY));
    }
  };


  function renderCalendarLegend(monthEvents, overdueEvents) {
    var host = el('cal-legend-bar');
    if (!host) return;
    var itemsHtml = EVENT_TYPES.map(function (t) {
      var on = !!calState.enabledTypes[t.key];
      var cnt = (monthEvents || []).filter(function (e) { return e.type === t.key; }).length;
      return '<button type="button" class="cal-leg-item' + (on ? ' is-on' : ' is-off') + '" data-cal-type="' + t.key + '" aria-pressed="' + on + '" title="Clic para mostrar u ocultar ' + esc(t.label) + '">' +
        '<span class="cal-leg-swatch ' + t.cls + '" style="--leg-c:' + t.dot + '"></span>' +
        '<span class="cal-leg-txt">' +
          '<strong>' + esc(t.label) + '</strong>' +
          '<small>' + esc(t.desc) + '</small>' +
        '</span>' +
        '<b class="cal-leg-cnt">' + cnt + '</b>' +
      '</button>';
    }).join('');

    var urgCnt = (overdueEvents || []).length;
    var urgHtml =
      '<button type="button" class="cal-leg-item cal-leg-urgent' + (urgCnt > 0 ? ' has-urg' : '') + '" onclick="calToggleOverduePanel()" title="Ver asignaciones vencidas">' +
        '<span class="cal-leg-swatch ev-urgent" style="--leg-c:#B91C1C"></span>' +
        '<span class="cal-leg-txt">' +
          '<strong>Alerta vencida</strong>' +
          '<small>Requiere atención inmediata</small>' +
        '</span>' +
        '<b class="cal-leg-cnt">' + urgCnt + '</b>' +
      '</button>';

    host.innerHTML =
      '<div class="cal-leg-head"><strong>Simbología de colores</strong><span>Toca un tipo para filtrar</span></div>' +
      '<div class="cal-leg-grid">' + itemsHtml + urgHtml + '</div>';
  }

  window.renderCalendarioView = function () {
    if (!el('view-calendario')) return;
    wireCalendarEvents();
    syncCalendarDropdowns();
    updateCalendarCounter();

    var titleEl = el('cal-month-title');
    if (titleEl) titleEl.textContent = MONTHS_ES[calState.month] + ' ' + calState.year;

    var regVal = (el('cal-filter-region') || {}).value || 'ALL';
    var encVal = (el('cal-filter-encargado') || {}).value || 'ALL';

    var allEvents = collectAllEvents(regVal, encVal);
    var byDate = new Map();
    allEvents.forEach(function (ev) {
      if (!byDate.has(ev.date)) byDate.set(ev.date, []);
      byDate.get(ev.date).push(ev);
    });

    var monthPrefix = calState.year + '-' + pad(calState.month + 1);
    var monthEvents = allEvents.filter(function (ev) { return ev.date.startsWith(monthPrefix); });
    var activeWorks = countActiveWorksInMonth(monthPrefix, regVal, encVal);
    var overdueEvents = allEvents.filter(function (ev) { return ev.urgent && ev.date < formatDateISO(TODAY); });

    renderCalendarKpis(monthEvents, activeWorks, overdueEvents);
    renderTodayVisitsStrip(allEvents);

    syncCalModeDom();
    if (calState.mode === 'grid') renderMonthGrid(byDate);
    else renderAgendaMode(monthEvents);

    renderDaySidebar(byDate, allEvents);
    renderCalendarLegend(monthEvents, overdueEvents);
  };
})();
