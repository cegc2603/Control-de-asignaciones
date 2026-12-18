/* ============================================================================
   EVIDENCIAS EN SITIO (CÁMARA / GALERÍA → CARPETA POR UDA EN GOOGLE DRIVE)
   + DETECCIÓN DE DUPLICADAS (dHash 128-bit) + VÍNCULO DIRECTO CON FOTOS IA
   ============================================================================ */
(function () {
  'use strict';

  var UMBRAL_DUPLICADO_LOCAL = 16;

  var evState = {
    udaCode: '',
    udaObj: null,
    files: [],       // Fotos únicas guardadas en Drive
    duplicates: [],  // Fotos detectadas como repetidas (NO se suben a Drive)
    filterView: 'ALL', // 'ALL' | 'DRIVE' | 'DUPS'
    folderUrl: '',
    folderName: '',
    uploading: false,
    loading: false
  };

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return typeof escapeText === 'function'
      ? escapeText(String(s == null ? '' : s))
      : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
  }

  /* ---------- 1. Google Maps Direct Links ---------- */
  window.buildGoogleMapsUrl = function (direccion) {
    var addr = String(direccion || '').trim();
    if (!addr) return '';
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(addr);
  };

  window.syncDrawerMapsBtn = function (uOverride) {
    var input = el('edit-direccion');
    var btn = el('btn-drawer-maps');
    var u = uOverride || (typeof selectedUdaIndex === 'number' && selectedUdaIndex !== null && Array.isArray(udas) ? udas[selectedUdaIndex] : null);
    var dir = input ? String(input.value || '').trim() : String(u && u.direccion || '').trim();
    var url = window.buildGoogleMapsUrl(dir);
    if (btn) {
      if (url) {
        btn.href = url;
        btn.classList.remove('is-disabled');
        btn.removeAttribute('aria-disabled');
        btn.title = 'Abrir en Google Maps: ' + dir;
      } else {
        btn.href = '#';
        btn.classList.add('is-disabled');
        btn.setAttribute('aria-disabled', 'true');
        btn.title = 'Captura una dirección para abrir en Google Maps';
      }
    }

    var provCard = el('provider-uda-card');
    if (provCard && u) {
      var isProv = !!(typeof currentAccount !== 'undefined' && currentAccount && currentAccount.isProvider);
      provCard.classList.toggle('hidden', !isProv);
      if (isProv) {
        var addrTxt = dir || 'Dirección pendiente de confirmar';
        var mapsAction = url
          ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" class="btn btn-primary prov-maps-cta"><i class="fa-solid fa-location-dot"></i> Abrir ruta en Google Maps</a>'
          : '<span class="pill pill-gray">Sin dirección registrada</span>';
        provCard.innerHTML =
          '<div class="prov-card-top">' +
            '<div>' +
              '<span class="prov-kicker">Servicio asignado a ' + esc(currentAccount.providerName || currentAccount.username) + '</span>' +
              '<h3>' + esc(u.sucursal || u.uda) + ' · CR ' + esc(u.cr || 'S/N') + '</h3>' +
            '</div>' +
            '<span class="pill pill-blue">' + esc(u.estatus || 'Asignada') + '</span>' +
          '</div>' +
          '<p class="prov-desc">' + esc(u.desc || '') + '</p>' +
          '<div class="prov-addr-box">' +
            '<i class="fa-solid fa-location-dot"></i>' +
            '<span>' + esc(addrTxt) + '</span>' +
          '</div>' +
          '<div class="prov-cta-row">' +
            mapsAction +
            '<button type="button" class="btn btn-aqua prov-foto-cta" data-ev-action="go-evidencias"><i class="fa-solid fa-images"></i> Subir fotos</button>' +
          '</div>';
      }
    }
  };

  window.openDrawerToEvidencias = function (code) {
    if (typeof openDrawerByUda === 'function') openDrawerByUda(code);
    if (typeof switchDrawerTab === 'function') switchDrawerTab('tab-evidencias');
  };

  /* ---------- 2. Huella visual (dHash 128-bit idéntico a Fotos IA) + Compresión ---------- */
  function loadImageElement(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('No se pudo leer la imagen ' + (file.name || '')));
      };
      img.src = url;
    });
  }

  function computeDhashFromImage(img) {
    var w = 9, h = 9;
    var canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    var sw = img.naturalWidth || img.width;
    var sh = Math.max(1, Math.round((img.naturalHeight || img.height) * 0.92));
    ctx.drawImage(img, 0, 0, sw, sh, 0, 0, w, h);
    var data = ctx.getImageData(0, 0, w, h).data;
    var gray = new Float32Array(w * h);
    for (var i = 0; i < w * h; i++) {
      var p = i * 4;
      gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }
    var bits = '';
    for (var r = 0; r < 8; r++) {
      var rowOff = r * w;
      for (var c = 0; c < 8; c++) bits += gray[rowOff + c] > gray[rowOff + c + 1] ? '1' : '0';
    }
    for (var r2 = 0; r2 < 8; r2++) {
      for (var c2 = 0; c2 < 8; c2++) bits += gray[r2 * w + c2] > gray[(r2 + 1) * w + c2] ? '1' : '0';
    }
    return bits;
  }

  function hammingDistance(b1, b2) {
    if (!b1 || !b2 || b1.length !== b2.length) return 128;
    var d = 0;
    for (var i = 0; i < b1.length; i++) if (b1[i] !== b2[i]) d++;
    return d;
  }

  function extractDhashFromFileObj(f) {
    if (!f) return '';
    if (f.dhash && f.dhash.length === 128) return f.dhash;
    var desc = String(f.description || '');
    var m = desc.match(/dhash:([01]{128})/);
    return m ? m[1] : '';
  }

  function findDuplicateMatch(dhash, seenList) {
    if (!dhash || !Array.isArray(seenList)) return null;
    for (var i = 0; i < seenList.length; i++) {
      var ref = seenList[i];
      if (ref.dhash && hammingDistance(dhash, ref.dhash) <= UMBRAL_DUPLICADO_LOCAL) {
        return ref.name || 'foto existente';
      }
    }
    return null;
  }

  function compressImageElement(img) {
    var MAX_SIDE = 1600;
    var QUALITY = 0.80;
    var w = img.naturalWidth || img.width || 1200;
    var h = img.naturalHeight || img.height || 900;
    if (w > MAX_SIDE || h > MAX_SIDE) {
      if (w >= h) {
        h = Math.round((h * MAX_SIDE) / w);
        w = MAX_SIDE;
      } else {
        w = Math.round((w * MAX_SIDE) / h);
        h = MAX_SIDE;
      }
    }
    var canvas = document.createElement('canvas');
    canvas.width = Math.max(1, w);
    canvas.height = Math.max(1, h);
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    var dataUrl = canvas.toDataURL('image/jpeg', QUALITY);
    return dataUrl.replace(/^data:[^;]+;base64,/, '');
  }

  /* ---------- 3. Listado, Filtros estilo Fotos IA y Subida anti-duplicados ---------- */
  function setEvStatus(msg, isErr) {
    var st = el('ev-status');
    if (!st) return;
    st.textContent = msg || '';
    st.style.color = isErr ? 'var(--red)' : 'var(--ink-2)';
  }

  function renderEvSummaryChips() {
    var host = el('ev-summary-chips');
    if (!host) return;
    var totalDrive = evState.files.length;
    var totalDups = evState.duplicates.length;
    var totalAll = totalDrive + totalDups;

    if (!totalAll) {
      host.innerHTML = '';
      return;
    }

    var tabs = [
      ['ALL', 'Todas', totalAll, ''],
      ['DRIVE', 'En Drive (únicas)', totalDrive, 'fia-chip-blue'],
      ['DUPS', 'Repetidas (no guardadas)', totalDups, 'fia-chip-muted']
    ];

    host.innerHTML = tabs.map(function (t) {
      var active = evState.filterView === t[0] ? ' on' : '';
      return '<button type="button" class="fia-chip ' + t[3] + active + '" data-ev-filter="' + t[0] + '">' +
        esc(t[1]) + ' <b>' + t[2] + '</b></button>';
    }).join('');
  }

  function renderEvidenciasGallery() {
    var grid = el('ev-gallery-grid');
    var cntBadge = el('drawer-ev-cnt');
    var folderBox = el('ev-folder-actions');
    if (cntBadge) {
      cntBadge.textContent = String(evState.files.length);
      cntBadge.classList.toggle('hidden', evState.files.length === 0);
    }

    if (folderBox) {
      var isProv = !!(typeof currentAccount !== 'undefined' && currentAccount && currentAccount.isProvider);
      if (!isProv && (evState.folderUrl || evState.files.length)) {
        folderBox.classList.remove('hidden');
        var btns = [];
        if (evState.files.length) {
          btns.push('<button type="button" class="btn btn-primary btn-xs" data-ev-action="open-fia">Usar en Fotos IA</button>');
        }
        if (evState.folderUrl) {
          btns.push('<a href="' + esc(evState.folderUrl) + '" target="_blank" rel="noopener noreferrer" class="btn btn-line btn-xs"><i class="fa-solid fa-folder-open"></i> Abrir carpeta en Drive</a>');
          if (typeof can === 'function' && can('links.add')) {
            btns.push('<button type="button" class="btn btn-line btn-xs" data-ev-action="link-exp"><i class="fa-solid fa-plus"></i> Guardar en Expediente</button>');
          }
        }
        folderBox.innerHTML = btns.join('');
      } else {
        folderBox.classList.add('hidden');
        folderBox.innerHTML = '';
      }
    }

    renderEvSummaryChips();

    if (!grid) return;
    if (evState.loading) {
      grid.innerHTML = '<div class="ev-empty">Consultando fotos de esta asignación en Google Drive…</div>';
      return;
    }

    var cards = [];
    if (evState.filterView === 'ALL' || evState.filterView === 'DRIVE') {
      evState.files.forEach(function (f, i) {
        var dateStr = '';
        if (f.createdAt) {
          try {
            dateStr = new Date(f.createdAt).toLocaleString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
          } catch (e) {}
        }
        var thumb = f.localPreview || f.thumbUrl || '';
        cards.push(
          '<article class="ev-photo-card ev-card-drive" data-ev-open="' + i + '" role="button" tabindex="0">' +
            '<div class="ev-thumb-wrap">' +
              (thumb ? '<img src="' + esc(thumb) + '" alt="' + esc(f.name || 'Foto') + '" loading="lazy">' : '<div class="ev-no-thumb"><i class="fa-solid fa-images"></i></div>') +
              '<span class="ev-badge ev-badge-drive">En Drive</span>' +
            '</div>' +
            '<div class="ev-meta">' +
              '<strong title="' + esc(f.name || '') + '">' + esc(f.name || ('Foto ' + (i + 1))) + '</strong>' +
              '<small>' + esc(dateStr || 'Guardada en carpeta') + '</small>' +
            '</div>' +
          '</article>'
        );
      });
    }

    if (evState.filterView === 'ALL' || evState.filterView === 'DUPS') {
      evState.duplicates.forEach(function (d, idx) {
        cards.push(
          '<article class="ev-photo-card ev-card-dup" data-ev-dup="' + idx + '">' +
            '<div class="ev-thumb-wrap">' +
              (d.thumbUrl ? '<img src="' + esc(d.thumbUrl) + '" alt="' + esc(d.name || 'Repetida') + '" loading="lazy">' : '<div class="ev-no-thumb"><i class="fa-solid fa-images"></i></div>') +
              '<span class="ev-badge ev-badge-dup">Repetida · Omitida</span>' +
            '</div>' +
            '<div class="ev-meta">' +
              '<strong title="' + esc(d.name || '') + '">' + esc(d.name || 'Foto duplicada') + '</strong>' +
              '<small>Idéntica a ' + esc(d.dupOf || 'otra foto') + ' (no subida)</small>' +
            '</div>' +
          '</article>'
        );
      });
    }

    if (!cards.length) {
      grid.innerHTML = evState.filterView === 'DUPS'
        ? '<div class="ev-empty">No se detectaron fotos repetidas en esta sesión.</div>'
        : '<div class="ev-empty">Aún no hay fotos cargadas. Toca <b>Subir todas las fotos</b> para guardar tu lote en Drive (las repetidas se omiten automáticamente).</div>';
      return;
    }

    grid.innerHTML = cards.join('');
  }

  function clearDuplicateUrls() {
    evState.duplicates.forEach(function (d) {
      if (d.thumbUrl && d.thumbUrl.indexOf('blob:') === 0) {
        try { URL.revokeObjectURL(d.thumbUrl); } catch (_) {}
      }
    });
    evState.duplicates = [];
  }

  window.initEvidenciasForDrawer = function (u) {
    if (!u) return;
    var changedUda = evState.udaCode !== u.uda;
    evState.udaCode = u.uda;
    evState.udaObj = u;
    if (changedUda) {
      clearDuplicateUrls();
      evState.files = [];
      evState.filterView = 'ALL';
      evState.folderUrl = '';
      evState.folderName = '';
      setEvStatus('');
    }
    renderEvidenciasGallery();
  };

  async function fetchDriveFilesForUda(udaCode) {
    var res = await api('provider-photos-list', { uda: udaCode });
    if (res.notConfigured) return res;
    var list = Array.isArray(res.files) ? res.files : [];
    list.forEach(function (f) {
      f.dhash = extractDhashFromFileObj(f);
    });
    return {
      ok: true,
      files: list,
      folderUrl: res.folderUrl || '',
      folderName: res.folderName || ''
    };
  }

  window.loadEvidenciasForCurrentUda = async function (silent) {
    if (!evState.udaCode || evState.loading) return;
    evState.loading = true;
    if (!silent) renderEvidenciasGallery();
    try {
      var res = await fetchDriveFilesForUda(evState.udaCode);
      evState.loading = false;
      if (res.notConfigured) {
        setEvStatus(res.error || 'Almacenamiento en Google Drive pendiente de configurar.', false);
        renderEvidenciasGallery();
        return;
      }
      evState.files = res.files;
      evState.folderUrl = res.folderUrl || '';
      evState.folderName = res.folderName || '';
      if (!silent) setEvStatus(evState.files.length ? (evState.files.length + ' foto(s) únicas en la carpeta de esta asignación.') : '');
      renderEvidenciasGallery();
    } catch (e) {
      evState.loading = false;
      setEvStatus(e.message || 'No se pudieron consultar las fotos.', true);
      renderEvidenciasGallery();
    }
  };

  window.onEvidenciaFilesSelected = async function (event) {
    var input = event.target;
    var rawFiles = Array.from(input.files || []).filter(function (f) {
      return /^image\//i.test(f.type) || /\.(jpe?g|png|webp|heic)$/i.test(f.name || '');
    });
    if (!rawFiles.length) return;
    if (!evState.udaCode || evState.uploading) {
      input.value = '';
      return;
    }

    var progWrap = el('ev-progress-wrap');
    var progBar = el('ev-progress-bar');
    var progTxt = el('ev-progress-text');

    evState.uploading = true;
    setEvStatus('Analizando huellas visuales para detectar repetidas…', false);
    if (progWrap) progWrap.classList.remove('hidden');
    if (progBar) progBar.style.width = '4%';
    if (progTxt) progTxt.textContent = 'Analizando ' + rawFiles.length + ' foto(s)…';

    // Asegurar que tenemos la lista más reciente de Drive antes de filtrar
    try {
      var latest = await fetchDriveFilesForUda(evState.udaCode);
      if (latest.ok) {
        evState.files = latest.files;
        evState.folderUrl = latest.folderUrl || evState.folderUrl;
        evState.folderName = latest.folderName || evState.folderName;
      }
    } catch (_) {}

    var seenList = evState.files.map(function (f) {
      return { dhash: extractDhashFromFileObj(f), name: f.name || 'Drive' };
    });

    var toUpload = [];
    var dupCount = 0;

    for (var i = 0; i < rawFiles.length; i++) {
      var f = rawFiles[i];
      try {
        var img = await loadImageElement(f);
        var dh = computeDhashFromImage(img);
        var dupOf = findDuplicateMatch(dh, seenList);
        if (dupOf) {
          dupCount++;
          evState.duplicates.unshift({
            name: f.name || ('foto_' + (i + 1)),
            dupOf: dupOf,
            dhash: dh,
            thumbUrl: URL.createObjectURL(f)
          });
        } else {
          var b64 = compressImageElement(img);
          seenList.push({ dhash: dh, name: f.name || ('foto_' + (i + 1)) });
          toUpload.push({
            origName: String(f.name || ('foto_' + (i + 1))).slice(0, 120),
            dhash: dh,
            b64: b64
          });
        }
      } catch (err) {
        // Ignorar imagen ilegible
      }
      if (progBar) progBar.style.width = Math.round(((i + 1) / rawFiles.length) * 35) + '%';
      if (progTxt) progTxt.textContent = 'Revisando repetidas: ' + (i + 1) + ' de ' + rawFiles.length + '…';
    }

    renderEvidenciasGallery();

    var okCount = 0;
    var serverDupCount = 0;
    var lastErr = '';
    var stopAll = false;
    var doneCount = 0;
    var total = toUpload.length;

    if (total > 0) {
      var cursor = 0;
      var CONCURRENCY = 3;

      async function worker() {
        while (!stopAll) {
          var idx = cursor++;
          if (idx >= total) break;
          var item = toUpload[idx];
          try {
            var upRes = await api('provider-photo-upload', {
              uda: evState.udaCode,
              origName: item.origName,
              dhash: item.dhash,
              data: item.b64
            });
            if (upRes.notConfigured) {
              lastErr = upRes.error || 'Falta configurar Google Drive.';
              stopAll = true;
              break;
            }
            if (upRes.duplicate) {
              serverDupCount++;
              evState.duplicates.unshift({
                name: item.origName,
                dupOf: (upRes.file && upRes.file.name) || 'foto en Drive',
                dhash: item.dhash,
                thumbUrl: 'data:image/jpeg;base64,' + item.b64
              });
            } else if (upRes.file) {
              upRes.file.dhash = item.dhash;
              upRes.file.localPreview = 'data:image/jpeg;base64,' + item.b64;
              evState.files.unshift(upRes.file);
              okCount++;
            }
            if (upRes.folderUrl) evState.folderUrl = upRes.folderUrl;
            if (upRes.folderName) evState.folderName = upRes.folderName;
          } catch (err) {
            lastErr = err.message || 'Error al subir fotografía.';
          } finally {
            doneCount++;
            var pct = 35 + Math.round((doneCount / total) * 65);
            if (progBar) progBar.style.width = pct + '%';
            if (progTxt) progTxt.textContent = 'Subiendo ' + doneCount + ' de ' + total + ' foto(s) únicas a Drive…';
            renderEvidenciasGallery();
          }
        }
      }

      var workers = [];
      for (var w = 0; w < Math.min(CONCURRENCY, total); w++) workers.push(worker());
      await Promise.all(workers);
    }

    if (progBar) progBar.style.width = '100%';
    setTimeout(function () {
      if (progWrap) progWrap.classList.add('hidden');
      if (progBar) progBar.style.width = '0%';
    }, 700);

    evState.uploading = false;
    input.value = '';
    renderEvidenciasGallery();

    var totalSkipped = dupCount + serverDupCount;
    if (okCount > 0 && !lastErr) {
      setEvStatus(
        'Listo: ' + okCount + ' foto(s) guardada(s) en Drive' +
        (totalSkipped ? (' · ' + totalSkipped + ' repetida(s) omitida(s)') : '') + '.',
        false
      );
    } else if (okCount === 0 && totalSkipped > 0 && !lastErr) {
      setEvStatus('Todas las fotos seleccionadas (' + totalSkipped + ') ya existían o estaban repetidas; no se subió ningún duplicado.', false);
    } else if (okCount > 0 && lastErr) {
      setEvStatus('Se subieron ' + okCount + ' de ' + total + ' foto(s). Aviso: ' + lastErr, true);
    } else {
      setEvStatus(lastErr || 'No se pudieron subir las fotografías.', true);
    }
  };

  window.linkEvidenciaFolderToExpediente = function () {
    if (!evState.folderUrl) return;
    var urlIn = el('doc-url');
    if (!urlIn || typeof addWorkDocument !== 'function') return;
    urlIn.value = evState.folderUrl;
    addWorkDocument();
    switchDrawerTab('tab-fechas');
    var expSec = el('work-expediente');
    if (expSec) expSec.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  window.openEvidenciaLightbox = function (idx) {
    var f = evState.files[idx];
    if (!f) return;
    var modal = el('evLightboxModal');
    var img = el('ev-lb-img');
    var cap = el('ev-lb-caption');
    var extLink = el('ev-lb-open-drive');
    if (!modal || !img) return;
    img.src = f.localPreview || (f.id ? ('https://drive.google.com/thumbnail?id=' + encodeURIComponent(f.id) + '&sz=w1600') : f.thumbUrl || '');
    if (cap) cap.textContent = (f.name || f.description || '');
    var isProv = !!(typeof currentAccount !== 'undefined' && currentAccount && currentAccount.isProvider);
    if (extLink) {
      if (!isProv && f.url) {
        extLink.href = f.url;
        extLink.classList.remove('hidden');
      } else {
        extLink.classList.add('hidden');
      }
    }
    modal.classList.add('open');
  };

  window.closeEvidenciaLightbox = function () {
    var modal = el('evLightboxModal');
    if (modal) modal.classList.remove('open');
  };

  /* ---------- API compartida para vínculo bidireccional con Fotos IA ---------- */
  window.EvidenciasDrive = {
    listForUda: fetchDriveFilesForUda,
    uploadUniqueFromFotosIa: async function (udaCode, uniquePhotos, onStatus) {
      if (!udaCode || !Array.isArray(uniquePhotos) || !uniquePhotos.length) return { uploaded: 0, skipped: 0 };
      var existing = [];
      try {
        var res = await fetchDriveFilesForUda(udaCode);
        if (res.notConfigured) return { uploaded: 0, skipped: 0, notConfigured: true };
        if (res.ok) {
          existing = res.files;
          if (evState.udaCode === udaCode) {
            evState.files = res.files;
            evState.folderUrl = res.folderUrl || evState.folderUrl;
            evState.folderName = res.folderName || evState.folderName;
          }
        }
      } catch (_) {
        return { uploaded: 0, skipped: 0, error: true };
      }

      var seenList = existing.map(function (f) {
        return { dhash: extractDhashFromFileObj(f), name: f.name || 'Drive' };
      });

      var queue = [];
      var skipped = 0;
      for (var i = 0; i < uniquePhotos.length; i++) {
        var p = uniquePhotos[i];
        if (!p || !p.file || p.omitLocal) continue;
        var dh = p.dhash || '';
        if (dh && findDuplicateMatch(dh, seenList)) {
          skipped++;
          continue;
        }
        seenList.push({ dhash: dh, name: p.name });
        queue.push(p);
      }

      if (!queue.length) {
        if (typeof onStatus === 'function' && skipped) {
          onStatus('Carpeta Drive al día (' + skipped + ' foto(s) ya respaldadas).');
        }
        return { uploaded: 0, skipped: skipped };
      }

      if (typeof onStatus === 'function') {
        onStatus('Respaldando ' + queue.length + ' foto(s) nueva(s) en carpeta Drive…');
      }

      var uploaded = 0;
      for (var j = 0; j < queue.length; j++) {
        var item = queue[j];
        try {
          var img = await loadImageElement(item.file);
          var dhUse = item.dhash || computeDhashFromImage(img);
          var b64 = compressImageElement(img);
          var upRes = await api('provider-photo-upload', {
            uda: udaCode,
            origName: String(item.name || ('foto_' + (j + 1))).slice(0, 120),
            dhash: dhUse,
            data: b64
          });
          if (upRes.ok && !upRes.duplicate && upRes.file) {
            upRes.file.dhash = dhUse;
            upRes.file.localPreview = 'data:image/jpeg;base64,' + b64;
            if (evState.udaCode === udaCode) {
              evState.files.unshift(upRes.file);
              if (upRes.folderUrl) evState.folderUrl = upRes.folderUrl;
              if (upRes.folderName) evState.folderName = upRes.folderName;
            }
            uploaded++;
          } else if (upRes.duplicate) {
            skipped++;
          }
        } catch (_) {}
      }

      if (evState.udaCode === udaCode) renderEvidenciasGallery();
      if (typeof onStatus === 'function') {
        onStatus(
          'Drive sincronizado: ' + uploaded + ' foto(s) guardada(s)' +
          (skipped ? (' · ' + skipped + ' ya existían') : '') + '.'
        );
      }
      return { uploaded: uploaded, skipped: skipped };
    }
  };

  /* ---------- Delegación de eventos (compatible 100% con DOMPurify) ---------- */
  document.addEventListener('click', function (ev) {
    var chip = ev.target.closest('[data-ev-filter]');
    if (chip) {
      evState.filterView = chip.getAttribute('data-ev-filter') || 'ALL';
      renderEvidenciasGallery();
      return;
    }
    var openCard = ev.target.closest('[data-ev-open]');
    if (openCard) {
      var idx = parseInt(openCard.getAttribute('data-ev-open'), 10);
      if (!isNaN(idx)) window.openEvidenciaLightbox(idx);
      return;
    }
    var actEl = ev.target.closest('[data-ev-action]');
    if (actEl) {
      var act = actEl.getAttribute('data-ev-action');
      if (act === 'go-evidencias' && typeof switchDrawerTab === 'function') {
        switchDrawerTab('tab-evidencias');
      } else if (act === 'link-exp') {
        window.linkEvidenciaFolderToExpediente();
      } else if (act === 'open-fia') {
        if (typeof switchDrawerTab === 'function') switchDrawerTab('tab-fotos-ia');
        if (typeof window.loadFiaPhotosFromDrive === 'function') {
          setTimeout(function () { window.loadFiaPhotosFromDrive(); }, 120);
        }
      }
    }
  });

  /* ---------- 4. Configuración del Puente Google Drive en Ajustes (Admin) ---------- */
  window.loadAdminDriveSettings = async function () {
    var box = el('admin-drive-block');
    if (!box) return;
    var admin = typeof isAdmin === 'function' && isAdmin();
    box.classList.toggle('hidden', !admin);
    if (!admin) return;
    var st = el('drive-cfg-status');
    try {
      var res = await api('admin-drive-config', { subAction: 'get' });
      var urlIn = el('drive-webhook-url');
      var secIn = el('drive-webhook-secret');
      if (urlIn) urlIn.value = res.driveWebhookUrl || '';
      if (secIn) {
        secIn.value = '';
        secIn.placeholder = res.driveWebhookSecretSet ? 'Clave guardada en servidor (deja vacío para conservarla)' : 'Se generará automáticamente o escribe una clave';
      }
      if (st) {
        st.textContent = res.driveConfigured
          ? 'Puente activo y configurado en el servidor.'
          : 'Usando puente de Google Drive configurado en Vercel (GDRIVE_WEBHOOK_URL).';
      }
    } catch (e) {
      if (st) st.textContent = e.message || '';
    }
  };

  window.saveAndTestAdminDriveConfig = async function () {
    var urlIn = el('drive-webhook-url');
    var secIn = el('drive-webhook-secret');
    var st = el('drive-cfg-status');
    var btn = el('btn-save-drive-cfg');
    if (!urlIn || !st) return;
    if (btn) btn.disabled = true;
    st.textContent = 'Guardando y probando conexión con Google Drive…';
    try {
      var res = await api('admin-drive-config', {
        subAction: urlIn.value.trim() ? 'test' : 'save',
        driveWebhookUrl: urlIn.value.trim(),
        driveWebhookSecret: secIn ? secIn.value.trim() : ''
      });
      if (secIn) {
        secIn.value = '';
        secIn.placeholder = res.driveWebhookSecretSet ? 'Clave guardada en servidor (deja vacío para conservarla)' : 'Clave secreta';
      }
      st.textContent = res.tested
        ? ('Conectado correctamente con Google Drive (' + (res.folderName || 'Carpeta raíz') + ').')
        : (res.driveConfigured ? 'Configuración guardada.' : 'Puente desconectado.');
    } catch (e) {
      st.textContent = e.message || 'No se pudo conectar con Google Apps Script.';
    } finally {
      if (btn) btn.disabled = false;
    }
  };


  /* ---------- 5. Arrastrar y soltar fotos en toda la pestaña Fotos sitio ---------- */
  function initEvidenciasDragDrop() {
    var pane = el('tab-evidencias');
    if (!pane || pane.__evDndBound) return;
    pane.__evDndBound = true;
    var depth = 0;

    pane.addEventListener('dragenter', function (e) {
      if (!e.dataTransfer || Array.from(e.dataTransfer.types || []).indexOf('Files') === -1) return;
      e.preventDefault();
      depth++;
      pane.classList.add('is-ev-dragover');
    });

    pane.addEventListener('dragover', function (e) {
      if (!e.dataTransfer || Array.from(e.dataTransfer.types || []).indexOf('Files') === -1) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });

    pane.addEventListener('dragleave', function (e) {
      if (!e.dataTransfer || Array.from(e.dataTransfer.types || []).indexOf('Files') === -1) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) pane.classList.remove('is-ev-dragover');
    });

    pane.addEventListener('drop', function (e) {
      if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
      e.preventDefault();
      depth = 0;
      pane.classList.remove('is-ev-dragover');
      var files = Array.from(e.dataTransfer.files);
      window.onEvidenciaFilesSelected({ target: { files: files, value: '' } });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initEvidenciasDragDrop);
  } else {
    initEvidenciasDragDrop();
  }
})();
