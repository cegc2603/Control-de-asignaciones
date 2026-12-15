/* ============================================================================
   MÓDULO MANTO — Generador de Reportes de Mantenimiento Preventivo (It's Maid)
   - 100% independiente de BBVA (usa su propia API Key GEMINI_API_KEY_MANTO)
   - Plantilla fija integrada: /brand/plantilla_manto.pptx (4 diapositivas base)
   - Filtro local dHash (0 tokens) + orden cronológico EXIF + caché persistente
   - Editor interactivo de equipos y observaciones + Regenerar PPTX (Sin IA)
   - Carpeta destino persistente (File System Access API + IndexedDB)
   ============================================================================ */
(function () {
  'use strict';

  var MANTO_TPL_URL = '/brand/plantilla_manto.pptx';
  var CACHE_PREFIX = 'itsmaid_manto_cache_v1:';
  var EQUIPOS_PREFIX = 'itsmaid_manto_equipos_v1:';
  var KEY_STORAGE = 'itsmaid_manto_temp_key';
  var FS_DB_NAME = 'itsmaid_manto_fs_v1';
  var FS_STORE = 'dir_handles';

  var INCH_EMU = 914400;
  var UMBRAL_DHASH = 8;
  var PAUSA_LOTES_MS = 4500;
  var MAX_REINTENTOS = 4;

  // Coordenadas exactas del recuadro blanco en plantilla.pptx (pulgadas)
  var ZONA_FOTOS = {
    izq: 0.98,
    top: 2.58,
    ancho_total: 6.22,
    alto_max: 3.30,
    espacio: 0.14
  };

  var state = {
    initialized: false,
    running: false,
    abortRequested: false,
    tplBuffer: null,
    photos: [],       // { id, file, name, fingerprint, dhash, ts, width, height, thumbUrl, omitLocal, dupOf }
    equipos: [],      // [{ equipo, fotos_antes[], obs_antes[{titulo,detalle}], fotos_despues[], obs_despues[{titulo,detalle}] }]
    exportDirHandle: null,
    readyDirHandle: null
  };

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return typeof escapeText === 'function'
      ? escapeText(String(s == null ? '' : s))
      : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
  }
  function xmlEsc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function parseXml(xmlStr) { return new DOMParser().parseFromString(xmlStr, 'application/xml'); }

  function sanitizeFilenamePart(str) {
    return String(str || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function getProjectName() {
    var inp = el('manto-cliente');
    var v = inp ? inp.value.trim() : '';
    return v || 'Mantenimiento_Preventivo';
  }

  function getProjectKey() {
    return sanitizeFilenamePart(getProjectName()).toLowerCase().replace(/\s+/g, '_') || 'default';
  }

  function getFormattedServiceDate() {
    var inp = el('manto-fecha');
    var v = inp ? inp.value.trim() : '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
      var p = v.split('-');
      return p[2] + ' / ' + p[1] + ' / ' + p[0];
    }
    var now = new Date();
    return String(now.getDate()).padStart(2, '0') + ' / ' + String(now.getMonth() + 1).padStart(2, '0') + ' / ' + now.getFullYear();
  }

  function getConfig() {
    var modelo = (el('manto-modelo') || {}).value || 'gemini-3.5-flash-lite';
    var maxFotos = parseInt((el('manto-max-fotos') || {}).value, 10) || 2;
    var lote = parseInt((el('manto-lote') || {}).value, 10) || 15;
    return { modelo: modelo, maxFotos: Math.max(1, Math.min(4, maxFotos)), lote: Math.max(5, Math.min(20, lote)) };
  }

  function getTempApiKey() {
    var inp = el('manto-api-key');
    if (inp && inp.value.trim()) {
      try { sessionStorage.setItem(KEY_STORAGE, inp.value.trim()); } catch (e) {}
      return inp.value.trim();
    }
    try { return sessionStorage.getItem(KEY_STORAGE) || ''; } catch (e) { return ''; }
  }

  /* ---------- UI Helpers ---------- */
  function setStatus(msg, isError) {
    var box = el('manto-status');
    if (!box) return;
    box.textContent = msg || '';
    box.style.color = isError ? 'var(--red)' : 'var(--ink-2)';
  }

  function setProgress(pct, label) {
    var wrap = el('manto-progress-wrap');
    var bar = el('manto-progress-bar');
    var txt = el('manto-progress-text');
    if (!wrap || !bar || !txt) return;
    if (pct === null) { wrap.classList.add('hidden'); return; }
    wrap.classList.remove('hidden');
    bar.style.width = Math.max(2, Math.min(100, Math.round(pct))) + '%';
    txt.textContent = label || '';
  }

  function appendLog(msg) {
    var box = el('manto-log');
    if (!box) return;
    var ts = new Date().toLocaleTimeString('es-MX', { hour12: false });
    box.textContent += '[' + ts + '] ' + msg + '\n';
    box.scrollTop = box.scrollHeight;
  }

  /* ---------- Caché local independiente por proyecto ---------- */
  function loadPhotoCache() {
    try { return JSON.parse(localStorage.getItem(CACHE_PREFIX + getProjectKey()) || '{}') || {}; }
    catch (e) { return {}; }
  }
  function savePhotoCache(obj) {
    try { localStorage.setItem(CACHE_PREFIX + getProjectKey(), JSON.stringify(obj)); } catch (e) {}
    updateCacheBadge();
  }
  function loadSavedEquipos() {
    try {
      var arr = JSON.parse(localStorage.getItem(EQUIPOS_PREFIX + getProjectKey()) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function saveEquipos(list) {
    try { localStorage.setItem(EQUIPOS_PREFIX + getProjectKey(), JSON.stringify(list || [])); } catch (e) {}
    updateCacheBadge();
  }

  function updateCacheBadge() {
    var pill = el('manto-cache-pill');
    if (!pill) return;
    var nPhotos = Object.keys(loadPhotoCache()).length;
    var nEq = state.equipos.length || loadSavedEquipos().length;
    pill.textContent = nPhotos + ' fotos en caché' + (nEq ? (' · ' + nEq + ' equipos') : '');
  }

  function updateButtons() {
    var btnRun = el('btn-manto-run');
    var btnStop = el('btn-manto-stop');
    var btnRegen = el('btn-manto-regen');
    var hasUnique = state.photos.some(function (p) { return !p.omitLocal; });
    if (btnRun) btnRun.disabled = state.running || !hasUnique;
    if (btnStop) btnStop.classList.toggle('hidden', !state.running);
    if (btnRegen) btnRegen.disabled = state.running || !hasUnique || !state.equipos.length;
  }

  /* ---------- Carpeta destino persistente (IndexedDB + File System Access API) ---------- */
  function openFsDb() {
    return new Promise(function (resolve, reject) {
      if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB no disponible'));
      var req = indexedDB.open(FS_DB_NAME, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(FS_STORE)) db.createObjectStore(FS_STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('Error IndexedDB')); };
    });
  }

  async function saveDirHandle(handle) {
    try {
      var db = await openFsDb();
      await new Promise(function (resolve, reject) {
        var tx = db.transaction(FS_STORE, 'readwrite');
        var st = tx.objectStore(FS_STORE);
        if (handle) st.put(handle, 'manto_default');
        else st.delete('manto_default');
        tx.oncomplete = resolve;
        tx.onerror = function () { reject(tx.error); };
      });
      db.close();
    } catch (e) {}
  }

  async function loadDirHandle() {
    try {
      var db = await openFsDb();
      var h = await new Promise(function (resolve) {
        var tx = db.transaction(FS_STORE, 'readonly');
        var req = tx.objectStore(FS_STORE).get('manto_default');
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      });
      db.close();
      return h;
    } catch (e) { return null; }
  }

  function renderDirBadge() {
    var lbl = el('manto-dir-label');
    var btn = el('btn-manto-dir');
    var clr = el('btn-manto-dir-clear');
    if (!lbl || !btn) return;
    if (state.exportDirHandle && state.exportDirHandle.name) {
      lbl.textContent = state.exportDirHandle.name;
      btn.classList.add('has-dir');
      if (clr) clr.classList.remove('hidden');
    } else {
      lbl.textContent = 'Carpeta destino';
      btn.classList.remove('has-dir');
      if (clr) clr.classList.add('hidden');
    }
  }

  async function prepareDirAccess() {
    state.readyDirHandle = null;
    if (!state.exportDirHandle) return null;
    try {
      var perm = await state.exportDirHandle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') perm = await state.exportDirHandle.requestPermission({ mode: 'readwrite' });
      if (perm === 'granted') { state.readyDirHandle = state.exportDirHandle; return state.exportDirHandle; }
    } catch (e) {}
    return null;
  }

  window.pickMantoExportFolder = async function () {
    if (typeof window.showDirectoryPicker !== 'function') {
      return setStatus('Tu navegador no permite fijar carpeta directa (usa Chrome o Edge en PC). Se usará la descarga normal.', true);
    }
    try {
      var h = await window.showDirectoryPicker({ mode: 'readwrite' });
      if (!h) return;
      state.exportDirHandle = h;
      state.readyDirHandle = h;
      await saveDirHandle(h);
      renderDirBadge();
      setStatus('Carpeta destino de Manto guardada: "' + h.name + '".');
    } catch (err) {
      if (err && err.name !== 'AbortError') setStatus('No se pudo elegir la carpeta: ' + (err.message || err), true);
    }
  };

  window.clearMantoExportFolder = async function () {
    state.exportDirHandle = null;
    state.readyDirHandle = null;
    await saveDirHandle(null);
    renderDirBadge();
    setStatus('Carpeta destino quitada. Los reportes se descargarán normalmente.');
  };

  function downloadBlobFallback(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a);
    a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2500);
  }

  async function saveMantoBlob(blob, filename) {
    var dir = state.readyDirHandle || state.exportDirHandle;
    if (dir) {
      try {
        var perm = await dir.queryPermission({ mode: 'readwrite' });
        if (perm === 'granted') {
          var fh = await dir.getFileHandle(filename, { create: true });
          var w = await fh.createWritable();
          await w.write(blob);
          await w.close();
          return filename + ' (guardado en "' + dir.name + '")';
        }
      } catch (e) {
        downloadBlobFallback(blob, filename);
        return filename + ' (archivo en uso en "' + dir.name + '"; enviado a Descargas)';
      }
    }
    downloadBlobFallback(blob, filename);
    return filename;
  }

  /* ---------- Imagen, EXIF, SHA-256 y dHash local ---------- */
  function readJpegExifTimestamp(arrayBuffer) {
    try {
      var view = new DataView(arrayBuffer);
      if (view.byteLength < 12 || view.getUint16(0, false) !== 0xFFD8) return 0;
      var offset = 2;
      while (offset + 4 < view.byteLength) {
        var marker = view.getUint16(offset, false);
        offset += 2;
        if (marker === 0xFFE1) {
          if (view.getUint32(offset + 2, false) !== 0x45786966) return 0;
          var tiff = offset + 8;
          var little = view.getUint16(tiff, false) === 0x4949;
          var ifd0 = tiff + view.getUint32(tiff + 4, little);
          var parseDateStr = function (pos, count) {
            if (pos + count > view.byteLength) return 0;
            var s = '';
            for (var k = 0; k < Math.min(count, 19); k++) s += String.fromCharCode(view.getUint8(pos + k));
            var m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(s);
            if (!m) return 0;
            return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
          };
          var scanIfd = function (ifdPos) {
            if (ifdPos + 2 > view.byteLength) return { ts: 0, exifPtr: 0 };
            var entries = view.getUint16(ifdPos, little);
            var ts = 0, exifPtr = 0;
            for (var i = 0; i < entries; i++) {
              var ePos = ifdPos + 2 + i * 12;
              if (ePos + 12 > view.byteLength) break;
              var tag = view.getUint16(ePos, little);
              var count = view.getUint32(ePos + 4, little);
              var valOff = view.getUint32(ePos + 8, little);
              if (tag === 0x8769) exifPtr = tiff + valOff;
              else if (tag === 0x9003 || tag === 0x9004 || tag === 0x0132) {
                var parsed = parseDateStr(tiff + valOff, count);
                if (parsed && (!ts || tag === 0x9003)) ts = parsed;
              }
            }
            return { ts: ts, exifPtr: exifPtr };
          };
          var r0 = scanIfd(ifd0);
          if (r0.exifPtr) {
            var rEx = scanIfd(r0.exifPtr);
            if (rEx.ts) return rEx.ts;
          }
          return r0.ts;
        } else if ((marker & 0xFF00) !== 0xFF00) {
          break;
        } else {
          offset += view.getUint16(offset, false);
        }
      }
    } catch (e) {}
    return 0;
  }

  async function computeFingerprintAndExif(file) {
    var buf = await file.arrayBuffer();
    var hashBuf = await crypto.subtle.digest('SHA-256', buf);
    var hex = Array.from(new Uint8Array(hashBuf)).slice(0, 16).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    var exifTs = readJpegExifTimestamp(buf);
    return { fp: file.size + '_' + hex, ts: exifTs || file.lastModified || 0 };
  }

  function loadImageElement(source) {
    return new Promise(function (resolve, reject) {
      var url = source instanceof Blob ? URL.createObjectURL(source) : source;
      var img = new Image();
      img.onload = function () {
        if (source instanceof Blob) URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = function () {
        if (source instanceof Blob) URL.revokeObjectURL(url);
        reject(new Error('No se pudo leer la imagen.'));
      };
      img.src = url;
    });
  }

  function computeDhash64(img) {
    var w = 9, h = 8;
    var canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    var data = ctx.getImageData(0, 0, w, h).data;
    var gray = new Float32Array(w * h);
    for (var i = 0; i < w * h; i++) {
      var p = i * 4;
      gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }
    var bits = '';
    for (var r = 0; r < h; r++) {
      var off = r * w;
      for (var c = 0; c < 8; c++) bits += gray[off + c] > gray[off + c + 1] ? '1' : '0';
    }
    return bits;
  }

  function hamming(a, b) {
    if (!a || !b || a.length !== b.length) return 64;
    var d = 0;
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
    return d;
  }

  function buildAiJpegBase64(img) {
    var maxSide = 768;
    var w = img.naturalWidth || img.width;
    var h = img.naturalHeight || img.height;
    var scale = Math.min(1, maxSide / Math.max(w, h));
    var tw = Math.max(1, Math.round(w * scale));
    var th = Math.max(1, Math.round(h * scale));
    var canvas = document.createElement('canvas');
    canvas.width = tw; canvas.height = th;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, tw, th);
    ctx.drawImage(img, 0, 0, tw, th);
    return canvas.toDataURL('image/jpeg', 0.76).replace(/^data:image\/jpeg;base64,/, '');
  }

  /* Recorte centrado + esquinas redondeadas transparentes (PNG) idéntico a preparar_foto_estilizada() de Python */
  async function renderRoundedPhotoPng(file, anchoIn, altoIn, radioPx) {
    var dpi = 220;
    var wPx = Math.max(100, Math.round(anchoIn * dpi));
    var hPx = Math.max(100, Math.round(altoIn * dpi));
    var r = Math.min(radioPx || 20, Math.floor(Math.min(wPx, hPx) / 4));

    var img = await loadImageElement(file);
    var iw = img.naturalWidth || img.width;
    var ih = img.naturalHeight || img.height;

    // Cover crop (center 0.5, 0.5)
    var targetRatio = wPx / hPx;
    var srcRatio = iw / ih;
    var sx = 0, sy = 0, sw = iw, sh = ih;
    if (srcRatio > targetRatio) {
      sw = ih * targetRatio;
      sx = (iw - sw) / 2;
    } else {
      sh = iw / targetRatio;
      sy = (ih - sh) / 2;
    }

    var canvas = document.createElement('canvas');
    canvas.width = wPx;
    canvas.height = hPx;
    var ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, wPx, hPx);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(wPx - r, 0);
    ctx.quadraticCurveTo(wPx, 0, wPx, r);
    ctx.lineTo(wPx, hPx - r);
    ctx.quadraticCurveTo(wPx, hPx, wPx - r, hPx);
    ctx.lineTo(r, hPx);
    ctx.quadraticCurveTo(0, hPx, 0, hPx - r);
    ctx.lineTo(0, r);
    ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, wPx, hPx);
    ctx.restore();

    var blob = await new Promise(function (res) { canvas.toBlob(res, 'image/png'); });
    return new Uint8Array(await blob.arrayBuffer());
  }

  /* ---------- Carga de fotos (selección o Drag & Drop de archivos/carpetas) ---------- */
  async function processMantoFiles(rawFiles, appendMode) {
    var files = Array.from(rawFiles || []).filter(function (f) {
      return /\.(jpe?g|png|webp)$/i.test(f.name) || /^image\/(jpeg|png|webp)$/i.test(f.type || '');
    });
    if (!files.length) return;

    setStatus('Ordenando por fecha y filtrando duplicadas locales…');
    setProgress(5, 'Leyendo ' + files.length + ' foto(s)…');

    var seenFp = {};
    var seenHashes = [];
    if (appendMode && state.photos.length) {
      state.photos.forEach(function (p) {
        seenFp[p.fingerprint] = p.name;
        if (!p.omitLocal && p.dhash) seenHashes.push({ hash: p.dhash, name: p.name });
      });
    } else {
      state.photos.forEach(function (p) { if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl); });
      state.photos = [];
    }

    var nuevos = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      try {
        var meta = await computeFingerprintAndExif(f);
        var img = await loadImageElement(f);
        var dh = computeDhash64(img);
        nuevos.push({
          id: 'mp_' + i + '_' + Date.now(),
          file: f,
          name: f.name,
          fingerprint: meta.fp,
          dhash: dh,
          ts: meta.ts,
          width: img.naturalWidth || img.width,
          height: img.naturalHeight || img.height,
          thumbUrl: URL.createObjectURL(f),
          omitLocal: false,
          dupOf: null
        });
      } catch (e) {}
      if (i % 6 === 0 || i === files.length - 1) {
        setProgress(5 + ((i + 1) / files.length) * 90, 'Procesando ' + (i + 1) + ' de ' + files.length + '…');
        await sleep(0);
      }
    }

    // Ordenar cronológicamente antes de filtrar duplicadas (igual que Python)
    var combinadas = state.photos.concat(nuevos);
    combinadas.sort(function (a, b) {
      if (a.ts !== b.ts) return a.ts - b.ts;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });

    seenFp = {};
    seenHashes = [];
    combinadas.forEach(function (p) {
      var dupOf = null;
      if (seenFp[p.fingerprint]) dupOf = seenFp[p.fingerprint];
      else {
        for (var k = 0; k < seenHashes.length; k++) {
          if (hamming(p.dhash, seenHashes[k].hash) <= UMBRAL_DHASH) { dupOf = seenHashes[k].name; break; }
        }
      }
      p.omitLocal = !!dupOf;
      p.dupOf = dupOf;
      if (!dupOf) {
        seenFp[p.fingerprint] = p.name;
        seenHashes.push({ hash: p.dhash, name: p.name });
      }
    });

    state.photos = combinadas;
    setProgress(null);

    var unicas = state.photos.filter(function (p) { return !p.omitLocal; }).length;
    var rep = state.photos.length - unicas;
    var lbl = el('manto-photos-label');
    var sub = el('manto-photos-sub');
    if (lbl) lbl.textContent = state.photos.length + ' fotos cargadas (' + unicas + ' únicas' + (rep ? (', ' + rep + ' duplicadas omitidas') : '') + ')';
    if (sub) sub.textContent = 'Puedes arrastrar más fotos para sumar o pulsar Generar Reporte (IA)';

    // Recuperar equipos previos si existen en caché para este cliente
    if (!state.equipos.length) {
      var savedEq = loadSavedEquipos();
      if (savedEq.length) state.equipos = savedEq;
    }

    appendLog('Cargadas ' + state.photos.length + ' fotos (' + unicas + ' únicas, ' + rep + ' repetidas omitidas).');
    setStatus(unicas + ' fotos únicas listas' + (rep ? (' · ' + rep + ' repetidas omitidas sin gastar API') : '') + '.');
    updateCacheBadge();
    updateButtons();
    renderEquiposEditor();
  }

  window.onMantoPhotosSelected = async function (event) {
    var files = Array.from(event.target.files || []);
    if (!files.length) return;
    await processMantoFiles(files, state.photos.length > 0);
    event.target.value = '';
  };

  window.onMantoProjectNameChange = function () {
    var savedEq = loadSavedEquipos();
    if (savedEq.length && !state.equipos.length) {
      state.equipos = savedEq;
      renderEquiposEditor();
    }
    updateCacheBadge();
    updateButtons();
  };

  window.clearMantoLoadedPhotos = function () {
    if (state.running) return;
    state.photos.forEach(function (p) { if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl); });
    state.photos = [];
    var lbl = el('manto-photos-label');
    var sub = el('manto-photos-sub');
    if (lbl) lbl.textContent = 'Arrastra tus fotos o carpeta completa aquí, o haz clic para seleccionar';
    if (sub) sub.textContent = 'Ordena por fecha automáticamente y descarta duplicadas locales antes de usar IA';
    setStatus('');
    updateButtons();
    renderEquiposEditor();
  };

  window.clearMantoCache = function () {
    if (state.running) return;
    if (!confirm('¿Borrar el caché de análisis y equipos guardados para "' + getProjectName() + '"?')) return;
    try {
      localStorage.removeItem(CACHE_PREFIX + getProjectKey());
      localStorage.removeItem(EQUIPOS_PREFIX + getProjectKey());
    } catch (e) {}
    state.equipos = [];
    updateCacheBadge();
    updateButtons();
    renderEquiposEditor();
    setStatus('Caché de Manto limpiado.');
  };

  window.stopMantoProcess = function () {
    state.abortRequested = true;
  };

  /* ---------- Llamadas al backend independiente de Manto ---------- */
  async function callMantoApi(action, payload) {
    var headers = { 'Content-Type': 'application/json' };
    var tempKey = getTempApiKey();
    if (tempKey) headers['x-manto-gemini-key'] = tempKey;

    var resp = await fetch('/api/' + action, {
      method: 'POST',
      headers: headers,
      credentials: 'same-origin',
      body: JSON.stringify(payload)
    });
    var data = await resp.json().catch(function () { return {}; });
    if (!resp.ok) {
      if (data.code === 'MISSING_MANTO_KEY') {
        var kb = el('manto-key-box');
        if (kb) kb.classList.remove('hidden');
      }
      var err = new Error(data.error || ('Error HTTP ' + resp.status));
      err.retryable = !!data.retryable;
      err.fatalKey = data.code === 'MISSING_MANTO_KEY';
      throw err;
    }
    return data;
  }

  window.runMantoGenerateWithIa = async function () {
    if (state.running) return;
    var unicas = state.photos.filter(function (p) { return !p.omitLocal; });
    if (!unicas.length) return setStatus('Primero carga las fotos del servicio.', true);

    var clienteInp = el('manto-cliente');
    if (clienteInp && !clienteInp.value.trim()) {
      clienteInp.focus();
      return setStatus('Escribe el nombre del Cliente / Proyecto (ej. BD EMI).', true);
    }

    await prepareDirAccess();
    var cfg = getConfig();
    state.running = true;
    state.abortRequested = false;
    updateButtons();

    var cache = loadPhotoCache();
    var pendientes = unicas.filter(function (p) { return !cache[p.fingerprint]; });
    appendLog('=== Iniciando reporte "' + getProjectName() + '" (' + unicas.length + ' fotos únicas, ' + pendientes.length + ' por analizar) ===');

    var esperas = [15, 30, 50, 75];
    try {
      if (pendientes.length) {
        var totalLotes = Math.ceil(pendientes.length / cfg.lote);
        for (var li = 0; li < totalLotes; li++) {
          if (state.abortRequested) {
            setStatus('Proceso detenido. Lo analizado quedó guardado en caché.', true);
            return;
          }
          var lote = pendientes.slice(li * cfg.lote, (li + 1) * cfg.lote);
          setProgress(8 + Math.round((li / totalLotes) * 62), 'Analizando lote ' + (li + 1) + ' de ' + totalLotes + ' (' + lote.length + ' fotos)…');
          setStatus('Clasificando con IA lote ' + (li + 1) + '/' + totalLotes + '…');
          appendLog('Lote ' + (li + 1) + '/' + totalLotes + ' (' + lote.length + ' fotos)…');

          var payloadPhotos = [];
          for (var pi = 0; pi < lote.length; pi++) {
            var imgEl = await loadImageElement(lote[pi].file);
            payloadPhotos.push({ name: lote[pi].name, mimeType: 'image/jpeg', data: buildAiJpegBase64(imgEl) });
          }

          var resLote = null;
          for (var intento = 0; intento < MAX_REINTENTOS; intento++) {
            if (state.abortRequested) break;
            try {
              resLote = await callMantoApi('manto-classify', { photos: payloadPhotos, model: cfg.modelo });
              break;
            } catch (err) {
              if (err.fatalKey || !err.retryable || intento === MAX_REINTENTOS - 1) throw err;
              var waitS = esperas[Math.min(intento, esperas.length - 1)];
              setStatus('Servidor IA ocupado. Reintentando en ' + waitS + 's…');
              appendLog('Reintento ' + (intento + 1) + ': esperando ' + waitS + 's (' + err.message + ')');
              await sleep(waitS * 1000);
            }
          }

          if (resLote && Array.isArray(resLote.resultados)) {
            var byName = {};
            lote.forEach(function (p) { byName[p.name] = p; });
            resLote.resultados.forEach(function (r) {
              if (r && r.nombre_archivo && byName[r.nombre_archivo]) {
                cache[byName[r.nombre_archivo].fingerprint] = r;
              }
            });
            savePhotoCache(cache);
          }

          if (li < totalLotes - 1 && !state.abortRequested) await sleep(PAUSA_LOTES_MS);
        }
      }

      if (state.abortRequested) return;

      var resumenValidas = [];
      unicas.forEach(function (p) {
        var item = cache[p.fingerprint];
        if (item && item.es_evidencia !== false && !item.es_duplicada) {
          resumenValidas.push(item);
        }
      });

      if (!resumenValidas.length) {
        throw new Error('No quedaron fotos válidas de evidencia tras el análisis.');
      }

      setProgress(76, 'Agrupando equipos y redactando observaciones técnicas…');
      setStatus('Consolidando equipos y observaciones con Gemini…');
      appendLog('Consolidando ' + resumenValidas.length + ' evidencias válidas por equipo…');

      var consData = await callMantoApi('manto-consolidate', {
        resumen_fotos: resumenValidas,
        max_fotos: cfg.maxFotos,
        model: cfg.modelo
      });

      state.equipos = Array.isArray(consData.equipos) ? consData.equipos : [];
      saveEquipos(state.equipos);
      appendLog('Equipos detectados: ' + state.equipos.length);
      renderEquiposEditor();

      if (!state.equipos.length) {
        throw new Error('La IA no devolvió equipos agrupados.');
      }

      await buildAndSaveMantoPptx(cfg.maxFotos);
    } catch (err) {
      setProgress(null);
      appendLog('ERROR: ' + (err.message || err));
      setStatus(err.message || 'Error generando el reporte de Manto.', true);
    } finally {
      state.running = false;
      updateButtons();
    }
  };

  window.runMantoRegenerateNoIa = async function () {
    if (state.running) return;
    if (!state.equipos.length) {
      var saved = loadSavedEquipos();
      if (saved.length) state.equipos = saved;
    }
    if (!state.equipos.length) return setStatus('Todavía no hay equipos analizados para regenerar.', true);
    if (!state.photos.length) return setStatus('Vuelve a arrastrar las fotos de este proyecto para insertarlas en el PPTX.', true);

    await prepareDirAccess();
    state.running = true;
    updateButtons();
    try {
      await buildAndSaveMantoPptx(getConfig().maxFotos);
    } catch (err) {
      setProgress(null);
      setStatus('Error al regenerar PPTX: ' + (err.message || err), true);
    } finally {
      state.running = false;
      updateButtons();
    }
  };

  /* ---------- Motor PPTX sobre plantilla_manto.pptx (idéntico al script Python) ---------- */
  async function loadMantoTemplateBuffer() {
    if (state.tplBuffer) return state.tplBuffer;
    var res = await fetch(MANTO_TPL_URL, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('No se encontró la plantilla de Manto (' + res.status + ').');
    state.tplBuffer = await res.arrayBuffer();
    return state.tplBuffer;
  }

  function replaceSimplePlaceholder(slideXml, placeholder, value) {
    return slideXml.split(placeholder).join(xmlEsc(value));
  }

  function replaceObservationsXml(slideXml, obsList) {
    var doc = parseXml(slideXml);
    var spNodes = doc.getElementsByTagName('p:sp');
    if (!spNodes.length) spNodes = doc.getElementsByTagName('sp');
    var targetSp = null;
    for (var i = 0; i < spNodes.length; i++) {
      if ((spNodes[i].textContent || '').indexOf('{{OBSERVACIONES}}') > -1) {
        targetSp = spNodes[i];
        break;
      }
    }
    if (!targetSp) return slideXml;

    var parasXml = (obsList || []).map(function (obs) {
      var tit = xmlEsc(obs && obs.titulo ? obs.titulo : '');
      var det = xmlEsc(obs && obs.detalle ? obs.detalle : '');
      return (
        '<a:p>' +
          '<a:pPr algn="l"><a:spcAft><a:spcPts val="1100"/></a:spcAft></a:pPr>' +
          '<a:r>' +
            '<a:rPr lang="es-MX" sz="1300" b="1" dirty="0">' +
              '<a:solidFill><a:srgbClr val="1EA7E1"/></a:solidFill>' +
              '<a:latin typeface="Plus Jakarta Sans"/>' +
            '</a:rPr>' +
            '<a:t>' + tit + '</a:t>' +
          '</a:r>' +
          '<a:br>' +
            '<a:rPr lang="es-MX" sz="1150" dirty="0">' +
              '<a:solidFill><a:srgbClr val="323232"/></a:solidFill>' +
              '<a:latin typeface="Plus Jakarta Sans"/>' +
            '</a:rPr>' +
          '</a:br>' +
          '<a:r>' +
            '<a:rPr lang="es-MX" sz="1150" b="0" dirty="0">' +
              '<a:solidFill><a:srgbClr val="323232"/></a:solidFill>' +
              '<a:latin typeface="Plus Jakarta Sans"/>' +
            '</a:rPr>' +
            '<a:t>' + det + '</a:t>' +
          '</a:r>' +
        '</a:p>'
      );
    }).join('');

    if (!parasXml) parasXml = '<a:p><a:endParaRPr lang="es-MX"/></a:p>';

    // Reemplazar solo el párrafo que contiene {{OBSERVACIONES}} dentro del txBody correspondiente
    return slideXml.replace(
      /<a:p\b[^>]*>(?:(?!<\/a:p>)[\s\S])*?\{\{OBSERVACIONES\}\}[\s\S]*?<\/a:p>/,
      parasXml
    );
  }

  function computePhotoBoxesInches(photoObjs) {
    var n = Math.min(4, photoObjs.length);
    var izq = ZONA_FOTOS.izq;
    var top = ZONA_FOTOS.top;
    var W = ZONA_FOTOS.ancho_total;
    var H = ZONA_FOTOS.alto_max;
    var esp = ZONA_FOTOS.espacio;
    var boxes = [];

    if (n === 1) {
      var cw1 = Math.min(W * 0.78, H * 1.35);
      var ch1 = H * 0.94;
      boxes.push({ x: izq + (W - cw1) / 2, y: top + (H - ch1) / 2, w: cw1, h: ch1, radio: 24 });
    } else if (n === 2) {
      var cw2 = (W - esp) / 2;
      var avgRatio = ((photoObjs[0].width / photoObjs[0].height) + (photoObjs[1].width / photoObjs[1].height)) / 2;
      var ch2 = avgRatio > 1.15 ? Math.min(H, cw2 / 1.18) : H * 0.96;
      var y2 = top + (H - ch2) / 2;
      boxes.push({ x: izq, y: y2, w: cw2, h: ch2, radio: 22 });
      boxes.push({ x: izq + cw2 + esp, y: y2, w: cw2, h: ch2, radio: 22 });
    } else {
      var cw = (W - esp) / 2;
      var ch = (H - esp) / 2;
      for (var i = 0; i < n; i++) {
        var fila = Math.floor(i / 2);
        var col = i % 2;
        var x = (n === 3 && i === 2) ? (izq + (W - cw) / 2) : (izq + col * (cw + esp));
        var y = top + fila * (ch + esp);
        boxes.push({ x: x, y: y, w: cw, h: ch, radio: 16 });
      }
    }
    return boxes;
  }

  function nextRelIdNumber(relsXml) {
    var maxN = 1;
    (relsXml.match(/Id="rId(\d+)"/g) || []).forEach(function (m) {
      var n = parseInt(m.replace(/\D/g, ''), 10);
      if (n >= maxN) maxN = n + 1;
    });
    return maxN;
  }

  function nextShapeIdInSlide(slideXml) {
    var maxId = 100;
    var re = /\bid="(\d+)"/g;
    var m;
    while ((m = re.exec(slideXml)) !== null) {
      var v = parseInt(m[1], 10);
      if (v > maxId) maxId = v;
    }
    return maxId + 1;
  }

  async function buildAndSaveMantoPptx(maxFotos) {
    setProgress(85, 'Armando PowerPoint con plantilla It\'s Maid…');
    setStatus('Construyendo presentación PowerPoint…');

    var tplBuf = await loadMantoTemplateBuffer();
    var pkg = await MiniZip.unzip(tplBuf);

    // Localizar las 4 diapositivas base por orden real en ppt/presentation.xml
    var presXml = pkg.getText('ppt/presentation.xml');
    var presRelsXml = pkg.getText('ppt/_rels/presentation.xml.rels');
    var prDoc = parseXml(presRelsXml);
    var relTargetMap = {};
    Array.from(prDoc.getElementsByTagName('Relationship')).forEach(function (rn) {
      relTargetMap[rn.getAttribute('Id')] = rn.getAttribute('Target');
    });

    var pDoc = parseXml(presXml);
    var sldIds = Array.from(pDoc.getElementsByTagName('p:sldId'));
    if (!sldIds.length) sldIds = Array.from(pDoc.getElementsByTagName('sldId'));
    var baseTargets = sldIds.map(function (n) {
      var rid = n.getAttribute('r:id') || n.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      return relTargetMap[rid];
    }).filter(Boolean);

    if (baseTargets.length < 4) {
      throw new Error('La plantilla de Manto debe tener 4 diapositivas base (Portada, Antes, Después, Cierre).');
    }

    var tplSlides = baseTargets.slice(0, 4).map(function (t) {
      var full = 'ppt/' + t.replace(/^\/+/, '');
      var rels = full.replace('ppt/slides/', 'ppt/slides/_rels/') + '.rels';
      return { xml: pkg.getText(full), rels: pkg.getText(rels) };
    });

    // Eliminar slides anteriores del paquete para escribir numeración limpia slide1..slideN
    var oldKeys = [];
    pkg.files.forEach(function (_v, k) {
      if (/^ppt\/slides\/(_rels\/)?slide\d+\.xml(\.rels)?$/i.test(k)) oldKeys.push(k);
    });
    oldKeys.forEach(function (k) { pkg.remove(k); });

    var photoMap = {};
    state.photos.forEach(function (p) { photoMap[p.name] = p; });

    var nextMediaIdx = 200;
    pkg.files.forEach(function (_v, k) {
      var m = /^ppt\/media\/image(\d+)\./i.exec(k);
      if (m) nextMediaIdx = Math.max(nextMediaIdx, parseInt(m[1], 10) + 1);
    });

    var createdNums = [];
    var slideCounter = 0;

    function pushSlide(xml, rels) {
      slideCounter++;
      createdNums.push(slideCounter);
      pkg.setText('ppt/slides/slide' + slideCounter + '.xml', xml);
      pkg.setText('ppt/slides/_rels/slide' + slideCounter + '.xml.rels', rels);
    }

    // 1. Portada
    var portadaXml = replaceSimplePlaceholder(tplSlides[0].xml, '{{PROYECTO}}', getProjectName());
    portadaXml = replaceSimplePlaceholder(portadaXml, '{{FECHA}}', getFormattedServiceDate());
    pushSlide(portadaXml, tplSlides[0].rels);

    // 2. Diapositivas de equipos (Antes + Después)
    async function appendEquipmentSlide(tplObj, equipoName, photoNames, obsList) {
      var photoObjs = (photoNames || []).map(function (n) { return photoMap[n]; }).filter(Boolean).slice(0, maxFotos);
      if (!photoObjs.length) return false;

      var sXml = replaceSimplePlaceholder(tplObj.xml, '{{EQUIPO}}', equipoName || 'Equipo');
      sXml = replaceObservationsXml(sXml, obsList || []);
      var sRels = tplObj.rels;
      var nextRId = nextRelIdNumber(sRels);
      var nextSpId = nextShapeIdInSlide(sXml);

      var boxes = computePhotoBoxesInches(photoObjs);
      var newPicsXml = '';
      var newRelsXml = '';

      for (var bi = 0; bi < boxes.length; bi++) {
        var b = boxes[bi];
        var pngBytes = await renderRoundedPhotoPng(photoObjs[bi].file, b.w, b.h, b.radio);
        var mName = 'image' + (nextMediaIdx++) + '.png';
        pkg.setBytes('ppt/media/' + mName, pngBytes);

        var rId = 'rId' + (nextRId++);
        newRelsXml += '<Relationship Id="' + rId + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/' + mName + '"/>';

        var xE = Math.round(b.x * INCH_EMU);
        var yE = Math.round(b.y * INCH_EMU);
        var wE = Math.round(b.w * INCH_EMU);
        var hE = Math.round(b.h * INCH_EMU);
        var spId = nextSpId++;

        newPicsXml +=
          '<p:pic>' +
            '<p:nvPicPr><p:cNvPr id="' + spId + '" name="Evidencia ' + spId + '"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>' +
            '<p:blipFill><a:blip r:embed="' + rId + '"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
            '<p:spPr><a:xfrm><a:off x="' + xE + '" y="' + yE + '"/><a:ext cx="' + wE + '" cy="' + hE + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>' +
          '</p:pic>';
      }

      sRels = sRels.replace('</Relationships>', newRelsXml + '</Relationships>');
      sXml = sXml.replace('</p:spTree>', newPicsXml + '</p:spTree>');
      pushSlide(sXml, sRels);
      return true;
    }

    var slidesEvidencia = 0;
    for (var ei = 0; ei < state.equipos.length; ei++) {
      var eq = state.equipos[ei];
      setProgress(85 + Math.round((ei / Math.max(1, state.equipos.length)) * 10), 'Maquetando ' + (eq.equipo || 'equipo') + '…');
      await sleep(0);
      if (await appendEquipmentSlide(tplSlides[1], eq.equipo, eq.fotos_antes, eq.obs_antes)) slidesEvidencia++;
      if (await appendEquipmentSlide(tplSlides[2], eq.equipo, eq.fotos_despues, eq.obs_despues)) slidesEvidencia++;
    }

    // 3. Cierre
    pushSlide(tplSlides[3].xml, tplSlides[3].rels);

    // 4. Actualizar ppt/_rels/presentation.xml.rels, ppt/presentation.xml y [Content_Types].xml
    var maxPresRel = 1;
    Array.from(prDoc.getElementsByTagName('Relationship')).forEach(function (rn) {
      var idAttr = rn.getAttribute('Id') || '';
      var n = parseInt(idAttr.replace(/\D/g, ''), 10) || 0;
      if (n > maxPresRel) maxPresRel = n;
      if (/^slides\/slide\d+\.xml$/i.test(rn.getAttribute('Target') || '')) {
        rn.parentNode.removeChild(rn);
      }
    });

    var newPresRels = '';
    var newSldIdLst = '';
    createdNums.forEach(function (num, idx) {
      var rid = 'rId' + (++maxPresRel);
      newPresRels += '<Relationship Id="' + rid + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide' + num + '.xml"/>';
      newSldIdLst += '<p:sldId id="' + (256 + idx) + '" r:id="' + rid + '"/>';
    });

    var updatedPresRels = new XMLSerializer().serializeToString(prDoc).replace('</Relationships>', newPresRels + '</Relationships>');
    pkg.setText('ppt/_rels/presentation.xml.rels', updatedPresRels);
    pkg.setText('ppt/presentation.xml', presXml.replace(/<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>/, '<p:sldIdLst>' + newSldIdLst + '</p:sldIdLst>'));

    var ctXml = pkg.getText('[Content_Types].xml');
    if (!/<Default\b[^>]*\bExtension="png"/i.test(ctXml)) {
      ctXml = ctXml.replace(/(<Types\b[^>]*>)/, '$1<Default Extension="png" ContentType="image/png"/>');
    }
    ctXml = ctXml.replace(/<Override\b[^>]*PartName="\/ppt\/slides\/slide\d+\.xml"[^>]*\/>/gi, '');
    var ctOverrides = createdNums.map(function (num) {
      return '<Override PartName="/ppt/slides/slide' + num + '.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>';
    }).join('');
    pkg.setText('[Content_Types].xml', ctXml.replace('</Types>', ctOverrides + '</Types>'));

    setProgress(97, 'Empaquetando archivo .pptx…');
    var outBytes = await MiniZip.zip(pkg.files, pkg.order);
    var outName = 'Reporte_' + sanitizeFilenamePart(getProjectName()).replace(/\s+/g, '_') + '.pptx';
    var savedWhere = await saveMantoBlob(
      new Blob([outBytes], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }),
      outName
    );

    setProgress(100, '¡Reporte listo!');
    setTimeout(function () { setProgress(null); }, 1500);
    appendLog('Guardado: ' + savedWhere + ' (' + slidesEvidencia + ' diapositivas de evidencia).');
    setStatus('¡Listo! ' + savedWhere + ' (' + state.equipos.length + ' equipos · ' + slidesEvidencia + ' diapositivas de evidencia).');
  }

  /* ---------- Editor interactivo de Equipos y Observaciones ---------- */
  function renderEquiposEditor() {
    var sec = el('manto-equipos-section');
    var list = el('manto-equipos-list');
    var cnt = el('manto-equipos-cnt');
    if (!sec || !list) return;

    if (!state.equipos.length) {
      sec.classList.add('hidden');
      list.innerHTML = '';
      if (cnt) cnt.textContent = '0';
      return;
    }

    sec.classList.remove('hidden');
    if (cnt) cnt.textContent = String(state.equipos.length);

    var photoMap = {};
    state.photos.forEach(function (p) { photoMap[p.name] = p; });

    function renderObsInputs(eqIdx, stage, obsArr) {
      var items = (obsArr || []).slice(0, 3);
      while (items.length < 3) items.push({ titulo: '', detalle: '' });
      return items.map(function (o, oi) {
        return '<div class="manto-obs-row">' +
          '<input type="text" class="manto-obs-tit" data-eq="' + eqIdx + '" data-stage="' + stage + '" data-oi="' + oi + '" value="' + esc(o.titulo || '') + '" placeholder="Título técnico">' +
          '<textarea rows="2" class="manto-obs-det" data-eq="' + eqIdx + '" data-stage="' + stage + '" data-oi="' + oi + '" placeholder="Descripción breve">' + esc(o.detalle || '') + '</textarea>' +
        '</div>';
      }).join('');
    }

    var allUniqueNames = state.photos.filter(function (p) { return !p.omitLocal; }).map(function (p) { return p.name; });
    function renderAddPhotoSelect(eqIdx, stage, currentNames) {
      var curSet = {};
      (currentNames || []).forEach(function (n) { curSet[n] = true; });
      var avail = allUniqueNames.filter(function (n) { return !curSet[n]; });
      if (!avail.length) return '';
      return '<select class="manto-add-photo-sel" data-add-photo-eq="' + eqIdx + '" data-add-photo-stage="' + stage + '">' +
        '<option value="">+ Agregar foto a ' + (stage === 'despues' ? 'DESPUÉS' : 'ANTES') + '…</option>' +
        avail.map(function (n) { return '<option value="' + esc(n) + '">' + esc(n) + '</option>'; }).join('') +
      '</select>';
    }

    function renderStageThumbs(eqIdx, stage, names) {
      if (!names || !names.length) return '<div class="manto-no-thumbs">Sin fotos asignadas</div>';
      return '<div class="manto-thumbs-row">' + names.map(function (fname) {
        var loaded = !!photoMap[fname];
        return '<div class="manto-thumb-item" data-manto-fname="' + esc(fname) + '">' +
          (loaded ? '<img data-manto-thumb="' + esc(fname) + '" alt="' + esc(fname) + '">' : '<span class="manto-thumb-miss">Sin archivo</span>') +
          '<button type="button" class="manto-thumb-rm" data-rm-eq="' + eqIdx + '" data-rm-stage="' + stage + '" data-rm-fname="' + esc(fname) + '" title="Quitar foto">&times;</button>' +
        '</div>';
      }).join('') + '</div>';
    }

    list.innerHTML = state.equipos.map(function (eq, idx) {
      return '<article class="manto-eq-card" data-eq-idx="' + idx + '">' +
        '<div class="manto-eq-head">' +
          '<span class="d-step">' + String(idx + 1).padStart(2, '0') + '</span>' +
          '<input type="text" class="manto-eq-name" data-eq-name="' + idx + '" value="' + esc(eq.equipo || '') + '" aria-label="Nombre del equipo">' +
          '<button type="button" class="btn btn-text-danger btn-xs" data-del-eq="' + idx + '">Quitar equipo</button>' +
        '</div>' +
        '<div class="manto-eq-cols">' +
          '<div class="manto-stage-box">' +
            '<h4>ANTES DEL SERVICIO</h4>' +
            renderStageThumbs(idx, 'antes', eq.fotos_antes) +
            renderAddPhotoSelect(idx, 'antes', eq.fotos_antes) +
            '<div class="manto-obs-group">' + renderObsInputs(idx, 'antes', eq.obs_antes) + '</div>' +
          '</div>' +
          '<div class="manto-stage-box">' +
            '<h4>DESPUÉS DEL SERVICIO</h4>' +
            renderStageThumbs(idx, 'despues', eq.fotos_despues) +
            renderAddPhotoSelect(idx, 'despues', eq.fotos_despues) +
            '<div class="manto-obs-group">' + renderObsInputs(idx, 'despues', eq.obs_despues) + '</div>' +
          '</div>' +
        '</div>' +
      '</article>';
    }).join('');

    // Asignar blob: URLs directo por propiedad DOM (evita que DOMPurify elimine src="blob:...")
    var imgs = list.querySelectorAll('img[data-manto-thumb]');
    for (var i = 0; i < imgs.length; i++) {
      var fn = imgs[i].getAttribute('data-manto-thumb');
      if (photoMap[fn] && photoMap[fn].thumbUrl) imgs[i].src = photoMap[fn].thumbUrl;
    }
  }

  /* ---------- Eventos Drag & Drop y Edición ---------- */
  function wireMantoEvents() {
    var root = el('view-manto');
    if (!root || root.dataset.wired === '1') return;
    root.dataset.wired = '1';

    root.addEventListener('input', function (e) {
      var t = e.target;
      if (t.hasAttribute('data-eq-name')) {
        var idx = parseInt(t.getAttribute('data-eq-name'), 10);
        if (state.equipos[idx]) { state.equipos[idx].equipo = t.value; saveEquipos(state.equipos); }
      } else if (t.classList.contains('manto-obs-tit') || t.classList.contains('manto-obs-det')) {
        var eqIdx = parseInt(t.getAttribute('data-eq'), 10);
        var stg = t.getAttribute('data-stage') === 'despues' ? 'obs_despues' : 'obs_antes';
        var oi = parseInt(t.getAttribute('data-oi'), 10);
        var eq = state.equipos[eqIdx];
        if (!eq) return;
        if (!Array.isArray(eq[stg])) eq[stg] = [];
        while (eq[stg].length <= oi) eq[stg].push({ titulo: '', detalle: '' });
        if (t.classList.contains('manto-obs-tit')) eq[stg][oi].titulo = t.value;
        else eq[stg][oi].detalle = t.value;
        saveEquipos(state.equipos);
      }
    });

    root.addEventListener('change', function (e) {
      var sel = e.target;
      if (sel && sel.classList && sel.classList.contains('manto-add-photo-sel') && sel.value) {
        var eqIdx = parseInt(sel.getAttribute('data-add-photo-eq'), 10);
        var key = sel.getAttribute('data-add-photo-stage') === 'despues' ? 'fotos_despues' : 'fotos_antes';
        var eq = state.equipos[eqIdx];
        if (eq) {
          if (!Array.isArray(eq[key])) eq[key] = [];
          if (eq[key].indexOf(sel.value) === -1) eq[key].push(sel.value);
          saveEquipos(state.equipos);
          renderEquiposEditor();
          updateButtons();
        }
      }
    });

    root.addEventListener('click', function (e) {
      var delBtn = e.target.closest('[data-del-eq]');
      if (delBtn) {
        var idx = parseInt(delBtn.getAttribute('data-del-eq'), 10);
        state.equipos.splice(idx, 1);
        saveEquipos(state.equipos);
        renderEquiposEditor();
        updateButtons();
        return;
      }
      var rmBtn = e.target.closest('[data-rm-fname]');
      if (rmBtn) {
        var eqIdx = parseInt(rmBtn.getAttribute('data-rm-eq'), 10);
        var key = rmBtn.getAttribute('data-rm-stage') === 'despues' ? 'fotos_despues' : 'fotos_antes';
        var fname = rmBtn.getAttribute('data-rm-fname');
        if (state.equipos[eqIdx] && Array.isArray(state.equipos[eqIdx][key])) {
          state.equipos[eqIdx][key] = state.equipos[eqIdx][key].filter(function (n) { return n !== fname; });
          saveEquipos(state.equipos);
          renderEquiposEditor();
        }
      }
    });

    // Drag & Drop recursivo (fotos sueltas o carpetas completas)
    function readEntryRecursive(entry) {
      return new Promise(function (resolve) {
        if (!entry) return resolve([]);
        if (entry.isFile) entry.file(function (f) { resolve([f]); }, function () { resolve([]); });
        else if (entry.isDirectory) {
          var reader = entry.createReader();
          var all = [];
          function nextBatch() {
            reader.readEntries(function (entries) {
              if (!entries.length) {
                Promise.all(all.map(readEntryRecursive)).then(function (nested) {
                  var flat = [];
                  nested.forEach(function (a) { flat = flat.concat(a); });
                  resolve(flat);
                });
              } else {
                all = all.concat(Array.from(entries));
                nextBatch();
              }
            }, function () { resolve([]); });
          }
          nextBatch();
        } else resolve([]);
      });
    }

    var dz = el('manto-dropzone');
    if (dz) {
      dz.addEventListener('dragover', function (e) {
        if (!e.dataTransfer) return;
        e.preventDefault();
        dz.classList.add('is-dragover');
      });
      dz.addEventListener('dragleave', function () {
        dz.classList.remove('is-dragover');
      });
      dz.addEventListener('drop', async function (e) {
        e.preventDefault();
        e.stopPropagation();
        dz.classList.remove('is-dragover');
        if (state.running || !e.dataTransfer) return;

        var items = e.dataTransfer.items ? Array.from(e.dataTransfer.items) : [];
        var entries = [];
        for (var i = 0; i < items.length; i++) {
          if (items[i].kind === 'file' && typeof items[i].webkitGetAsEntry === 'function') {
            var ent = items[i].webkitGetAsEntry();
            if (ent) entries.push(ent);
          }
        }
        var files = [];
        if (entries.length) {
          var nested = await Promise.all(entries.map(readEntryRecursive));
          nested.forEach(function (a) { files = files.concat(a); });
        } else {
          files = Array.from(e.dataTransfer.files || []);
        }
        if (files.length) await processMantoFiles(files, state.photos.length > 0);
      });
    }
  }

  window.addMantoEquipoManual = function () {
    state.equipos.push({
      equipo: 'Equipo #' + (state.equipos.length + 1),
      fotos_antes: [],
      obs_antes: [{ titulo: '', detalle: '' }, { titulo: '', detalle: '' }, { titulo: '', detalle: '' }],
      fotos_despues: [],
      obs_despues: [{ titulo: '', detalle: '' }, { titulo: '', detalle: '' }, { titulo: '', detalle: '' }]
    });
    saveEquipos(state.equipos);
    renderEquiposEditor();
    updateButtons();
  };

  window.initMantoView = async function () {
    wireMantoEvents();
    var fechaInp = el('manto-fecha');
    if (fechaInp && !fechaInp.value) {
      var now = new Date();
      fechaInp.value = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    }
    if (!state.initialized) {
      state.initialized = true;
      state.exportDirHandle = await loadDirHandle();
      renderDirBadge();
    }
    updateCacheBadge();
    updateButtons();
    renderEquiposEditor();
  };
})();
