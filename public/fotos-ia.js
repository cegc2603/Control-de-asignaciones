/* ============================================================================
   FOTOS IA v3 — Generador Fotográfico de Obra (Excel + PowerPoint Oficial BBVA)
   - Plantilla PPTX oficial integrada (/brand/plantilla_reporte.pptx) con portada
     autollenada desde los datos de la UDA + logo BBVA y franja azul inferior
   - Nomenclatura oficial: REPORTE FINAL - {SUCURSAL} - {CR}.pptx
   - Importar / Exportar caché JSON compatible con el script Python de escritorio
   - Quitar colores de pestañas en Excel (.xlsx) con 1 clic + casilla opcional
   - Reacomodar un .pptx existente en mosaico justificado de 2 filas (Sin IA)
   - Auto-marcado opcional de "Reporte Fotográfico PPT" en el checklist de la UDA
   ============================================================================ */
(function () {
  'use strict';

  var COLOR_AZUL = 'FF0070C0';
  var COLOR_AMARILLO = 'FFFFC000';
  var DEFAULT_SIN_FOTOS = 'D9E1F2';
  var BUILTIN_PPTX_URL = '/brand/plantilla_reporte.pptx';
  var PRECIARIO_URL = '/brand/preciario-bbva.json';

  var COMBINAR_CON_MANUALES = true;
  var MAX_MANUALES_PARA_COMBINAR = 4;
  var TAMANO_LOTE = 10;
  var PAUSA_ENTRE_LOTES_MS = 3500;
  var MAX_REINTENTOS = 4;
  var UMBRAL_DUPLICADO_LOCAL = 16;
  var MAX_FOTOS_POR_HOJA = 10;

  var COORDS_CROQUIS = { col_ini: 1, row_ini: 56, col_fin: 12, row_fin: 76 };
  var COORDS_REPORTE = { col_ini: 1, row_ini: 97, col_fin: 12, row_fin: 117 };

  var MARGEN_PX = 8.0;
  var GAP_PX = 2.0;
  var MAX_FILAS = 3;
  var FOCO_RECORTE_X = 0.85;
  var FOCO_RECORTE_Y = 0.85;
  var DENSIDAD_PX = 1.6;
  var EMU_PER_PX = 9525;

  var CACHE_PREFIX = 'bbva_fotos_ia_cache_v2:';
  var KEY_STORAGE = 'bbva_fotos_ia_temp_key';

  var state = {
    udaObj: null,
    udaCode: null,
    excelFile: null,
    excelBuffer: null,
    catalog: {},
    sheetOrder: [],
    sheetMeta: {},
    photos: [],
    filterView: 'ALL',
    running: false,
    abortRequested: false,
    lastReportText: '',
    builtinTplBuffer: null,
    preciarioList: null,
    preciarioMap: null,
    viewerPhotoId: null,
    viewerZoom: 1,
    viewerRot: 0,
    viewerPanX: 0,
    viewerPanY: 0,
    viewerLastFilterIdx: 0,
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
  var activeSleepTimer = null;
  var activeSleepResolve = null;
  function sleep(ms) {
    return new Promise(function (r) {
      if (state.abortRequested) { r(); return; }
      activeSleepResolve = r;
      activeSleepTimer = setTimeout(function () {
        activeSleepTimer = null;
        activeSleepResolve = null;
        r();
      }, ms);
    });
  }
  function cancelActiveSleep() {
    if (activeSleepTimer) { clearTimeout(activeSleepTimer); activeSleepTimer = null; }
    if (activeSleepResolve) { var fn = activeSleepResolve; activeSleepResolve = null; fn(); }
  }

  function sanitizeFilenamePart(str) {
    return String(str || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function readLiveUdaData() {
    var base = state.udaObj || {};
    var sucInput = el('edit-sucursal');
    var crInput = el('edit-cr');
    var dirInput = el('edit-direccion');
    var descInput = el('edit-desc');
    var fFinInput = el('edit-f-fin');
    var tipoSel = el('edit-tipo');

    var sucursal = (sucInput && sucInput.value.trim()) || base.sucursal || state.udaCode || 'SUCURSAL';
    var cr = (crInput && crInput.value.trim()) || base.cr || 'S-N';
    var direccion = (dirInput && dirInput.value.trim()) || base.direccion || (typeof DocTools !== 'undefined' && DocTools && base.region ? DocTools.stateName(base.region) : (base.region || 'Por confirmar'));
    var desc = (descInput && descInput.value.trim()) || base.desc || 'Obra de remodelación y mantenimiento';
    var fFin = (fFinInput && fFinInput.value.trim()) || base.fFin || '';
    var categoria = base.tipo || (tipoSel && tipoSel.value) || '';
    if (tipoSel && tipoSel.selectedOptions && tipoSel.selectedOptions[0]) {
      var optText = tipoSel.selectedOptions[0].textContent.replace(/\s*\([^)]*\)\s*/g, '').trim();
      if (optText) categoria = optText;
    }

    var fechaStr = '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(fFin)) {
      var p = fFin.split('-');
      fechaStr = p[2] + '/' + p[1] + '/' + p[0];
    } else {
      var now = new Date();
      fechaStr = String(now.getDate()).padStart(2, '0') + '/' + String(now.getMonth() + 1).padStart(2, '0') + '/' + now.getFullYear();
    }

    return {
      uda: base.uda || state.udaCode || '',
      sucursal: sucursal,
      cr: cr,
      direccion: direccion,
      desc: desc,
      proyecto: desc,
      tituloPortada: desc,
      contratista: 'ITS MAID S DE RL DE CV',
      fecha: fechaStr,
      categoria: categoria
    };
  }

  function buildOfficialPptxFilename() {
    var d = readLiveUdaData();
    var suc = sanitizeFilenamePart(d.sucursal).toUpperCase() || 'SUCURSAL';
    var cr = sanitizeFilenamePart(d.cr) || 'SN';
    return 'REPORTE FINAL - ' + suc + ' - ' + cr + '.pptx';
  }

  function getConfig() {
    var minC = Math.max(10, Math.min(95, parseInt((el('fia-min-conf') || {}).value, 10) || 60));
    var altaC = Math.max(50, Math.min(100, parseInt((el('fia-alta-conf') || {}).value, 10) || 85));
    var sinRaw = String((el('fia-color-sin') || {}).value || DEFAULT_SIN_FOTOS).trim().replace(/^#/, '').toUpperCase();
    var sinHex = /^[0-9A-F]{6}$/.test(sinRaw) ? sinRaw : DEFAULT_SIN_FOTOS;
    var modelo = (el('fia-modelo') || {}).value || 'gemini-3.5-flash-lite';
    var fotosSlide = parseInt((el('fia-fotos-slide') || {}).value, 10) || 8;
    var paintTabs = el('fia-paint-tabs') ? el('fia-paint-tabs').checked : true;
    return {
      umbralMinima: minC,
      umbralAlta: altaC,
      colorSinFotos: sinHex,
      modelo: modelo,
      fotosPorSlide: fotosSlide,
      paintTabs: paintTabs
    };
  }

  function naturalSortNames(a, b) {
    var pa = String(a).toLowerCase().split(/(\d+)/);
    var pb = String(b).toLowerCase().split(/(\d+)/);
    var len = Math.max(pa.length, pb.length);
    for (var i = 0; i < len; i++) {
      if (pa[i] === undefined) return -1;
      if (pb[i] === undefined) return 1;
      if (pa[i] === pb[i]) continue;
      var na = /^\d+$/.test(pa[i]) ? parseInt(pa[i], 10) : null;
      var nb = /^\d+$/.test(pb[i]) ? parseInt(pb[i], 10) : null;
      if (na !== null && nb !== null) return na - nb;
      return pa[i] < pb[i] ? -1 : 1;
    }
    return 0;
  }

  /* ---------- Caché Inteligente Persistente + Importar/Exportar JSON ---------- */
  function cacheKey() { return CACHE_PREFIX + (state.udaCode || 'GLOBAL'); }

  function loadCache() {
    try { return JSON.parse(localStorage.getItem(cacheKey()) || '{}') || {}; }
    catch (e) { return {}; }
  }

  function saveCache(obj) {
    try { localStorage.setItem(cacheKey(), JSON.stringify(obj)); } catch (e) {}
    updateCacheBadge();
  }

  function updateCacheBadge() {
    var badge = el('fia-cache-badge');
    if (!badge) return;
    var count = Object.keys(loadCache()).length;
    badge.textContent = count + ' en memoria';
  }

  function persistPhotoToCache(p) {
    var cache = loadCache();
    cache[p.fingerprint] = {
      nombre: p.name,
      es_evidencia_obra: p.es_evidencia_obra,
      fecha_foto: p.fecha_foto || '',
      tipo_bloque: p.tipo,
      descripcion: p.descripcion || '',
      es_duplicada: !!p.es_duplicada,
      asignaciones: (p.asignaciones || []).map(function (a) {
        return { clave_concepto: a.clave_concepto, confianza: a.confianza, motivo: a.motivo || '' };
      }),
      adicionales: (p.adicionales || []).map(function (a) {
        return { clave_concepto: a.clave_concepto, confianza: a.confianza, motivo: a.motivo || '' };
      }),
      tiene_clasificacion_excel: !!p.tiene_clasificacion_excel,
      busco_adicionales: !!p.busco_adicionales
    };
    saveCache(cache);
  }

  /* Busca en el caché por huella exacta o por nombre_archivo (compatibilidad con cache_clasificacion.json de Python) */
  function findCacheHit(cache, photo) {
    if (cache[photo.fingerprint]) return cache[photo.fingerprint];
    var targetName = photo.name.trim().toLowerCase();
    var keys = Object.keys(cache);
    for (var i = 0; i < keys.length; i++) {
      var entry = cache[keys[i]];
      if (entry && String(entry.nombre || '').trim().toLowerCase() === targetName) {
        return entry;
      }
    }
    return null;
  }

  window.exportFotosIaCacheJson = async function () {
    var cache = loadCache();
    if (!Object.keys(cache).length) {
      return setStatus('Todavía no hay datos en la memoria de esta asignación para exportar.', true);
    }
    await prepareExportFolderAccess();
    var d = readLiveUdaData();
    var fname = 'cache_clasificacion_' + sanitizeFilenamePart(d.sucursal || d.uda || 'UDA').replace(/\s+/g, '_') + '.json';
    var savedWhere = await saveOutputBlob(new Blob([JSON.stringify(cache, null, 2)], { type: 'application/json;charset=utf-8' }), fname);
    setStatus('Memoria exportada: ' + savedWhere);
  };

  window.importFotosIaCacheJson = async function (event) {
    var file = event.target.files && event.target.files[0];
    if (!file) return;
    try {
      var txt = await file.text();
      var imported = JSON.parse(txt);
      if (!imported || typeof imported !== 'object' || Array.isArray(imported)) {
        throw new Error('Formato JSON inválido.');
      }
      var current = loadCache();
      var added = 0;
      Object.keys(imported).forEach(function (k) {
        var val = imported[k];
        if (val && typeof val === 'object') {
          // Soportar tanto formato v1 (clave_concepto suelta) como v2 (asignaciones[])
          if (!Array.isArray(val.asignaciones) && val.clave_concepto && val.clave_concepto !== 'NINGUNO') {
            val.asignaciones = [{
              clave_concepto: val.clave_concepto,
              confianza: parseInt(val.confianza, 10) || 85,
              motivo: val.motivo || ''
            }];
            val.tiene_clasificacion_excel = true;
          }
          current[k] = val;
          added++;
        }
      });
      saveCache(current);
      applyCacheToLoadedPhotos();
      renderFotosIaSummary();
      renderFotosIaGrid();
      setStatus('¡Caché importado con éxito! (' + added + ' registros disponibles en memoria · 0 llamadas a la API).');
    } catch (err) {
      setStatus('No se pudo importar el caché JSON: ' + (err.message || err), true);
    } finally {
      event.target.value = '';
    }
  };

  /* ---------- Huella SHA-256 + tamaño y dHash 64-bit ---------- */
  async function computeFingerprint(file) {
    var buf = await file.arrayBuffer();
    var hashBuf = await crypto.subtle.digest('SHA-256', buf);
    var arr = Array.from(new Uint8Array(hashBuf)).slice(0, 16);
    var hex = arr.map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    return file.size + '_' + hex;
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
        reject(new Error('No se pudo decodificar la imagen.'));
      };
      img.src = url;
    });
  }

  /* Huella visual dual (dHash 128-bit horizontal + vertical, ignorando el 8% inferior donde cambia
     el segundo de la marca de agua en fotos tomadas en ráfaga o reenviadas por WhatsApp) */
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

  function buildAiThumbnailBase64(img) {
    var maxSide = 900;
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
    return canvas.toDataURL('image/jpeg', 0.78).replace(/^data:image\/jpeg;base64,/, '');
  }

  function parseDateOrder(photo) {
    var s = String(photo.fecha_foto || '').trim();
    if (s) {
      var m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
      if (m) {
        return new Date(
          parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10),
          parseInt(m[4] || '0', 10), parseInt(m[5] || '0', 10), parseInt(m[6] || '0', 10)
        ).getTime();
      }
    }
    return photo.file && photo.file.lastModified ? photo.file.lastModified : 0;
  }

  /* ---------- Utilidades OOXML para Excel ---------- */
  function resolveRelPath(basePath, target) {
    if (!target) return '';
    if (target.startsWith('/')) return target.slice(1);
    var parts = basePath.split('/');
    parts.pop();
    target.split('/').forEach(function (seg) {
      if (!seg || seg === '.') return;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    });
    return parts.join('/');
  }

  function relsPathFor(partPath) {
    var idx = partPath.lastIndexOf('/');
    if (idx < 0) return '_rels/' + partPath + '.rels';
    return partPath.slice(0, idx) + '/_rels/' + partPath.slice(idx + 1) + '.rels';
  }

  function parseXml(xmlStr) { return new DOMParser().parseFromString(xmlStr, 'application/xml'); }

  function colLettersToIndex(letters) {
    var col = 0;
    for (var i = 0; i < letters.length; i++) col = col * 26 + (letters.charCodeAt(i) - 64);
    return col - 1;
  }

  function extractSharedStrings(pkg) {
    var xml = pkg.getText('xl/sharedStrings.xml');
    if (!xml) return [];
    var doc = parseXml(xml);
    var siNodes = doc.getElementsByTagName('si');
    var list = [];
    for (var i = 0; i < siNodes.length; i++) {
      var tNodes = siNodes[i].getElementsByTagName('t');
      var txt = '';
      for (var j = 0; j < tNodes.length; j++) txt += tNodes[j].textContent || '';
      list.push(txt);
    }
    return list;
  }

  function readCellText(cNode, sharedStrings) {
    var t = cNode.getAttribute('t');
    if (t === 'inlineStr') {
      var tNodes = cNode.getElementsByTagName('t');
      var s = '';
      for (var i = 0; i < tNodes.length; i++) s += tNodes[i].textContent || '';
      return s;
    }
    var vNode = cNode.getElementsByTagName('v')[0];
    if (!vNode) return '';
    var raw = vNode.textContent || '';
    if (t === 's') {
      var idx = parseInt(raw, 10);
      return sharedStrings[idx] !== undefined ? sharedStrings[idx] : '';
    }
    return raw;
  }

  async function inspectWorkbook(buffer) {
    var pkg = await MiniZip.unzip(buffer);
    var wbXml = pkg.getText('xl/workbook.xml');
    var wbRelsXml = pkg.getText('xl/_rels/workbook.xml.rels');
    if (!wbXml || !wbRelsXml) throw new Error('El archivo no parece ser un libro .xlsx estándar.');

    var wbDoc = parseXml(wbXml);
    var relsDoc = parseXml(wbRelsXml);
    var relMap = {};
    var relNodes = relsDoc.getElementsByTagName('Relationship');
    for (var i = 0; i < relNodes.length; i++) {
      relMap[relNodes[i].getAttribute('Id')] = resolveRelPath('xl/workbook.xml', relNodes[i].getAttribute('Target'));
    }

    var sharedStrings = extractSharedStrings(pkg);
    var sheetNodes = wbDoc.getElementsByTagName('sheet');
    var sheets = [];
    for (var s = 0; s < sheetNodes.length; s++) {
      var name = sheetNodes[s].getAttribute('name') || '';
      var rId = sheetNodes[s].getAttribute('r:id') || sheetNodes[s].getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      var partPath = relMap[rId];
      if (name && partPath && pkg.files.has(partPath)) sheets.push({ name: name, path: partPath });
    }

    var mapaEstimacion = {};
    var estSheet = sheets.find(function (sh) {
      return ['ESTIMACIÓN', 'ESTIMACION', 'CARATULA', 'CARÁTULA'].indexOf(sh.name.trim().toUpperCase()) > -1;
    });

    if (estSheet) {
      var estDoc = parseXml(pkg.getText(estSheet.path));
      var rows = estDoc.getElementsByTagName('row');
      for (var r = 0; r < rows.length; r++) {
        var rNum = parseInt(rows[r].getAttribute('r') || '0', 10);
        if (rNum < 10) continue;
        var cells = rows[r].getElementsByTagName('c');
        var clave = '', concepto = '';
        for (var c = 0; c < cells.length; c++) {
          var ref = cells[c].getAttribute('r') || '';
          var m = /^([A-Z]+)\d+$/.exec(ref);
          var colIdx = m ? colLettersToIndex(m[1]) : c;
          if (colIdx === 1) clave = readCellText(cells[c], sharedStrings).trim();
          else if (colIdx === 2) concepto = readCellText(cells[c], sharedStrings).trim();
        }
        if (clave && concepto) mapaEstimacion[clave] = concepto;
      }
    }

    var catalog = {}, order = [], meta = {};
    sheets.forEach(function (sh) {
      var clean = sh.name.trim();
      if (['ESTIMACIÓN', 'ESTIMACION', 'CARATULA', 'CARÁTULA'].indexOf(clean.toUpperCase()) > -1) return;
      catalog[sh.name] = mapaEstimacion[clean] || ('Concepto de la pestaña ' + sh.name);
      order.push(sh.name);
      meta[sh.name] = { path: sh.path };
    });

    if (!order.length) throw new Error('No se detectaron pestañas de conceptos en el Excel.');
    return { catalog: catalog, order: order, meta: meta };
  }

  function normalizeClave(raw, catalog) {
    var clean = String(raw || '').trim().replace(/\.+$/, '').toUpperCase();
    var keys = Object.keys(catalog);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].trim().toUpperCase() === clean) return keys[i];
    }
    return '';
  }

  /* ---------- Motor de Collage Justificado (compartido Excel + PPTX) ---------- */
  function combinations(n, k) {
    var res = [];
    function helper(start, combo) {
      if (combo.length === k) { res.push(combo.slice()); return; }
      for (var i = start; i < n; i++) { combo.push(i); helper(i + 1, combo); combo.pop(); }
    }
    if (k === 0) return [[]];
    helper(1, []);
    return res;
  }

  function calcularLayout(ratios, W, H, maxRecorte, gap, maxFilas) {
    var g = gap !== undefined ? gap : GAP_PX;
    var mf = maxFilas !== undefined ? maxFilas : MAX_FILAS;
    var n = ratios.length;
    var mejor = null;
    var maxK = Math.min(n, mf);

    for (var k = 1; k <= maxK; k++) {
      var cortesList = combinations(n, k - 1);
      for (var ci = 0; ci < cortesList.length; ci++) {
        var lim = [0].concat(cortesList[ci], [n]);
        var filas = [];
        for (var fi = 0; fi < k; fi++) {
          var f = [];
          for (var x = lim[fi]; x < lim[fi + 1]; x++) f.push(x);
          filas.push(f);
        }
        var sumas = filas.map(function (fila) { return fila.reduce(function (a, j) { return a + ratios[j]; }, 0); });
        var hNat = filas.map(function (fila, idx) { return (W - g * (fila.length - 1)) / sumas[idx]; });
        var gapsV = g * (k - 1);
        var sumHNat = hNat.reduce(function (a, b) { return a + b; }, 0);

        var sNeed = (H - gapsV) / sumHNat;
        var sUsed, recorte;
        if (sNeed >= 1) {
          var sMax = maxRecorte < 1 ? 1.0 / (1.0 - maxRecorte) : 1e9;
          sUsed = Math.min(sNeed, sMax);
          recorte = 1.0 - 1.0 / sUsed;
        } else {
          var sMin = 1.0 - maxRecorte;
          sUsed = Math.max(sNeed, sMin);
          recorte = 1.0 - sUsed;
        }

        var altoBloque = sumHNat * sUsed + gapsV;
        var fEsc = Math.min(1.0, H / altoBloque);
        var area = (W * fEsc) * Math.min(altoBloque * fEsc, H) / (W * H);
        var minH = Math.min.apply(null, hNat) * sUsed;
        var maxH = Math.max.apply(null, hNat) * sUsed;
        var equilibrio = minH / maxH;
        var puntaje = area * (0.85 + 0.15 * equilibrio);
        var c1 = Math.round(puntaje * 1000) / 1000;
        var c2 = -Math.round(recorte * 1000) / 1000;

        if (mejor === null || c1 > mejor.c1 || (c1 === mejor.c1 && c2 > mejor.c2)) {
          mejor = { c1: c1, c2: c2, filas: filas, sUsed: sUsed, fEsc: fEsc, altoBloque: altoBloque, recorte: recorte };
        }
      }
    }

    var Wb = W * mejor.fEsc;
    var Hb = mejor.altoBloque * mejor.fEsc;
    var x0 = (W - Wb) / 2.0;
    var y = (H - Hb) / 2.0;

    var celdas = [];
    for (var i = 0; i < mejor.filas.length; i++) {
      var fila = mejor.filas[i];
      var util = Wb - g * (fila.length - 1);
      var suma = fila.reduce(function (a, j) { return a + ratios[j]; }, 0);
      var hFila = (util / suma) * mejor.sUsed;
      var xPos = x0;
      for (var m = 0; m < fila.length; m++) {
        var jIdx = fila[m];
        var wCel = util * ratios[jIdx] / suma;
        celdas.push({ idx: jIdx, x: xPos, y: y, w: wCel, h: hFila });
        xPos += wCel + g;
      }
      y += hFila + g * mejor.fEsc;
    }
    celdas.sort(function (a, b) { return a.idx - b.idx; });
    return { celdas: celdas, recorte: mejor.recorte };
  }

  function pxACelda(offsetPx, medidas, indiceBase) {
    var acumulado = 0.0;
    for (var i = 0; i < medidas.length; i++) {
      var tam = medidas[i];
      if (offsetPx < acumulado + tam - 0.01) {
        return { idx: indiceBase + i, off: Math.round(Math.max(0.0, offsetPx - acumulado) * EMU_PER_PX) };
      }
      acumulado += tam;
    }
    return { idx: indiceBase + medidas.length, off: 0 };
  }

  async function prepararRecorteBytes(sourceBlob, wCel, hCel) {
    var img = await loadImageElement(sourceBlob);
    var w = img.naturalWidth || img.width;
    var h = img.naturalHeight || img.height;
    var aspecto = wCel / hCel;
    var sx = 0, sy = 0, sw = w, sh = h;

    if (aspecto > w / h) {
      var nuevoH = w / aspecto;
      sy = (h - nuevoH) * FOCO_RECORTE_Y;
      sh = nuevoH;
    } else {
      var nuevoW = h * aspecto;
      sx = (w - nuevoW) * FOCO_RECORTE_X;
      sw = nuevoW;
    }

    var objetivoW = Math.max(1, Math.round(wCel * DENSIDAD_PX));
    var outW = Math.min(Math.round(sw), objetivoW);
    var outH = Math.max(1, Math.round(outW / aspecto));

    var canvas = document.createElement('canvas');
    canvas.width = outW; canvas.height = outH;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

    var blob = await new Promise(function (res) { canvas.toBlob(res, 'image/jpeg', 0.85); });
    return new Uint8Array(await blob.arrayBuffer());
  }

  async function prepararJpegParaPpt(sourceBlob, maxLado) {
    var img = await loadImageElement(sourceBlob);
    var w = img.naturalWidth || img.width;
    var h = img.naturalHeight || img.height;
    var scale = Math.min(1, (maxLado || 1600) / Math.max(w, h));
    var outW = Math.max(1, Math.round(w * scale));
    var outH = Math.max(1, Math.round(h * scale));
    var canvas = document.createElement('canvas');
    canvas.width = outW; canvas.height = outH;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(img, 0, 0, outW, outH);
    var blob = await new Promise(function (res) { canvas.toBlob(res, 'image/jpeg', 0.86); });
    return { bytes: new Uint8Array(await blob.arrayBuffer()), w: outW, h: outH };
  }

  function readSheetDimensionsPx(sheetXmlStr, coords) {
    var doc = parseXml(sheetXmlStr);
    var sf = doc.getElementsByTagName('sheetFormatPr')[0];
    var defColW = sf && sf.getAttribute('defaultColWidth') ? parseFloat(sf.getAttribute('defaultColWidth')) : 8.43;
    var defRowH = sf && sf.getAttribute('defaultRowHeight') ? parseFloat(sf.getAttribute('defaultRowHeight')) : 15.0;

    var colMap = {};
    var colNodes = doc.getElementsByTagName('col');
    for (var i = 0; i < colNodes.length; i++) {
      var minC = parseInt(colNodes[i].getAttribute('min') || '0', 10);
      var maxC = parseInt(colNodes[i].getAttribute('max') || '0', 10);
      var wAttr = colNodes[i].getAttribute('width');
      if (wAttr !== null && minC && maxC) {
        var wVal = parseFloat(wAttr);
        for (var c = minC; c <= maxC; c++) colMap[c] = wVal;
      }
    }

    var rowMap = {};
    var rowNodes = doc.getElementsByTagName('row');
    for (var r = 0; r < rowNodes.length; r++) {
      var rIdx = parseInt(rowNodes[r].getAttribute('r') || '0', 10);
      var htAttr = rowNodes[r].getAttribute('ht');
      if (rIdx && htAttr !== null) rowMap[rIdx] = parseFloat(htAttr);
    }

    var anchos = [], altos = [];
    for (var col = coords.col_ini; col < coords.col_fin; col++) {
      anchos.push((colMap[col + 1] !== undefined ? colMap[col + 1] : defColW) * 7.0 + 5.0);
    }
    for (var row = coords.row_ini; row < coords.row_fin; row++) {
      altos.push((rowMap[row + 1] !== undefined ? rowMap[row + 1] : defRowH) * 96.0 / 72.0);
    }
    return { anchos: anchos, altos: altos };
  }

  /* Inserta nuevas etiquetas <Relationship .../> soportando tanto <Relationships>...</Relationships> como <Relationships .../> autocerrado */
  function appendRelationshipsXml(relsXmlStr, newRelTags) {
    if (!newRelTags) return relsXmlStr;
    var xml = relsXmlStr || '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
    if (/<\/Relationships>\s*$/.test(xml)) {
      return xml.replace(/<\/Relationships>\s*$/, newRelTags + '</Relationships>');
    }
    if (/<Relationships\b[^>]*\/>/.test(xml)) {
      return xml.replace(/<Relationships\b([^>]*)\/>/, '<Relationships$1>' + newRelTags + '</Relationships>');
    }
    return xml + newRelTags;
  }

  /* Garantiza que la etiqueta raíz <wsDr> o <xdr:wsDr> declare SIEMPRE xmlns:xdr, xmlns:a y xmlns:r en la raíz
     (aunque un logo existente ya tuviera xmlns:a o xmlns:r declarados localmente en un <a:blip> hijo) */
  function normalizeDrawingRootXml(drawXmlStr) {
    var xml = drawXmlStr;
    var m = /<(xdr:wsDr|wsDr)\b([^>]*)>/.exec(xml);
    if (!m) return xml;
    var fullMatch = m[0];
    var tagName = m[1];
    var attrs = m[2] || '';
    var isSelfClosing = /\/\s*>$/.test(fullMatch);
    if (isSelfClosing) attrs = attrs.replace(/\/\s*$/, '');

    if (!/\bxmlns:xdr=/.test(attrs)) {
      attrs += ' xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"';
    }
    if (!/\bxmlns:a=/.test(attrs)) {
      attrs += ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
    }
    if (!/\bxmlns:r=/.test(attrs)) {
      attrs += ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    }

    var replacement = isSelfClosing
      ? ('<' + tagName + attrs + '></' + tagName + '>')
      : ('<' + tagName + attrs + '>');
    return xml.slice(0, m.index) + replacement + xml.slice(m.index + fullMatch.length);
  }

  function nextDrawingShapeId(drawXmlStr) {
    var maxId = 999;
    var re = /\bid="(\d+)"/g;
    var m;
    while ((m = re.exec(drawXmlStr)) !== null) {
      var v = parseInt(m[1], 10);
      if (v > maxId) maxId = v;
    }
    return maxId + 1;
  }

  function setWorksheetTabColorAndDrawing(sheetXmlStr, argbHex, drawingRelId) {
    var xml = sheetXmlStr;
    if (argbHex === 'CLEAR') {
      xml = xml.replace(/<tabColor\b[^>]*\/>/g, '').replace(/<tabColor\b[^>]*>[\s\S]*?<\/tabColor>/g, '');
    } else if (argbHex) {
      var tabTag = '<tabColor rgb="' + argbHex + '"/>';
      if (/<sheetPr\b[^>]*\/>/.test(xml)) {
        xml = xml.replace(/<sheetPr\b([^>]*)\/>/, '<sheetPr$1>' + tabTag + '</sheetPr>');
      } else if (/<sheetPr\b[^>]*>/.test(xml)) {
        if (/<tabColor\b[^>]*\/>/.test(xml)) xml = xml.replace(/<tabColor\b[^>]*\/>/, tabTag);
        else xml = xml.replace(/(<sheetPr\b[^>]*>)/, '$1' + tabTag);
      } else {
        xml = xml.replace(/(<worksheet\b[^>]*>)/, '$1<sheetPr>' + tabTag + '</sheetPr>');
      }
    }
    if (drawingRelId) {
      // Asegurar xmlns:r en la etiqueta raíz <worksheet ...> específicamente (no en hijos)
      var wsMatch = /<worksheet\b([^>]*)>/.exec(xml);
      if (wsMatch && !/\bxmlns:r=/.test(wsMatch[1])) {
        var wsFixed = '<worksheet' + wsMatch[1] + ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">';
        xml = xml.slice(0, wsMatch.index) + wsFixed + xml.slice(wsMatch.index + wsMatch[0].length);
      }
      var drawTag = '<drawing r:id="' + drawingRelId + '"/>';
      if (/<drawing\b[^>]*\/>/.test(xml)) {
        var replacedFirst = false;
        xml = xml.replace(/<drawing\b[^>]*\/>/g, function () {
          if (!replacedFirst) { replacedFirst = true; return drawTag; }
          return '';
        });
      } else {
        // Orden estricto ISO/IEC 29500 CT_Worksheet: <drawing> va antes del primero de estos elementos si existen
        var afterDrawingTags = ['legacyDrawing', 'legacyDrawingHF', 'picture', 'oleObjects', 'controls', 'webPublishItems', 'tableParts', 'extLst'];
        var earliestIdx = -1;
        for (var ti = 0; ti < afterDrawingTags.length; ti++) {
          var reTag = new RegExp('<' + afterDrawingTags[ti] + '\b');
          var tm = reTag.exec(xml);
          if (tm && (earliestIdx === -1 || tm.index < earliestIdx)) {
            earliestIdx = tm.index;
          }
        }
        if (earliestIdx !== -1) {
          xml = xml.slice(0, earliestIdx) + drawTag + xml.slice(earliestIdx);
        } else {
          xml = xml.replace('</worksheet>', drawTag + '</worksheet>');
        }
      }
    }
    return xml;
  }

  /* ---------- Quitar colores de pestañas en un Excel ya terminado (Sin IA) ---------- */
  window.cleanExcelTabColorsFile = async function (event) {
    var file = event.target.files && event.target.files[0];
    if (!file) return;
    try {
      await prepareExportFolderAccess();
      setStatus('Quitando colores de pestañas del Excel…');
      var buf = await file.arrayBuffer();
      var pkg = await MiniZip.unzip(buf);
      var cleaned = 0;
      pkg.files.forEach(function (_val, path) {
        if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(path)) {
          var xml = pkg.getText(path);
          if (xml && /<tabColor\b/.test(xml)) {
            pkg.setText(path, setWorksheetTabColorAndDrawing(xml, 'CLEAR', null));
            cleaned++;
          }
        }
      });
      var outBytes = await MiniZip.zip(pkg.files, pkg.order);
      var cleanName = file.name.replace(/\.xlsx$/i, '') + '_LIMPIO.xlsx';
      var savedWhere = await saveOutputBlob(new Blob([outBytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), cleanName);
      setStatus('¡Listo! Se quitaron los colores de ' + cleaned + ' pestaña(s) → ' + savedWhere);
    } catch (err) {
      setStatus('No se pudo limpiar el Excel: ' + (err.message || err), true);
    } finally {
      event.target.value = '';
    }
  };

  function ensureContentTypes(ctXmlStr, newDrawingPaths, hasJpeg) {
    var xml = ctXmlStr;
    if (hasJpeg && !/<Default\b[^>]*\bExtension="jpeg"/i.test(xml)) {
      xml = xml.replace(/(<Types\b[^>]*>)/, '$1<Default Extension="jpeg" ContentType="image/jpeg"/>');
    }
    newDrawingPaths.forEach(function (dp) {
      var partName = '/' + dp.replace(/^\/+/, '');
      if (xml.indexOf('PartName="' + partName + '"') === -1) {
        xml = xml.replace('</Types>', '<Override PartName="' + partName + '" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>');
      }
    });
    return xml;
  }

  function findNextNumber(pkg, prefix, suffixRegex) {
    var maxN = 0;
    pkg.files.forEach(function (_val, name) {
      if (name.startsWith(prefix)) {
        var m = suffixRegex.exec(name);
        if (m) maxN = Math.max(maxN, parseInt(m[1], 10));
      }
    });
    return maxN + 1;
  }

  function buildTwoCellAnchorXml(picId, rId, fromCell, toCell) {
    return (
      '<xdr:twoCellAnchor editAs="oneCell">' +
        '<xdr:from><xdr:col>' + fromCell.idx + '</xdr:col><xdr:colOff>' + fromCell.off + '</xdr:colOff><xdr:row>' + fromCell.rowIdx + '</xdr:row><xdr:rowOff>' + fromCell.rowOff + '</xdr:rowOff></xdr:from>' +
        '<xdr:to><xdr:col>' + toCell.idx + '</xdr:col><xdr:colOff>' + toCell.off + '</xdr:colOff><xdr:row>' + toCell.rowIdx + '</xdr:row><xdr:rowOff>' + toCell.rowOff + '</xdr:rowOff></xdr:to>' +
        '<xdr:pic>' +
          '<xdr:nvPicPr><xdr:cNvPr id="' + picId + '" name="Picture ' + picId + '"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>' +
          '<xdr:blipFill>' +
            '<a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="' + rId + '" cstate="print"/>' +
            '<a:stretch><a:fillRect/></a:stretch>' +
          '</xdr:blipFill>' +
          '<xdr:spPr>' +
            '<a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></a:xfrm>' +
            '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>' +
          '</xdr:spPr>' +
        '</xdr:pic>' +
        '<xdr:clientData/>' +
      '</xdr:twoCellAnchor>'
    );
  }

  function extractExistingImagesInBlock(pkg, drawingPath, coords) {
    var drawXml = drawingPath ? pkg.getText(drawingPath) : null;
    if (!drawXml) return { manualBlobs: [], anchorElements: [] };
    var relsPath = relsPathFor(drawingPath);
    var relsXml = pkg.getText(relsPath);
    var relTargets = {};
    if (relsXml) {
      var rDoc = parseXml(relsXml);
      var rNodes = rDoc.getElementsByTagName('Relationship');
      for (var i = 0; i < rNodes.length; i++) {
        relTargets[rNodes[i].getAttribute('Id')] = resolveRelPath(drawingPath, rNodes[i].getAttribute('Target'));
      }
    }

    var doc = parseXml(drawXml);
    var children = Array.from(doc.documentElement.childNodes).filter(function (n) { return n.nodeType === 1; });
    var matchedBlobs = [], matchedNodes = [];

    children.forEach(function (anchor) {
      var localName = anchor.localName || anchor.nodeName.split(':').pop();
      if (localName !== 'twoCellAnchor' && localName !== 'oneCellAnchor') return;
      var fromNode = Array.from(anchor.childNodes).find(function (n) { return (n.localName || n.nodeName.split(':').pop()) === 'from'; });
      if (!fromNode) return;
      var rowNode = Array.from(fromNode.childNodes).find(function (n) { return (n.localName || n.nodeName.split(':').pop()) === 'row'; });
      if (!rowNode) return;
      var rowVal = parseInt(rowNode.textContent || '-1', 10);
      if (rowVal >= coords.row_ini && rowVal < coords.row_fin) {
        var blip = anchor.getElementsByTagName('a:blip')[0] || anchor.getElementsByTagName('blip')[0];
        var embedId = blip ? (blip.getAttribute('r:embed') || blip.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed')) : null;
        var mediaPath = embedId ? relTargets[embedId] : null;
        if (mediaPath && pkg.files.has(mediaPath)) {
          var bytes = pkg.files.get(mediaPath);
          var mime = /\.png$/i.test(mediaPath) ? 'image/png' : 'image/jpeg';
          matchedBlobs.push(new Blob([bytes], { type: mime }));
          matchedNodes.push(anchor);
        }
      }
    });

    return { doc: doc, manualBlobs: matchedBlobs, anchorElements: matchedNodes };
  }

  /* ---------- UI Helpers ---------- */
  function setStatus(msg, isError) {
    var box = el('fia-status');
    if (!box) return;
    box.textContent = msg || '';
    box.style.color = isError ? 'var(--red)' : 'var(--ink-2)';
  }

  function setProgress(pct, label) {
    var wrap = el('fia-progress-wrap');
    var bar = el('fia-progress-bar');
    var txt = el('fia-progress-text');
    if (!wrap || !bar || !txt) return;
    if (pct === null) { wrap.classList.add('hidden'); return; }
    wrap.classList.remove('hidden');
    bar.style.width = Math.max(2, Math.min(100, Math.round(pct))) + '%';
    txt.textContent = label || '';
  }

  window.initFotosIaForDrawer = function (udaObj) {
    var nextCode = udaObj ? udaObj.uda : null;
    state.udaObj = udaObj || null;
    if (state.udaCode === nextCode) {
      updateCacheBadge();
      restoreSavedExportFolder();
      renderFotosIaSummary();
      return;
    }
    if (typeof window.closeFiaPhotoViewer === 'function') window.closeFiaPhotoViewer();
    state.photos.forEach(function (p) { if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl); });
    state.udaCode = nextCode;
    state.excelFile = null;
    state.excelBuffer = null;
    state.catalog = {};
    state.sheetOrder = [];
    state.sheetMeta = {};
    state.photos = [];
    state.filterView = 'ALL';
    state.lastReportText = '';

    var exIn = el('fia-excel-input'); if (exIn) exIn.value = '';
    var phIn = el('fia-photos-input'); if (phIn) phIn.value = '';
    var exName = el('fia-excel-name'); if (exName) exName.textContent = 'Seleccionar o arrastrar .xlsx';
    var phName = el('fia-photos-count'); if (phName) phName.textContent = 'Seleccionar o arrastrar fotos';
    setProgress(null);
    updateCacheBadge();
    restoreSavedExportFolder();
    setStatus('');
    renderFotosIaSummary();
    renderFotosIaGrid();
  };

  async function processExcelFile(file) {
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) {
      setStatus('Selecciona un archivo en formato .xlsx (Excel moderno).', true);
      return;
    }
    try {
      setStatus('Leyendo catálogo de pestañas del Excel…');
      var buf = await file.arrayBuffer();
      var info = await inspectWorkbook(buf);
      state.excelFile = file;
      state.excelBuffer = buf;
      state.catalog = info.catalog;
      state.sheetOrder = info.order;
      state.sheetMeta = info.meta;

      el('fia-excel-name').textContent = file.name + ' · ' + info.order.length + ' conceptos';
      applyCacheToLoadedPhotos();
      setStatus('Excel listo (' + info.order.length + ' conceptos).');
      renderFotosIaSummary();
      renderFotosIaGrid();
    } catch (err) {
      setStatus(err.message || 'No se pudo leer el Excel.', true);
    }
  }

  window.onFiaExcelSelected = async function (event) {
    var file = event.target.files && event.target.files[0];
    if (!file) return;
    await processExcelFile(file);
    event.target.value = '';
  };

  function applyCacheToLoadedPhotos() {
    var cache = loadCache();
    var hasCatalog = state.sheetOrder.length > 0;
    state.photos.forEach(function (p) {
      if (p.omitLocal || p.manualEdit) return;
      var hit = findCacheHit(cache, p);
      if (!hit) return;

      var rawAsig = Array.isArray(hit.asignaciones) ? hit.asignaciones : [];
      var normAsig = [];
      if (hasCatalog) {
        var seen = {};
        rawAsig.forEach(function (a) {
          var k = normalizeClave(a.clave_concepto, state.catalog);
          if (k && !seen[k]) {
            seen[k] = true;
            normAsig.push({ clave_concepto: k, confianza: parseInt(a.confianza, 10) || 0, motivo: a.motivo || '' });
          }
        });
      } else {
        normAsig = rawAsig.slice();
      }

      p.es_evidencia_obra = hit.es_evidencia_obra !== false;
      p.fecha_foto = hit.fecha_foto || '';
      p.tipo = hit.tipo_bloque === 'CROQUIS' ? 'CROQUIS' : 'REPORTE';
      p.descripcion = hit.descripcion || '';
      p.es_duplicada = !!hit.es_duplicada;
      p.asignaciones = normAsig;
      p.adicionales = Array.isArray(hit.adicionales) ? hit.adicionales.slice() : [];
      p.busco_adicionales = !!hit.busco_adicionales;
      p.tiene_clasificacion_excel = !!hit.tiene_clasificacion_excel;
      p.analyzed = true;
    });
  }

  async function processPhotoFiles(rawFiles, appendMode, opts) {
    var files = Array.from(rawFiles || []).filter(function (f) {
      return /\.(jpe?g|png|webp)$/i.test(f.name) || /^image\/(jpeg|png|webp)$/i.test(f.type || '');
    });
    if (!files.length) return;
    files.sort(function (a, b) { return naturalSortNames(a.name, b.name); });

    setStatus('Calculando huellas y filtrando idénticas…');
    setProgress(5, 'Preparando ' + files.length + ' fotos…');

    var seenHashes = [];
    var seenFingerprints = {};

    if (appendMode && state.photos.length) {
      state.photos.forEach(function (p) {
        seenFingerprints[p.fingerprint] = p.name;
        if (!p.omitLocal && p.dhash) seenHashes.push({ hash: p.dhash, name: p.name });
      });
    } else {
      state.photos.forEach(function (p) { if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl); });
      state.photos = [];
    }

    var baseIdx = state.photos.length;
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      try {
        var fp = await computeFingerprint(f);
        var img = await loadImageElement(f);
        var dh = computeDhashFromImage(img);
        var dupOf = null;
        var dupExact = false;
        if (seenFingerprints[fp]) {
          dupOf = seenFingerprints[fp];
          dupExact = true;
        } else {
          for (var j = 0; j < seenHashes.length; j++) {
            if (hammingDistance(dh, seenHashes[j].hash) <= UMBRAL_DUPLICADO_LOCAL) {
              dupOf = seenHashes[j].name;
              break;
            }
          }
        }
        if (!dupOf) {
          seenFingerprints[fp] = f.name;
          seenHashes.push({ hash: dh, name: f.name });
        }

        state.photos.push({
          id: 'p_' + (baseIdx + i) + '_' + Date.now(),
          file: f,
          name: f.name,
          fingerprint: fp,
          dhash: dh,
          width: img.naturalWidth || img.width,
          height: img.naturalHeight || img.height,
          thumbUrl: URL.createObjectURL(f),
          omitLocal: !!dupOf,
          dupOf: dupOf,
          es_evidencia_obra: true,
          fecha_foto: '',
          tipo: 'REPORTE',
          descripcion: dupOf ? ((dupExact ? 'Archivo idéntico a ' : 'Foto repetida de ') + dupOf) : 'Pendiente de análisis',
          es_duplicada: false,
          asignaciones: [],
          adicionales: [],
          busco_adicionales: false,
          tiene_clasificacion_excel: false,
          analyzed: false,
          manualEdit: false
        });
      } catch (e) {}
      if (i % 5 === 0 || i === files.length - 1) {
        setProgress(((i + 1) / files.length) * 100, 'Leyendo foto ' + (i + 1) + ' de ' + files.length + '…');
        await sleep(0);
      }
    }

    applyCacheToLoadedPhotos();
    setProgress(null);

    var unicas = state.photos.filter(function (p) { return !p.omitLocal; }).length;
    var rep = state.photos.length - unicas;
    var enCache = state.photos.filter(function (p) { return !p.omitLocal && p.analyzed; }).length;
    el('fia-photos-count').textContent = state.photos.length + ' fotos (' + unicas + ' únicas, ' + rep + ' repetidas)';
    setStatus(unicas + ' únicas' + (rep ? (' · ' + rep + ' idénticas omitidas') : '') + (enCache ? (' · ' + enCache + ' en memoria') : ''));
    renderFotosIaSummary();
    renderFotosIaGrid();

    // Respaldar en segundo plano las fotos únicas nuevas hacia la carpeta de Drive de esta UDA
    var skipDriveSync = !!(opts && opts.skipDriveSync);
    if (!skipDriveSync && state.udaCode && window.EvidenciasDrive && typeof window.EvidenciasDrive.uploadUniqueFromFotosIa === 'function') {
      var newlyAddedUnique = state.photos.slice(baseIdx).filter(function (p) { return !p.omitLocal && p.file; });
      if (newlyAddedUnique.length) {
        window.EvidenciasDrive.uploadUniqueFromFotosIa(state.udaCode, newlyAddedUnique, function (msg) {
          var badge = el('fia-drive-sync-status');
          if (badge) badge.textContent = msg;
        });
      }
    }
  }

  function base64ToFile(b64, name, mimeType) {
    var bin = atob(b64);
    var len = bin.length;
    var bytes = new Uint8Array(len);
    for (var i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], name || 'foto.jpg', { type: mimeType || 'image/jpeg' });
  }

  window.loadFiaPhotosFromDrive = async function () {
    if (!state.udaCode) return setStatus('Abre primero una asignación para cargar su carpeta de Drive.', true);
    if (state.running) return;
    var btn = el('btn-fia-load-drive');
    if (btn) btn.disabled = true;
    setStatus('Consultando carpeta de fotos en Google Drive…');
    setProgress(5, 'Leyendo carpeta de Drive…');
    try {
      var res = await api('provider-photos-list', { uda: state.udaCode });
      if (res.notConfigured) {
        setProgress(null);
        setStatus(res.error || 'Google Drive no está configurado.', true);
        return;
      }
      var list = Array.isArray(res.files) ? res.files : [];
      if (!list.length) {
        setProgress(null);
        setStatus('La carpeta de esta asignación en Drive todavía no tiene fotos.');
        return;
      }

      // Evitar re-descargar fotos que ya están cargadas en Fotos IA
      var existingDhashes = state.photos.map(function (p) { return p.dhash; }).filter(Boolean);
      var toFetch = list.filter(function (f) {
        var dh = (f.dhash && f.dhash.length === 128) ? f.dhash : ((String(f.description || '').match(/dhash:([01]{128})/) || [])[1] || '');
        if (!dh) return true;
        return !existingDhashes.some(function (eh) { return hammingDistance(dh, eh) <= UMBRAL_DUPLICADO_LOCAL; });
      });

      if (!toFetch.length) {
        setProgress(null);
        setStatus('Todas las fotos de la carpeta Drive (' + list.length + ') ya están cargadas aquí.');
        return;
      }

      var downloaded = [];
      var done = 0;
      var cursor = 0;
      var CONCURRENCY = 3;

      async function dlWorker() {
        while (true) {
          var idx = cursor++;
          if (idx >= toFetch.length) break;
          var item = toFetch[idx];
          try {
            var dl = await api('provider-photo-download', { uda: state.udaCode, fileId: item.id });
            if (dl.ok && dl.data) {
              downloaded.push(base64ToFile(dl.data, dl.name || item.name || ('drive_' + (idx + 1) + '.jpg'), dl.mimeType || 'image/jpeg'));
            }
          } catch (_) {}
          done++;
          setProgress(10 + Math.round((done / toFetch.length) * 80), 'Descargando ' + done + ' de ' + toFetch.length + ' foto(s) de Drive…');
        }
      }

      var workers = [];
      for (var w = 0; w < Math.min(CONCURRENCY, toFetch.length); w++) workers.push(dlWorker());
      await Promise.all(workers);

      if (!downloaded.length) {
        setProgress(null);
        setStatus('No se pudieron descargar las fotos de Drive. Intenta de nuevo.', true);
        return;
      }

      await processPhotoFiles(downloaded, state.photos.length > 0, { skipDriveSync: true });
      var badge = el('fia-drive-sync-status');
      if (badge) badge.textContent = downloaded.length + ' foto(s) cargadas desde carpeta Drive.';
    } catch (err) {
      setProgress(null);
      setStatus(err.message || 'Error al cargar fotos desde Google Drive.', true);
    } finally {
      if (btn) btn.disabled = false;
    }
  };

  window.onFiaPhotosSelected = async function (event) {
    var files = Array.from(event.target.files || []);
    if (!files.length) return;
    // Si ya había fotos cargadas, sumar las nuevas sin borrar las anteriores
    await processPhotoFiles(files, state.photos.length > 0);
    event.target.value = '';
  };

  /* ---------- Clasificación por Lotes con Gemini (/api/classify-photos) ---------- */
  function getTempApiKey() {
    var inp = el('fia-api-key');
    if (inp && inp.value.trim()) {
      try { sessionStorage.setItem(KEY_STORAGE, inp.value.trim()); } catch (e) {}
      return inp.value.trim();
    }
    try { return sessionStorage.getItem(KEY_STORAGE) || ''; } catch (e) { return ''; }
  }

  window.runFotosIaClassification = async function () {
    if (state.running) return;
    if (!state.photos.length) return setStatus('Primero selecciona las fotos de la obra.', true);

    var hasCatalog = state.sheetOrder.length > 0;
    var cfg = getConfig();

    // Candado previo anti-duplicados antes de iniciar llamadas a Gemini
    var activeFingerprints = {};
    var activeVisualHashes = [];
    state.photos.forEach(function (p) {
      if (p.omitLocal || p.manualEdit) return;
      if (activeFingerprints[p.fingerprint]) {
        p.omitLocal = true;
        p.dupOf = activeFingerprints[p.fingerprint];
        p.descripcion = 'Archivo idéntico a ' + p.dupOf;
        return;
      }
      for (var k = 0; k < activeVisualHashes.length; k++) {
        if (hammingDistance(p.dhash, activeVisualHashes[k].hash) <= UMBRAL_DUPLICADO_LOCAL) {
          p.omitLocal = true;
          p.dupOf = activeVisualHashes[k].name;
          p.descripcion = 'Foto repetida de ' + p.dupOf;
          return;
        }
      }
      activeFingerprints[p.fingerprint] = p.name;
      activeVisualHashes.push({ hash: p.dhash, name: p.name });
    });

    var pendientes = state.photos.filter(function (p) {
      if (p.omitLocal || p.manualEdit) return false;
      if (!p.analyzed) return true;
      if (hasCatalog && !p.tiene_clasificacion_excel) return true;
      return false;
    });

    if (!pendientes.length) {
      setStatus('Todas las fotos únicas ya están en memoria. ¡0 llamadas extra a la IA! Revisa abajo o descarga Excel / PowerPoint.');
      renderFotosIaSummary();
      renderFotosIaGrid();
      return;
    }

    state.running = true;
    state.abortRequested = false;
    updateActionButtons();

    var cache = loadCache();
    var totalLotes = Math.ceil(pendientes.length / TAMANO_LOTE);
    var esperasSeg = [10, 20, 35, 50];
    var fallidas = 0;

    try {
      for (var li = 0; li < totalLotes; li++) {
        if (state.abortRequested) {
          setStatus('Análisis detenido. Todo lo analizado hasta aquí quedó guardado en memoria.', true);
          break;
        }
        var lote = pendientes.slice(li * TAMANO_LOTE, (li + 1) * TAMANO_LOTE);
        setProgress(Math.round((li / totalLotes) * 100), 'Analizando lote ' + (li + 1) + ' de ' + totalLotes + ' (' + lote.length + ' fotos) con ' + cfg.modelo + '…');
        setStatus('Clasificando con IA lote ' + (li + 1) + '/' + totalLotes + '…');

        var payloadPhotos = [];
        for (var pi = 0; pi < lote.length; pi++) {
          var imgEl = await loadImageElement(lote[pi].file);
          payloadPhotos.push({ name: lote[pi].name, mimeType: 'image/jpeg', data: buildAiThumbnailBase64(imgEl) });
        }

        var resultados = null;
        var lastError = '';
        for (var intento = 0; intento < MAX_REINTENTOS; intento++) {
          if (state.abortRequested) break;
          try {
            var headers = { 'Content-Type': 'application/json' };
            var tempKey = getTempApiKey();
            if (tempKey) headers['x-gemini-key'] = tempKey;

            var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
            state.abortController = ctrl;
            var resp = await fetch('/api/classify-photos', {
              method: 'POST',
              headers: headers,
              credentials: 'same-origin',
              signal: ctrl ? ctrl.signal : undefined,
              body: JSON.stringify({ catalog: hasCatalog ? state.catalog : {}, photos: payloadPhotos, model: cfg.modelo, batchIndex: li })
            });
            state.abortController = null;
            var data = await resp.json().catch(function () { return {}; });

            if (!resp.ok) {
              if (data.code === 'MISSING_GEMINI_KEY') {
                var keyWrap = el('fia-key-box');
                if (keyWrap) keyWrap.classList.remove('hidden');
                throw new Error(data.error);
              }
              lastError = data.error || ('Error HTTP ' + resp.status);
              if (data.retryable && intento < MAX_REINTENTOS - 1) {
                var waitS = esperasSeg[Math.min(intento, esperasSeg.length - 1)];
                setStatus('Servidor IA ocupado (intento ' + (intento + 1) + '/' + MAX_REINTENTOS + '). Reintentando en ' + waitS + 's…');
                await sleep(waitS * 1000);
                continue;
              }
              throw new Error(lastError);
            }

            resultados = Array.isArray(data.resultados) ? data.resultados : [];
            state.detectedTotalKeys = parseInt(data.totalKeys, 10) || 1;
            state.lastKeySlot = parseInt(data.keySlot, 10) || 1;
            break;
          } catch (err) {
            state.abortController = null;
            if (state.abortRequested || (err && err.name === 'AbortError')) break;
            lastError = err.message || 'Error de red';
            if (/GEMINI_API_KEY|Configura/.test(lastError)) {
              state.running = false;
              setProgress(null);
              updateActionButtons();
              setStatus(lastError, true);
              return;
            }
            if (intento < MAX_REINTENTOS - 1) {
              var wS = esperasSeg[Math.min(intento, esperasSeg.length - 1)];
              setStatus('Reintentando lote tras error temporal (' + lastError + ') en ' + wS + 's…');
              await sleep(wS * 1000);
            }
          }
        }

        if (state.abortRequested) {
          setStatus('Análisis detenido. Todo lo analizado hasta aquí quedó guardado en memoria.', true);
          break;
        }
        if (!resultados) {
          fallidas += lote.length;
          setStatus('Aviso: un lote falló (' + lastError + '). Continuando…', true);
          continue;
        }

        var byName = {};
        resultados.forEach(function (r) { if (r && r.nombre_archivo) byName[r.nombre_archivo] = r; });

        lote.forEach(function (p) {
          var r = byName[p.name];
          if (!r) { fallidas++; return; }

          var listaAsig = [];
          var seen = {};
          if (hasCatalog && Array.isArray(r.asignaciones)) {
            r.asignaciones.forEach(function (a) {
              var kNorm = normalizeClave(a.clave_concepto, state.catalog);
              if (kNorm && !seen[kNorm]) {
                seen[kNorm] = true;
                listaAsig.push({
                  clave_concepto: kNorm,
                  confianza: Math.max(0, Math.min(100, parseInt(a.confianza, 10) || 0)),
                  motivo: a.motivo || ''
                });
              }
            });
          }

          p.es_evidencia_obra = r.es_evidencia_obra !== false;
          p.fecha_foto = r.fecha_foto || '';
          p.tipo = r.tipo_bloque === 'CROQUIS' ? 'CROQUIS' : 'REPORTE';
          p.descripcion = r.descripcion || '';
          p.es_duplicada = !!r.es_duplicada;
          p.asignaciones = listaAsig;
          p.tiene_clasificacion_excel = hasCatalog;
          p.analyzed = true;

          cache[p.fingerprint] = {
            nombre: p.name,
            es_evidencia_obra: p.es_evidencia_obra,
            fecha_foto: p.fecha_foto,
            tipo_bloque: p.tipo,
            descripcion: p.descripcion,
            es_duplicada: p.es_duplicada,
            asignaciones: listaAsig,
            adicionales: p.adicionales || [],
            busco_adicionales: !!p.busco_adicionales,
            tiene_clasificacion_excel: hasCatalog
          };
        });

        saveCache(cache);
        renderFotosIaSummary();
        renderFotosIaGrid();

        if (li < totalLotes - 1 && !state.abortRequested) {
          var pauseMs = (state.detectedTotalKeys && state.detectedTotalKeys >= 2)
            ? Math.max(400, Math.round(PAUSA_ENTRE_LOTES_MS / Math.min(4, state.detectedTotalKeys)))
            : PAUSA_ENTRE_LOTES_MS;
          var keyTag = (state.detectedTotalKeys && state.detectedTotalKeys > 1)
            ? (' · Key ' + state.lastKeySlot + '/' + state.detectedTotalKeys)
            : '';
          setProgress(Math.round(((li + 1) / totalLotes) * 100), 'Lote ' + (li + 1) + '/' + totalLotes + ' listo' + keyTag + '…');
          await sleep(pauseMs);
        }
      }

      setProgress(100, 'Análisis completado');
      setTimeout(function () { setProgress(null); }, 1400);
      if (!state.abortRequested) {
        setStatus(
          fallidas
            ? ('Terminado con ' + fallidas + ' foto(s) pendientes. Pulsa Analizar de nuevo para reintentar solo las faltantes.')
            : '¡Análisis IA listo y guardado en memoria! Revisa o ajusta conceptos abajo y descarga tu Excel y/o PowerPoint.'
        );
      }
    } finally {
      state.abortController = null;
      cancelActiveSleep();
      state.running = false;
      updateActionButtons();
      renderFotosIaSummary();
      renderFotosIaGrid();
    }
  };

  window.stopFotosIaClassification = function () {
    state.abortRequested = true;
    try { if (state.abortController) state.abortController.abort(); } catch (e) {}
    state.abortController = null;
    cancelActiveSleep();
    setProgress(null);
    setStatus('Análisis detenido. Todo lo analizado hasta aquí quedó guardado en memoria.', true);
  };

  window.clearFotosIaCache = function () {
    if (!confirm('¿Borrar la memoria de clasificación IA de esta UDA?')) return;
    try { localStorage.removeItem(cacheKey()); } catch (e) {}
    state.photos.forEach(function (p) {
      if (!p.omitLocal) {
        p.analyzed = false; p.manualEdit = false; p.asignaciones = [];
        p.adicionales = []; p.busco_adicionales = false;
        p.tiene_clasificacion_excel = false; p.es_duplicada = false;
        p.es_evidencia_obra = true; p.fecha_foto = '';
        p.descripcion = 'Pendiente de analizar con IA';
      }
    });
    updateCacheBadge();
    setStatus('Memoria limpiada.');
    renderFotosIaSummary();
    renderFotosIaGrid();
  };

  /* ---------- Clasificación visual de cada foto (Multi-concepto) ---------- */
  function maxConfOf(p) {
    if (!p.asignaciones || !p.asignaciones.length) return 0;
    return Math.max.apply(null, p.asignaciones.map(function (a) { return a.confianza || 0; }));
  }

  function photoBucket(p) {
    var cfg = getConfig();
    if (p.omitLocal || p.es_duplicada || !p.es_evidencia_obra) return 'OMITTED';
    if (!p.analyzed) return 'UNASSIGNED';
    if (!state.sheetOrder.length) return 'BLUE';
    var maxC = maxConfOf(p);
    if (maxC >= cfg.umbralAlta) return 'BLUE';
    if (maxC >= cfg.umbralMinima) return 'YELLOW';
    return 'UNASSIGNED';
  }

  window.setFiaFilter = function (f) {
    state.filterView = f;
    renderFotosIaSummary();
    renderFotosIaGrid();
  };

  function updateActionButtons() {
    var btnRun = el('btn-fia-run');
    var btnStop = el('btn-fia-stop');
    var btnExcel = el('btn-fia-export-excel');
    var btnPpt = el('btn-fia-export-ppt');
    if (btnRun) btnRun.disabled = state.running || !state.photos.length;
    if (btnStop) btnStop.classList.toggle('hidden', !state.running);
    if (btnExcel) {
      var anyForExcel = state.excelBuffer && state.photos.some(function (p) {
        var b = photoBucket(p);
        return b === 'BLUE' || b === 'YELLOW';
      });
      btnExcel.disabled = state.running || !anyForExcel;
    }
    if (btnPpt) {
      var anyForPpt = state.photos.some(function (p) {
        return !p.omitLocal && !p.es_duplicada && p.es_evidencia_obra;
      });
      btnPpt.disabled = state.running || !anyForPpt;
    }
    var btnAdic = el('btn-fia-adicionales');
    if (btnAdic) {
      var unassCount = getUnassignedWorkPhotos().length;
      btnAdic.disabled = state.running || !unassCount;
      btnAdic.innerHTML = '<i class="fa-solid fa-magnifying-glass"></i> Buscar adicionales' + (unassCount ? (' (' + unassCount + ')') : '');
    }
    renderAdicionalesSummary();
  }

  function renderFotosIaSummary() {
    updateActionButtons();
    var host = el('fia-summary-chips');
    if (!host) return;
    var counts = { ALL: state.photos.length, BLUE: 0, YELLOW: 0, UNASSIGNED: 0, OMITTED: 0 };
    state.photos.forEach(function (p) { var b = photoBucket(p); counts[b] = (counts[b] || 0) + 1; });

    var tabs = [
      ['ALL', 'Todas', counts.ALL, ''],
      ['BLUE', state.sheetOrder.length ? 'Azul' : 'Válidas', counts.BLUE, 'fia-chip-blue'],
      ['YELLOW', 'Amarillas', counts.YELLOW, 'fia-chip-yellow'],
      ['UNASSIGNED', 'Sin asignar', counts.UNASSIGNED, 'fia-chip-gray'],
      ['OMITTED', 'Repetidas / Ajenas', counts.OMITTED, 'fia-chip-muted']
    ];

    host.innerHTML = tabs.map(function (t) {
      var active = state.filterView === t[0] ? ' on' : '';
      return '<button type="button" class="fia-chip ' + t[3] + active + '" data-fia-filter="' + t[0] + '">' +
        esc(t[1]) + ' <b>' + t[2] + '</b></button>';
    }).join('');
  }

  function renderFotosIaGrid() {
    var grid = el('fia-grid');
    if (!grid) return;
    if (!state.photos.length) {
      grid.innerHTML = '<div class="fia-empty">Sin fotos cargadas.</div>';
      return;
    }

    var cfg = getConfig();
    var filtered = state.photos.filter(function (p) {
      return state.filterView === 'ALL' ? true : photoBucket(p) === state.filterView;
    });
    if (!filtered.length) {
      grid.innerHTML = '<div class="fia-empty">No hay fotos en esta categoría.</div>';
      return;
    }

    var addOptHtml = '<option value="">+ Agregar concepto…</option>' +
      state.sheetOrder.map(function (k) {
        var d = state.catalog[k] || '';
        return '<option value="' + esc(k) + '">' + esc(k) + ' · ' + esc(d.length > 38 ? d.slice(0, 38) + '…' : d) + '</option>';
      }).join('');

    grid.innerHTML = filtered.map(function (p) {
      var b = photoBucket(p);
      var maxC = maxConfOf(p);
      var badgeCls = b === 'BLUE' ? 'pill-blue' : (b === 'YELLOW' ? 'pill-amber' : (b === 'OMITTED' ? 'pill-gray' : 'pill-red'));
      var badgeTxt = p.omitLocal
        ? 'Repetida local'
        : (!p.es_evidencia_obra ? 'Ajena a obra' : (p.es_duplicada ? 'Duplicada IA' : (!p.analyzed ? 'Pendiente IA' : (state.sheetOrder.length ? (maxC + '%') : 'Evidencia'))));

      var pillsHtml = (p.asignaciones || []).map(function (a) {
        var pCls = a.confianza >= cfg.umbralAlta ? 'pill-blue' : (a.confianza >= cfg.umbralMinima ? 'pill-amber' : 'pill-gray');
        return '<span class="pill ' + pCls + ' fia-asig-pill" title="' + esc(a.motivo || '') + '">' +
          esc(a.clave_concepto) + ' (' + a.confianza + '%) ' +
          '<button type="button" class="fia-rm-asig" data-rm-clave="' + esc(a.clave_concepto) + '" aria-label="Quitar">&times;</button>' +
        '</span>';
      }).join('') + (p.adicionales || []).map(function (a) {
        return '<span class="pill pill-green fia-asig-pill" title="Adicional Preciario: ' + esc(a.motivo || '') + '">★ ' +
          esc(a.clave_concepto) + ' (' + a.confianza + '%)</span>';
      }).join('');

      var includeChecked = !(p.omitLocal || p.es_duplicada || !p.es_evidencia_obra);
      var isViewing = state.viewerPhotoId === p.id ? ' is-viewing' : '';

      return '<article class="fia-card fia-b-' + b.toLowerCase() + isViewing + '" data-photo-id="' + esc(p.id) + '">' +
        '<div class="fia-thumb-wrap" data-open-viewer="' + esc(p.id) + '" title="Clic para abrir vista previa a la izquierda">' +
          '<img data-fia-thumb="1" alt="' + esc(p.name) + '" loading="lazy">' +
          '<span class="fia-zoom-hint"><i class="fa-solid fa-magnifying-glass"></i> Ver</span>' +
          '<span class="pill ' + badgeCls + ' fia-conf-badge">' + esc(badgeTxt) + '</span>' +
          (p.fecha_foto ? ('<span class="fia-date-badge">' + esc(p.fecha_foto.slice(0, 16)) + '</span>') : '') +
        '</div>' +
        '<div class="fia-card-body">' +
          '<div class="fia-fname" title="' + esc(p.name) + '">' + esc(p.name) + '</div>' +
          '<div class="fia-desc">' + esc(p.descripcion || '') + '</div>' +
          (pillsHtml ? ('<div class="fia-asig-list">' + pillsHtml + '</div>') : '') +
          '<div class="fia-controls">' +
            (state.sheetOrder.length ? ('<select class="fia-add-sheet" aria-label="Agregar concepto">' + addOptHtml + '</select>') : '') +
            '<div class="fia-row-2">' +
              '<select class="fia-sel-tipo" aria-label="Bloque destino">' +
                '<option value="REPORTE"' + (p.tipo === 'REPORTE' ? ' selected' : '') + '>Reporte</option>' +
                '<option value="CROQUIS"' + (p.tipo === 'CROQUIS' ? ' selected' : '') + '>Croquis</option>' +
              '</select>' +
              '<label class="fia-inc-chk"><input type="checkbox" class="fia-chk-use"' + (includeChecked ? ' checked' : '') + '> Usar</label>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</article>';
    }).join('');

    // Asignar blob: URL directo por propiedad DOM (evita que DOMPurify elimine src="blob:...")
    var byId = {};
    for (var pi = 0; pi < filtered.length; pi++) byId[filtered[pi].id] = filtered[pi];
    var cards = grid.querySelectorAll('.fia-card[data-photo-id]');
    for (var ci = 0; ci < cards.length; ci++) {
      var pid = cards[ci].getAttribute('data-photo-id');
      var ph = byId[pid];
      var imgNode = cards[ci].querySelector('img[data-fia-thumb]');
      if (ph && ph.thumbUrl && imgNode) imgNode.src = ph.thumbUrl;
    }

    if (state.viewerPhotoId) syncFiaPhotoViewer();
  }

  function wireFotosIaEvents() {
    var root = el('tab-fotos-ia');
    if (!root || root.dataset.wired === '1') return;
    root.dataset.wired = '1';

    root.addEventListener('click', function (e) {
      var chip = e.target.closest('[data-fia-filter]');
      if (chip) { window.setFiaFilter(chip.getAttribute('data-fia-filter')); return; }

      var adicBtn = e.target.closest('[data-fia-act]');
      if (adicBtn) {
        var act = adicBtn.getAttribute('data-fia-act');
        if (act === 'copy-adic') window.copyAdicionalesToClipboard();
        else if (act === 'csv-adic') window.exportAdicionalesCsv();
        return;
      }

      var thumbOpen = e.target.closest('[data-open-viewer]');
      if (thumbOpen) {
        window.openFiaPhotoViewer(thumbOpen.getAttribute('data-open-viewer'));
        return;
      }

      var rmBtn = e.target.closest('.fia-rm-asig');
      if (rmBtn) {
        var card = rmBtn.closest('[data-photo-id]');
        var p = card && state.photos.find(function (x) { return x.id === card.getAttribute('data-photo-id'); });
        if (!p) return;
        var cl = rmBtn.getAttribute('data-rm-clave');
        p.asignaciones = (p.asignaciones || []).filter(function (a) { return a.clave_concepto !== cl; });
        p.manualEdit = true;
        persistPhotoToCache(p);
        renderFotosIaSummary();
        renderFotosIaGrid();
      }
    });

    root.addEventListener('change', function (e) {
      var card = e.target.closest('[data-photo-id]');
      if (!card) return;
      var p = state.photos.find(function (x) { return x.id === card.getAttribute('data-photo-id'); });
      if (!p) return;

      if (e.target.classList.contains('fia-add-sheet')) {
        var newClave = e.target.value;
        if (newClave && !(p.asignaciones || []).some(function (a) { return a.clave_concepto === newClave; })) {
          p.asignaciones.push({ clave_concepto: newClave, confianza: 95, motivo: 'Asignado manualmente' });
          p.omitLocal = false; p.es_duplicada = false; p.es_evidencia_obra = true;
          p.analyzed = true; p.tiene_clasificacion_excel = true; p.manualEdit = true;
          persistPhotoToCache(p);
        }
        e.target.value = '';
      } else if (e.target.classList.contains('fia-sel-tipo')) {
        p.tipo = e.target.value === 'CROQUIS' ? 'CROQUIS' : 'REPORTE';
        p.manualEdit = true;
        persistPhotoToCache(p);
      } else if (e.target.classList.contains('fia-chk-use')) {
        var use = e.target.checked;
        p.manualEdit = true;
        if (use) { p.omitLocal = false; p.es_duplicada = false; p.es_evidencia_obra = true; p.analyzed = true; }
        else { p.es_duplicada = true; }
        persistPhotoToCache(p);
      }
      renderFotosIaSummary();
      renderFotosIaGrid();
    });

    /* --- Drag & Drop completo (archivos sueltos, carpetas enteras o Excel + fotos juntos) --- */
    function readEntryRecursive(entry) {
      return new Promise(function (resolve) {
        if (!entry) return resolve([]);
        if (entry.isFile) {
          entry.file(function (file) { resolve([file]); }, function () { resolve([]); });
        } else if (entry.isDirectory) {
          var reader = entry.createReader();
          var allEntries = [];
          function readBatch() {
            reader.readEntries(function (entries) {
              if (!entries.length) {
                Promise.all(allEntries.map(readEntryRecursive)).then(function (nested) {
                  var flat = [];
                  nested.forEach(function (arr) { flat = flat.concat(arr); });
                  resolve(flat);
                });
              } else {
                allEntries = allEntries.concat(Array.from(entries));
                readBatch();
              }
            }, function () { resolve([]); });
          }
          readBatch();
        } else {
          resolve([]);
        }
      });
    }

    async function extractDroppedFiles(dataTransfer) {
      if (!dataTransfer) return [];
      var items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
      var entries = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].kind === 'file' && typeof items[i].webkitGetAsEntry === 'function') {
          var ent = items[i].webkitGetAsEntry();
          if (ent) entries.push(ent);
        }
      }
      if (entries.length) {
        var nested = await Promise.all(entries.map(readEntryRecursive));
        var flat = [];
        nested.forEach(function (arr) { flat = flat.concat(arr); });
        if (flat.length) return flat;
      }
      return Array.from(dataTransfer.files || []);
    }

    var dragDepth = 0;
    function clearDragHighlights() {
      dragDepth = 0;
      root.classList.remove('is-dragging');
      var cEx = el('fia-drop-excel'); if (cEx) cEx.classList.remove('is-dragover');
      var cPh = el('fia-drop-photos'); if (cPh) cPh.classList.remove('is-dragover');
    }

    root.addEventListener('dragenter', function (e) {
      if (!e.dataTransfer || Array.from(e.dataTransfer.types || []).indexOf('Files') === -1) return;
      e.preventDefault();
      dragDepth++;
      root.classList.add('is-dragging');
    });

    root.addEventListener('dragover', function (e) {
      if (!e.dataTransfer || Array.from(e.dataTransfer.types || []).indexOf('Files') === -1) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      var card = e.target.closest('.fia-drop-card');
      var cEx = el('fia-drop-excel');
      var cPh = el('fia-drop-photos');
      if (cEx) cEx.classList.toggle('is-dragover', card === cEx);
      if (cPh) cPh.classList.toggle('is-dragover', card === cPh || !card);
    });

    root.addEventListener('dragleave', function (e) {
      if (!e.dataTransfer || Array.from(e.dataTransfer.types || []).indexOf('Files') === -1) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0 || !root.contains(e.relatedTarget)) {
        clearDragHighlights();
      }
    });

    root.addEventListener('drop', async function (e) {
      if (!e.dataTransfer) return;
      e.preventDefault();
      e.stopPropagation();
      var targetCard = e.target.closest('.fia-drop-card');
      clearDragHighlights();
      if (state.running) return;

      var droppedFiles = await extractDroppedFiles(e.dataTransfer);
      if (!droppedFiles.length) return;

      var xlsxFiles = droppedFiles.filter(function (f) { return /\.xlsx$/i.test(f.name) && !/^~\$/.test(f.name); });
      var imgFiles = droppedFiles.filter(function (f) {
        return /\.(jpe?g|png|webp)$/i.test(f.name) || /^image\/(jpeg|png|webp)$/i.test(f.type || '');
      });
      var jsonFiles = droppedFiles.filter(function (f) { return /\.json$/i.test(f.name); });

      if (targetCard && targetCard.id === 'fia-drop-excel' && xlsxFiles.length === 0 && !imgFiles.length) {
        setStatus('Arrastra un archivo .xlsx válido.', true);
        return;
      }

      if (xlsxFiles.length > 0) {
        await processExcelFile(xlsxFiles[0]);
      }
      if (jsonFiles.length > 0 && typeof window.importFotosIaCacheJson === 'function') {
        await window.importFotosIaCacheJson({ target: { files: [jsonFiles[0]], value: '' } });
      }
      if (imgFiles.length > 0) {
        await processPhotoFiles(imgFiles, state.photos.length > 0);
      } else if (!xlsxFiles.length && !jsonFiles.length) {
        setStatus('No se detectaron fotos (.jpg, .png, .webp) ni Excel (.xlsx) en lo que soltaste.', true);
      }
    });

    // Evitar que soltar una foto fuera por milímetros en el Drawer abierto navegue fuera de la app
    window.addEventListener('dragover', function (e) {
      var dr = el('drawer');
      if (dr && dr.classList.contains('open')) e.preventDefault();
    });
    window.addEventListener('drop', function (e) {
      var dr = el('drawer');
      if (dr && dr.classList.contains('open') && !root.contains(e.target)) e.preventDefault();
    });
  }

  document.addEventListener('DOMContentLoaded', wireFotosIaEvents);
  setTimeout(wireFotosIaEvents, 300);

  /* ---------- CARPETA DESTINO PERSISTENTE (File System Access API + IndexedDB) ---------- */
  var FS_DB_NAME = 'bbva_fotos_ia_fs_v1';
  var FS_STORE = 'dir_handles';

  function openFsDb() {
    return new Promise(function (resolve, reject) {
      if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB no disponible'));
      var req = indexedDB.open(FS_DB_NAME, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(FS_STORE)) db.createObjectStore(FS_STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('Error abriendo IndexedDB')); };
    });
  }

  async function saveDirHandleToDb(key, handle) {
    try {
      var db = await openFsDb();
      await new Promise(function (resolve, reject) {
        var tx = db.transaction(FS_STORE, 'readwrite');
        var st = tx.objectStore(FS_STORE);
        if (handle) st.put(handle, key);
        else st.delete(key);
        tx.oncomplete = resolve;
        tx.onerror = function () { reject(tx.error); };
      });
      db.close();
    } catch (e) {}
  }

  async function loadDirHandleFromDb(key) {
    try {
      var db = await openFsDb();
      var handle = await new Promise(function (resolve) {
        var tx = db.transaction(FS_STORE, 'readonly');
        var req = tx.objectStore(FS_STORE).get(key);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      });
      db.close();
      return handle;
    } catch (e) {
      return null;
    }
  }

  function renderExportFolderBadge() {
    var lbl = el('fia-dir-label');
    var btn = el('btn-fia-dir');
    var clr = el('btn-fia-dir-clear');
    if (!lbl || !btn) return;
    if (state.exportDirHandle && state.exportDirHandle.name) {
      lbl.textContent = state.exportDirHandle.name;
      btn.classList.add('has-dir');
      btn.title = 'Guardando directo en "' + state.exportDirHandle.name + '" (clic para cambiar carpeta)';
      if (clr) clr.classList.remove('hidden');
    } else {
      lbl.textContent = 'Carpeta destino';
      btn.classList.remove('has-dir');
      btn.title = 'Elegir carpeta donde guardar directamente los archivos generados';
      if (clr) clr.classList.add('hidden');
    }
  }

  async function restoreSavedExportFolder() {
    if (typeof window.showDirectoryPicker !== 'function') {
      state.exportDirHandle = null;
      renderExportFolderBadge();
      return;
    }
    var udaKey = 'uda:' + (state.udaCode || 'GLOBAL');
    var h = (await loadDirHandleFromDb(udaKey)) || (await loadDirHandleFromDb('global_default'));
    state.exportDirHandle = h || null;
    state.readyDirHandle = null;
    renderExportFolderBadge();
  }

  window.pickFotosIaExportFolder = async function () {
    if (typeof window.showDirectoryPicker !== 'function') {
      setStatus('Tu navegador no permite fijar carpeta directa (usa Chrome o Edge en PC). Se usará la descarga normal.', true);
      return;
    }
    try {
      var handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      if (!handle) return;
      state.exportDirHandle = handle;
      state.readyDirHandle = handle;
      var udaKey = 'uda:' + (state.udaCode || 'GLOBAL');
      await saveDirHandleToDb(udaKey, handle);
      await saveDirHandleToDb('global_default', handle);
      renderExportFolderBadge();
      setStatus('Carpeta destino guardada: "' + handle.name + '". Tus reportes se guardarán directo ahí sin ir a Descargas.');
    } catch (err) {
      if (err && err.name !== 'AbortError') {
        setStatus('No se pudo seleccionar la carpeta: ' + (err.message || err), true);
      }
    }
  };

  window.clearFotosIaExportFolder = async function () {
    state.exportDirHandle = null;
    state.readyDirHandle = null;
    var udaKey = 'uda:' + (state.udaCode || 'GLOBAL');
    await saveDirHandleToDb(udaKey, null);
    await saveDirHandleToDb('global_default', null);
    renderExportFolderBadge();
    setStatus('Carpeta destino quitada. Los archivos volverán a descargarse normalmente.');
  };

  /* Llamar justo al inicio del clic de exportación (mientras la activación del usuario está fresca) */
  async function prepareExportFolderAccess() {
    state.readyDirHandle = null;
    var h = state.exportDirHandle;
    if (!h) return null;
    try {
      var perm = await h.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') {
        perm = await h.requestPermission({ mode: 'readwrite' });
      }
      if (perm === 'granted') {
        state.readyDirHandle = h;
        return h;
      }
    } catch (e) {}
    return null;
  }

  function downloadBlobFallback(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a);
    a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2500);
  }

  async function saveOutputBlob(blob, filename) {
    var dir = state.readyDirHandle || state.exportDirHandle;
    if (dir) {
      try {
        var perm = await dir.queryPermission({ mode: 'readwrite' });
        if (perm === 'granted') {
          var fileHandle = await dir.getFileHandle(filename, { create: true });
          var writable = await fileHandle.createWritable();
          await writable.write(blob);
          await writable.close();
          return filename + ' (guardado en "' + dir.name + '")';
        }
      } catch (e) {
        downloadBlobFallback(blob, filename);
        return filename + ' (archivo en uso en "' + dir.name + '"; se envió a Descargas)';
      }
    }
    downloadBlobFallback(blob, filename);
    // Si es un Excel generado (.xlsx), respaldarlo automáticamente en el Expediente (Generador)
    if (/\.xlsx$/i.test(filename) && state.udaCode && window.ExpedienteDrive && typeof window.ExpedienteDrive.uploadGeneratedBlob === 'function') {
      window.ExpedienteDrive.uploadGeneratedBlob(state.udaCode, 'generador', blob, filename).then(function (ok) {
        if (ok) {
          var badge = el('fia-drive-sync-status');
          if (badge) badge.textContent = 'Generador guardado automáticamente en Expediente (Drive).';
        }
      });
    }
    return filename;
  }

  /* ---------- EXPORTAR EXCEL (_CON_FOTOS.xlsx + REPORTE.txt) ---------- */
  window.exportFotosIaExcel = async function () {
    if (!state.excelBuffer || !state.excelFile) return;
    await prepareExportFolderAccess();
    var cfg = getConfig();
    state.running = true;
    updateActionButtons();
    setStatus('Armando collages multi-concepto en Excel…');
    setProgress(8, 'Abriendo estructura original del Excel…');

    try {
      var pkg = await MiniZip.unzip(state.excelBuffer);
      var asignaciones = {};
      state.sheetOrder.forEach(function (k) { asignaciones[k] = { REPORTE: [], CROQUIS: [] }; });

      var omitidasLocal = [], omitidasIa = [], sinAsignar = [];

      state.photos.forEach(function (p) {
        if (p.omitLocal) { omitidasLocal.push(p.name); return; }
        if (p.es_duplicada || !p.es_evidencia_obra) {
          omitidasIa.push([p.name, p.descripcion || '', !p.es_evidencia_obra ? 'Ajena a obra' : 'Duplicada IA']);
          return;
        }
        var assignedAny = false, bestRejected = null;
        (p.asignaciones || []).forEach(function (a) {
          if (asignaciones[a.clave_concepto] && a.confianza >= cfg.umbralMinima) {
            asignaciones[a.clave_concepto][p.tipo].push({ photo: p, confianza: a.confianza, motivo: a.motivo || '' });
            assignedAny = true;
          } else if (!bestRejected || a.confianza > bestRejected[0]) {
            bestRejected = [a.confianza || 0, a.clave_concepto + ' - ' + (a.motivo || '')];
          }
        });
        if (!assignedAny) {
          sinAsignar.push([p.name, bestRejected ? bestRejected[0] : 0, p.descripcion || '', bestRejected ? bestRejected[1] : 'Sin concepto asignado']);
        }
      });

      var nextMediaIdx = findNextNumber(pkg, 'xl/media/image', /image(\d+)\./i);
      var nextDrawingIdx = findNextNumber(pkg, 'xl/drawings/drawing', /drawing(\d+)\.xml$/i);
      var newDrawingPaths = [], insertedAnyJpeg = false;
      var resumenHojas = {}, coloresHojas = {}, combinadasInfo = [];
      var hojasActualizadas = 0, hojasSinFotos = 0;
      var xmlSerializer = new XMLSerializer();

      // Contar cuántas hojas referencian cada drawingN.xml por si alguna plantilla clonó pestañas compartiendo el mismo dibujo
      var drawingRefCounts = {};
      pkg.files.forEach(function (_val, path) {
        if (/^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/i.test(path)) {
          var rXml = pkg.getText(path);
          if (!rXml) return;
          var sheetOwner = path.replace('/_rels/', '/').replace(/\.rels$/i, '');
          var rNodes = parseXml(rXml).getElementsByTagName('Relationship');
          for (var k = 0; k < rNodes.length; k++) {
            if (/\/drawing$/.test(rNodes[k].getAttribute('Type') || '')) {
              var dp = resolveRelPath(sheetOwner, rNodes[k].getAttribute('Target'));
              if (dp) drawingRefCounts[dp] = (drawingRefCounts[dp] || 0) + 1;
            }
          }
        }
      });

      for (var si = 0; si < state.sheetOrder.length; si++) {
        var clave = state.sheetOrder[si];
        var bloques = asignaciones[clave];
        var sheetPath = state.sheetMeta[clave].path;
        var sheetXml = pkg.getText(sheetPath);
        var sheetRelsPath = relsPathFor(sheetPath);
        var sheetRelsXml = pkg.getText(sheetRelsPath);

        var drawingPath = null, drawingRelId = null;
        if (sheetRelsXml) {
          var srDoc = parseXml(sheetRelsXml);
          var srNodes = srDoc.getElementsByTagName('Relationship');
          for (var ri = 0; ri < srNodes.length; ri++) {
            if (/\/drawing$/.test(srNodes[ri].getAttribute('Type') || '')) {
              drawingRelId = srNodes[ri].getAttribute('Id');
              drawingPath = resolveRelPath(sheetPath, srNodes[ri].getAttribute('Target'));
              break;
            }
          }
        }

        if (!bloques.CROQUIS.length && !bloques.REPORTE.length) {
          var hasManC = drawingPath && extractExistingImagesInBlock(pkg, drawingPath, COORDS_CROQUIS).manualBlobs.length > 0;
          var hasManR = drawingPath && extractExistingImagesInBlock(pkg, drawingPath, COORDS_REPORTE).manualBlobs.length > 0;
          if (!hasManC && !hasManR) {
            if (cfg.paintTabs) {
              sheetXml = setWorksheetTabColorAndDrawing(sheetXml, 'FF' + cfg.colorSinFotos, null);
              pkg.setText(sheetPath, sheetXml);
            } else {
              sheetXml = setWorksheetTabColorAndDrawing(sheetXml, 'CLEAR', null);
              pkg.setText(sheetPath, sheetXml);
            }
            coloresHojas[clave] = '(SIN FOTOS)';
            hojasSinFotos++;
          }
          continue;
        }

        setProgress(10 + Math.round((si / state.sheetOrder.length) * 82), 'Insertando collage en ' + clave + '…');
        await sleep(0);

        if (!drawingPath || !pkg.files.has(drawingPath)) {
          drawingPath = 'xl/drawings/drawing' + (nextDrawingIdx++) + '.xml';
          newDrawingPaths.push(drawingPath);
          pkg.setText(
            drawingPath,
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
            '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" ' +
            'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"></xdr:wsDr>'
          );
          var relTarget = '../drawings/' + drawingPath.split('/').pop();
          if (!sheetRelsXml) {
            drawingRelId = 'rId1';
            pkg.setText(sheetRelsPath, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="' + relTarget + '"/></Relationships>');
          } else if (drawingRelId) {
            // La relación existía pero el destino faltaba: actualizar Target
            var srDocFix = parseXml(sheetRelsXml);
            Array.from(srDocFix.getElementsByTagName('Relationship')).forEach(function (n) {
              if (n.getAttribute('Id') === drawingRelId) n.setAttribute('Target', relTarget);
            });
            pkg.setText(sheetRelsPath, xmlSerializer.serializeToString(srDocFix));
          } else {
            var srDoc2 = parseXml(sheetRelsXml);
            var exIds = Array.from(srDoc2.getElementsByTagName('Relationship')).map(function (n) { return n.getAttribute('Id') || ''; });
            var nId = 1; while (exIds.indexOf('rId' + nId) > -1) nId++;
            drawingRelId = 'rId' + nId;
            pkg.setText(
              sheetRelsPath,
              appendRelationshipsXml(sheetRelsXml, '<Relationship Id="' + drawingRelId + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="' + relTarget + '"/>')
            );
          }
          drawingRefCounts[drawingPath] = 1;
        } else if ((drawingRefCounts[drawingPath] || 1) > 1) {
          // Desacoplar drawing compartido entre varias pestañas clonadas para no mezclar fotos entre hojas
          var oldDp = drawingPath;
          var clonedDp = 'xl/drawings/drawing' + (nextDrawingIdx++) + '.xml';
          newDrawingPaths.push(clonedDp);
          pkg.setText(clonedDp, pkg.getText(oldDp));
          var oldDRels = pkg.getText(relsPathFor(oldDp));
          if (oldDRels) pkg.setText(relsPathFor(clonedDp), oldDRels);

          var newTarget = '../drawings/' + clonedDp.split('/').pop();
          var srDocClone = parseXml(sheetRelsXml);
          Array.from(srDocClone.getElementsByTagName('Relationship')).forEach(function (n) {
            if (n.getAttribute('Id') === drawingRelId) n.setAttribute('Target', newTarget);
          });
          pkg.setText(sheetRelsPath, xmlSerializer.serializeToString(srDocClone));

          drawingRefCounts[oldDp]--;
          drawingRefCounts[clonedDp] = 1;
          drawingPath = clonedDp;
        }

        resumenHojas[clave] = {};
        var confianzasInsertadas = [];

        var blockCfgs = [
          { tipo: 'CROQUIS', coords: COORDS_CROQUIS },
          { tipo: 'REPORTE', coords: COORDS_REPORTE }
        ];

        for (var bi = 0; bi < blockCfgs.length; bi++) {
          var bCfg = blockCfgs[bi];
          var items = bloques[bCfg.tipo];
          if (!items.length) continue;

          var existing = extractExistingImagesInBlock(pkg, drawingPath, bCfg.coords);
          var numMan = existing.manualBlobs.length;
          if (numMan >= MAX_MANUALES_PARA_COMBINAR || (numMan > 0 && !COMBINAR_CON_MANUALES)) {
            combinadasInfo.push(clave + ' (' + bCfg.tipo + '): respetada (' + numMan + ' manuales)');
            continue;
          }

          var hashesMan = [];
          for (var mi = 0; mi < existing.manualBlobs.length; mi++) {
            try { hashesMan.push(computeDhashFromImage(await loadImageElement(existing.manualBlobs[mi]))); } catch (e) {}
          }

          items.sort(function (a, b) { return b.confianza - a.confianza; });
          var filtradas = items.filter(function (it) {
            return !hashesMan.some(function (hm) { return hammingDistance(it.photo.dhash, hm) <= UMBRAL_DUPLICADO_LOCAL; });
          });
          var aMeter = filtradas.slice(0, Math.max(0, MAX_FOTOS_POR_HOJA - numMan));
          if (!aMeter.length) continue;

          var drawXmlCur = pkg.getText(drawingPath);
          if (existing.anchorElements.length) {
            existing.anchorElements.forEach(function (node) { if (node.parentNode) node.parentNode.removeChild(node); });
            drawXmlCur = xmlSerializer.serializeToString(existing.doc);
          }

          var fuentesBlobs = [], ratios = [];
          for (var eb = 0; eb < existing.manualBlobs.length; eb++) {
            var eImg = await loadImageElement(existing.manualBlobs[eb]);
            fuentesBlobs.push(existing.manualBlobs[eb]);
            ratios.push((eImg.naturalWidth || eImg.width) / (eImg.naturalHeight || eImg.height));
          }
          aMeter.forEach(function (it) {
            fuentesBlobs.push(it.photo.file);
            ratios.push(it.photo.width / it.photo.height);
          });

          var dims = readSheetDimensionsPx(sheetXml, bCfg.coords);
          var W = dims.anchos.reduce(function (a, b) { return a + b; }, 0) - 2 * MARGEN_PX;
          var H = dims.altos.reduce(function (a, b) { return a + b; }, 0) - 2 * MARGEN_PX;
          var layout = calcularLayout(ratios, W, H, 0.0, GAP_PX, MAX_FILAS);

          var dRelsPath = relsPathFor(drawingPath);
          var dRelsXml = pkg.getText(dRelsPath) || '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
          var nextRIdNum = 1;
          (dRelsXml.match(/Id="rId(\d+)"/g) || []).forEach(function (mStr) {
            var n = parseInt(mStr.replace(/\D/g, ''), 10);
            if (n >= nextRIdNum) nextRIdNum = n + 1;
          });

          drawXmlCur = normalizeDrawingRootXml(drawXmlCur);
          var nextPicId = nextDrawingShapeId(drawXmlCur);
          var newAnchorsXml = '', newRelsTags = '';

          for (var ci = 0; ci < layout.celdas.length; ci++) {
            var cel = layout.celdas[ci];
            var jpgBytes = await prepararRecorteBytes(fuentesBlobs[cel.idx], cel.w, cel.h);
            var mediaFilename = 'image' + (nextMediaIdx++) + '.jpeg';
            pkg.setBytes('xl/media/' + mediaFilename, jpgBytes);
            insertedAnyJpeg = true;

            var rIdNew = 'rId' + (nextRIdNum++);
            newRelsTags += '<Relationship Id="' + rIdNew + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/' + mediaFilename + '"/>';

            var xM = cel.x + MARGEN_PX, yM = cel.y + MARGEN_PX;
            var c1 = pxACelda(xM, dims.anchos, bCfg.coords.col_ini);
            var r1 = pxACelda(yM, dims.altos, bCfg.coords.row_ini);
            var c2 = pxACelda(xM + cel.w, dims.anchos, bCfg.coords.col_ini);
            var r2 = pxACelda(yM + cel.h, dims.altos, bCfg.coords.row_ini);

            newAnchorsXml += buildTwoCellAnchorXml(
              nextPicId++, rIdNew,
              { idx: c1.idx, off: c1.off, rowIdx: r1.idx, rowOff: r1.off },
              { idx: c2.idx, off: c2.off, rowIdx: r2.idx, rowOff: r2.off }
            );
          }

          var updatedDRels = appendRelationshipsXml(dRelsXml, newRelsTags);
          var updatedDrawXml = drawXmlCur.indexOf('</xdr:wsDr>') > -1
            ? drawXmlCur.replace('</xdr:wsDr>', newAnchorsXml + '</xdr:wsDr>')
            : drawXmlCur.replace('</wsDr>', newAnchorsXml + '</wsDr>');

          if (parseXml(updatedDrawXml).getElementsByTagName('parsererror').length > 0) {
            throw new Error('Error de validación XML en el dibujo de la pestaña ' + clave);
          }

          pkg.setText(dRelsPath, updatedDRels);
          pkg.setText(drawingPath, updatedDrawXml);

          if (numMan > 0) combinadasInfo.push(clave + ' (' + bCfg.tipo + '): combinadas ' + numMan + ' manuales + ' + aMeter.length + ' nuevas');
          resumenHojas[clave][bCfg.tipo] = { numMan: numMan, nuevas: aMeter };
          aMeter.forEach(function (it) { confianzasInsertadas.push(it.confianza); });
          if (bCfg.tipo === 'REPORTE') hojasActualizadas++;
        }

        if (confianzasInsertadas.length) {
          var minConf = Math.min.apply(null, confianzasInsertadas);
          var tabArgb = cfg.paintTabs ? (minConf >= cfg.umbralAlta ? COLOR_AZUL : COLOR_AMARILLO) : 'CLEAR';
          coloresHojas[clave] = minConf >= cfg.umbralAlta ? ('(PESTAÑA AZUL - mín. ' + minConf + '%)') : ('(PESTAÑA AMARILLA - mín. ' + minConf + '%)');
          var updatedSheetXml = setWorksheetTabColorAndDrawing(sheetXml, tabArgb, drawingRelId);
          if (parseXml(updatedSheetXml).getElementsByTagName('parsererror').length > 0) {
            throw new Error('Error de validación XML en la hoja ' + clave);
          }
          pkg.setText(sheetPath, updatedSheetXml);
        }
      }

      var ctXml = pkg.getText('[Content_Types].xml');
      if (ctXml) pkg.setText('[Content_Types].xml', ensureContentTypes(ctXml, newDrawingPaths, insertedAnyJpeg));

      setProgress(95, 'Empaquetando Excel final…');
      var outBytes = await MiniZip.zip(pkg.files, pkg.order);
      var stem = state.excelFile.name.replace(/\.xlsx$/i, '');
      var outExcelName = stem + '_CON_FOTOS.xlsx';
      var savedExcelWhere = await saveOutputBlob(new Blob([outBytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), outExcelName);

      var lines = [
        'REPORTE DE ASIGNACIÓN DE FOTOS - ' + new Date().toLocaleString('es-MX'),
        'UDA: ' + (state.udaCode || ''),
        'Archivo generado: ' + outExcelName,
        '===========================================================================',
        '', '1. FOTOS INSERTADAS POR PESTAÑA:'
      ];
      Object.keys(resumenHojas).forEach(function (cl) {
        var d = resumenHojas[cl];
        if (!d.CROQUIS && !d.REPORTE) return;
        lines.push('\n[' + cl + '] ' + (coloresHojas[cl] || ''));
        ['CROQUIS', 'REPORTE'].forEach(function (tp) {
          if (!d[tp]) return;
          lines.push('  ' + tp + ' (' + (d[tp].numMan ? d[tp].numMan + ' manuales + ' : '') + d[tp].nuevas.length + ' nuevas):');
          d[tp].nuevas.forEach(function (it) {
            lines.push('    - [' + String(it.confianza).padStart(3, ' ') + '%] ' + it.photo.name + ' -> ' + (it.photo.descripcion || '') + (it.motivo ? (' | ' + it.motivo) : ''));
          });
        });
      });
      if (combinadasInfo.length) {
        lines.push('\n2. BLOQUES CON FOTOS MANUALES (' + combinadasInfo.length + '):');
        combinadasInfo.forEach(function (x) { lines.push('  - ' + x); });
      }
      lines.push('\n3. SIN ASIGNAR (' + sinAsignar.length + '):');
      sinAsignar.forEach(function (s) { lines.push('  - [' + String(s[1]).padStart(3, ' ') + '%] ' + s[0] + ' -> ' + s[2] + ' | (' + s[3] + ')'); });
      lines.push('\n4. OMITIDAS IA / AJENAS (' + omitidasIa.length + '):');
      omitidasIa.forEach(function (o) { lines.push('  - ' + o[0] + ' -> ' + o[1] + ' | (' + o[2] + ')'); });
      lines.push('\n5. REPETIDAS LOCALES (' + omitidasLocal.length + '):');
      omitidasLocal.forEach(function (n) { lines.push('  - ' + n); });

      state.lastReportText = lines.join('\n');
      await saveOutputBlob(new Blob([state.lastReportText], { type: 'text/plain;charset=utf-8' }), 'REPORTE_' + stem + '.txt');

      setProgress(100, '¡Excel y Reporte listos!');
      setTimeout(function () { setProgress(null); }, 1500);
      setStatus('¡Listo! ' + savedExcelWhere + (cfg.paintTabs ? (' · ' + hojasActualizadas + ' pestañas con reporte | ' + hojasSinFotos + ' sin fotos.') : ' (sin pintar pestañas).'));
    } catch (err) {
      setProgress(null);
      setStatus('Error al generar Excel: ' + (err.message || err), true);
    } finally {
      state.abortController = null;
      cancelActiveSleep();
      state.running = false;
      updateActionButtons();
    }
  };

  /* ---------- PLANTILLA OFICIAL POWERPOINT BBVA + AUTOLLENADO DE PORTADA ---------- */
  async function loadBuiltinTemplateBuffer() {
    if (state.builtinTplBuffer) return state.builtinTplBuffer;
    var res = await fetch(BUILTIN_PPTX_URL, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('No se pudo descargar la plantilla PPTX integrada (' + res.status + ').');
    state.builtinTplBuffer = await res.arrayBuffer();
    return state.builtinTplBuffer;
  }

  /* Llena automáticamente los campos de la diapositiva 1 de la plantilla oficial BBVA */
  function autofillOfficialCoverSlideXml(slide1Xml) {
    var d = readLiveUdaData();
    var doc = parseXml(slide1Xml);
    var spNodes = doc.getElementsByTagName('p:sp');
    if (!spNodes.length) spNodes = doc.getElementsByTagName('sp');

    function setParaFirstRunAndClearRest(pNode, newText) {
      var tNodes = pNode.getElementsByTagName('a:t');
      if (!tNodes.length) tNodes = pNode.getElementsByTagName('t');
      if (!tNodes.length) return;
      tNodes[0].textContent = newText;
      for (var k = tNodes.length - 1; k >= 1; k--) {
        var rParent = tNodes[k].parentNode;
        if (rParent && rParent.parentNode) rParent.parentNode.removeChild(rParent);
      }
    }

    function setLabeledParaValue(pNode, labelRegex, newVal) {
      var tNodes = pNode.getElementsByTagName('a:t');
      if (!tNodes.length) tNodes = pNode.getElementsByTagName('t');
      if (!tNodes.length) return;
      if (tNodes.length >= 2) {
        tNodes[1].textContent = newVal;
        for (var k = tNodes.length - 1; k >= 2; k--) {
          var rP = tNodes[k].parentNode;
          if (rP && rP.parentNode) rP.parentNode.removeChild(rP);
        }
      } else {
        tNodes[0].textContent = tNodes[0].textContent.replace(labelRegex, '$1' + newVal);
      }
    }

    for (var i = 0; i < spNodes.length; i++) {
      var sp = spNodes[i];
      var cNvPr = sp.getElementsByTagName('p:cNvPr')[0] || sp.getElementsByTagName('cNvPr')[0];
      var spId = cNvPr ? cNvPr.getAttribute('id') : '';
      var paras = sp.getElementsByTagName('a:p');
      if (!paras.length) paras = sp.getElementsByTagName('p');
      if (!paras.length) continue;

      var fullText = sp.textContent || '';

      if (spId === '54') {
        // Título principal naranja arriba
        setParaFirstRunAndClearRest(paras[0], d.tituloPortada);
      } else if (spId === '56') {
        // Valor de Sitio:
        setParaFirstRunAndClearRest(paras[0], d.sucursal);
      } else if (spId === '57' || /Empresa Contratista/i.test(fullText)) {
        if (paras.length >= 2) setParaFirstRunAndClearRest(paras[1], d.contratista);
      } else if (spId === '58' || /Direcci[oó]n:/i.test(fullText)) {
        if (paras.length >= 2) setParaFirstRunAndClearRest(paras[1], d.direccion);
      } else if (spId === '59' || /CR o Folio/i.test(fullText)) {
        for (var pIdx = 0; pIdx < paras.length; pIdx++) {
          var pt = paras[pIdx].textContent || '';
          if (/CR o Folio/i.test(pt)) setLabeledParaValue(paras[pIdx], /^(CR o Folio:\s*).*/i, d.cr);
          else if (/Fecha/i.test(pt)) setLabeledParaValue(paras[pIdx], /^(Fecha:\s*).*/i, d.fecha);
        }
      } else if (spId === '60' || /Proyecto:/i.test(fullText)) {
        setLabeledParaValue(paras[0], /^(Proyecto:\s*).*/i, d.proyecto);
      }
    }

    return new XMLSerializer().serializeToString(doc);
  }

  /* Arma un PPTX completo en mosaico de 2 filas a partir de un paquete plantilla (slide1 = portada) y una lista de Blobs */
  async function buildMosaicPptxFromTemplatePkg(pkg, photoBlobs, fotosPorSlide, autofillCover, progressLabel) {
    if (autofillCover && pkg.files.has('ppt/slides/slide1.xml')) {
      pkg.setText('ppt/slides/slide1.xml', autofillOfficialCoverSlideXml(pkg.getText('ppt/slides/slide1.xml')));
    }

    // Limpiar cualquier diapositiva 2..N previa y sus notas en el paquete
    var toDelete = [];
    pkg.files.forEach(function (_v, name) {
      if (/^ppt\/slides\/(_rels\/)?slide([2-9]|\d{2,})\.xml/i.test(name)) toDelete.push(name);
      if (/^ppt\/notesSlides\/(_rels\/)?notesSlide([2-9]|\d{2,})\.xml/i.test(name)) toDelete.push(name);
    });
    toDelete.forEach(function (n) { pkg.remove(n); });

    // Coordenadas calibradas exactas sobre la plantilla oficial BBVA (12192000 x 6858000 EMU)
    // Logo BBVA image8.png: x=493750, y=150265, cx=1972766, cy=684957 (termina en y=835,222)
    // Franja azul inferior en slideLayout2: empieza en y=5,987,627
    var SLIDE_W = 12192000;
    var SLIDE_H = 6858000;
    var hasLogo8 = pkg.files.has('ppt/media/image8.png');
    var hasLayout2 = pkg.files.has('ppt/slideLayouts/slideLayout2.xml');
    var layoutTarget = hasLayout2 ? '../slideLayouts/slideLayout2.xml' : '../slideLayouts/slideLayout1.xml';

    var MARGEN_X = Math.round(SLIDE_W * 0.022); // 268,224
    var MARGEN_SUP = hasLogo8 ? (150265 + 684957 + Math.round(SLIDE_H * 0.018)) : Math.round(SLIDE_H * 0.14);
    var MARGEN_INF = (SLIDE_H - 5987627) + Math.round(SLIDE_H * 0.018);
    var AREA_W = SLIDE_W - 2 * MARGEN_X;
    var AREA_H = SLIDE_H - MARGEN_SUP - MARGEN_INF;
    var GAP = Math.round(SLIDE_W * 0.007);

    var nextMediaIdx = findNextNumber(pkg, 'ppt/media/image', /image(\d+)\./i);
    var totalPhotoSlides = Math.ceil(photoBlobs.length / fotosPorSlide);
    var createdSlideNums = [1];

    for (var bi = 0; bi < photoBlobs.length; bi += fotosPorSlide) {
      var batchNum = Math.floor(bi / fotosPorSlide) + 1;
      var slideNum = batchNum + 1; // slide2, slide3, ...
      createdSlideNums.push(slideNum);

      setProgress(12 + Math.round((batchNum / totalPhotoSlides) * 80), (progressLabel || 'Armando diapositiva ') + batchNum + ' de ' + totalPhotoSlides + '…');
      await sleep(0);

      var lote = photoBlobs.slice(bi, bi + fotosPorSlide);
      var prepared = [], ratios = [];
      for (var j = 0; j < lote.length; j++) {
        var pj = await prepararJpegParaPpt(lote[j], 1600);
        prepared.push(pj);
        ratios.push(pj.w / pj.h);
      }

      var maxFilasSlide = lote.length >= 4 ? 2 : 1;
      var layout = calcularLayout(ratios, AREA_W, AREA_H, 0.0, GAP, maxFilasSlide);

      var relsTags = '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="' + layoutTarget + '"/>';
      var shapesXml = '';
      if (hasLogo8) {
        relsTags += '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image8.png"/>';
        shapesXml +=
          '<p:pic>' +
            '<p:nvPicPr><p:cNvPr id="90" name="Logo BBVA"/><p:cNvPicPr preferRelativeResize="0"/><p:nvPr/></p:nvPicPr>' +
            '<p:blipFill rotWithShape="1"><a:blip r:embed="rId2"><a:alphaModFix/></a:blip><a:srcRect/><a:stretch/></p:blipFill>' +
            '<p:spPr><a:xfrm><a:off x="493750" y="150265"/><a:ext cx="1972766" cy="684957"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr>' +
          '</p:pic>';
      }

      layout.celdas.forEach(function (cel, cIdx) {
        var mName = 'image' + (nextMediaIdx++) + '.jpeg';
        pkg.setBytes('ppt/media/' + mName, prepared[cel.idx].bytes);
        var rId = 'rId' + (cIdx + 3);
        relsTags += '<Relationship Id="' + rId + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/' + mName + '"/>';

        var xE = Math.round(MARGEN_X + cel.x);
        var yE = Math.round(MARGEN_SUP + cel.y);
        var wE = Math.round(cel.w);
        var hE = Math.round(cel.h);
        var spId = 100 + cIdx;

        shapesXml +=
          '<p:pic>' +
            '<p:nvPicPr><p:cNvPr id="' + spId + '" name="Evidencia ' + spId + '"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>' +
            '<p:blipFill><a:blip r:embed="' + rId + '"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
            '<p:spPr><a:xfrm><a:off x="' + xE + '" y="' + yE + '"/><a:ext cx="' + wE + '" cy="' + hE + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>' +
          '</p:pic>';
      });

      var slideXml =
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
        'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
        '<p:cSld><p:spTree>' +
        '<p:nvGrpSpPr><p:cNvPr id="1" name="GrupoRaiz"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
        '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
        shapesXml +
        '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>';

      pkg.setText('ppt/slides/slide' + slideNum + '.xml', slideXml);
      pkg.setText('ppt/slides/_rels/slide' + slideNum + '.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + relsTags + '</Relationships>');
    }

    // Actualizar ppt/_rels/presentation.xml.rels, ppt/presentation.xml y [Content_Types].xml
    var presRelsXml = pkg.getText('ppt/_rels/presentation.xml.rels');
    // Conservar relaciones que NO sean de slides 2..N
    var prDoc = parseXml(presRelsXml);
    var prNodes = Array.from(prDoc.getElementsByTagName('Relationship'));
    var slide1RelId = 'rId2';
    var maxRelNum = 1;
    prNodes.forEach(function (rn) {
      var idAttr = rn.getAttribute('Id') || '';
      var n = parseInt(idAttr.replace(/\D/g, ''), 10) || 0;
      if (n > maxRelNum) maxRelNum = n;
      var target = rn.getAttribute('Target') || '';
      if (/^slides\/slide1\.xml$/i.test(target)) {
        slide1RelId = idAttr;
      } else if (/^slides\/slide\d+\.xml$/i.test(target)) {
        rn.parentNode.removeChild(rn);
      }
    });

    var sldIdTags = '<p:sldId id="256" r:id="' + slide1RelId + '"/>';
    var newPresRels = '';
    for (var idx = 1; idx < createdSlideNums.length; idx++) {
      var sNumber = createdSlideNums[idx];
      var newRId = 'rId' + (++maxRelNum);
      newPresRels += '<Relationship Id="' + newRId + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide' + sNumber + '.xml"/>';
      sldIdTags += '<p:sldId id="' + (256 + idx) + '" r:id="' + newRId + '"/>';
    }

    var cleanPresRelsStr = new XMLSerializer().serializeToString(prDoc).replace('</Relationships>', newPresRels + '</Relationships>');
    pkg.setText('ppt/_rels/presentation.xml.rels', cleanPresRelsStr);

    var presXml = pkg.getText('ppt/presentation.xml');
    presXml = presXml.replace(/<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>/, '<p:sldIdLst>' + sldIdTags + '</p:sldIdLst>');
    pkg.setText('ppt/presentation.xml', presXml);

    var ctXml = pkg.getText('[Content_Types].xml');
    if (!/Extension="jpeg"/i.test(ctXml)) {
      ctXml = ctXml.replace(/(<Types\b[^>]*>)/, '$1<Default Extension="jpeg" ContentType="image/jpeg"/>');
    }
    // Quitar overrides viejos de slides 2..N y notesSlides 2..N
    ctXml = ctXml.replace(/<Override\b[^>]*PartName="\/ppt\/slides\/slide([2-9]|\d{2,})\.xml"[^>]*\/>/gi, '');
    ctXml = ctXml.replace(/<Override\b[^>]*PartName="\/ppt\/notesSlides\/notesSlide([2-9]|\d{2,})\.xml"[^>]*\/>/gi, '');
    var ctAdd = '';
    for (var c = 1; c < createdSlideNums.length; c++) {
      ctAdd += '<Override PartName="/ppt/slides/slide' + createdSlideNums[c] + '.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>';
    }
    ctXml = ctXml.replace('</Types>', ctAdd + '</Types>');
    pkg.setText('[Content_Types].xml', ctXml);

    setProgress(95, 'Empaquetando presentación .pptx…');
    return await MiniZip.zip(pkg.files, pkg.order);
  }

  /* ---------- EXPORTAR POWERPOINT OFICIAL CRONOLÓGICO ---------- */
  window.exportFotosIaPptx = async function () {
    var cfg = getConfig();
    var validas = state.photos.filter(function (p) {
      return !p.omitLocal && !p.es_duplicada && p.es_evidencia_obra;
    });
    if (!validas.length) return setStatus('No hay fotos válidas de evidencia para el PowerPoint.', true);

    await prepareExportFolderAccess();
    state.running = true;
    updateActionButtons();
    setStatus('Cargando plantilla oficial BBVA y ordenando evidencias por fecha…');
    setProgress(6, 'Cargando plantilla oficial BBVA…');

    try {
      validas.sort(function (a, b) {
        var da = parseDateOrder(a), db = parseDateOrder(b);
        if (da !== db) return da - db;
        return naturalSortNames(a.name, b.name);
      });

      var tplBuf = await loadBuiltinTemplateBuffer();
      var pkg = await MiniZip.unzip(tplBuf);
      var photoBlobs = validas.map(function (p) { return p.file; });

      var pptBytes = await buildMosaicPptxFromTemplatePkg(pkg, photoBlobs, cfg.fotosPorSlide, true, 'Armando diapositiva ');
      var outPptName = buildOfficialPptxFilename();
      var savedPptWhere = await saveOutputBlob(new Blob([pptBytes], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }), outPptName);

      // Auto-marcar "Reporte Fotográfico PPT" en el checklist del Drawer si está desmarcado y el usuario tiene permiso
      var chkPpt = el('chk-ppt');
      var markedMsg = '';
      if (chkPpt && !chkPpt.checked && !chkPpt.disabled) {
        chkPpt.checked = true;
        chkPpt.dispatchEvent(new Event('change', { bubbles: true }));
        markedMsg = ' · Casilla "Reporte Fotográfico PPT" marcada (pulsa Guardar cambios para registrar).';
      }

      var totalSlides = Math.ceil(validas.length / cfg.fotosPorSlide);
      setProgress(100, '¡PowerPoint oficial descargado!');
      setTimeout(function () { setProgress(null); }, 1500);
      setStatus('¡Listo! ' + savedPptWhere + ' (' + validas.length + ' fotos en ' + totalSlides + ' diapositivas + portada llena)' + markedMsg);
    } catch (err) {
      setProgress(null);
      setStatus('Error al generar PowerPoint: ' + (err.message || err), true);
    } finally {
      state.abortController = null;
      cancelActiveSleep();
      state.running = false;
      updateActionButtons();
    }
  };

  /* ---------- REACOMODAR UN .PPTX EXISTENTE EN MOSAICO DE 2 FILAS (SIN IA) ---------- */
  window.reacomodarExistingPptxFile = async function (event) {
    var file = event.target.files && event.target.files[0];
    if (!file) return;
    await prepareExportFolderAccess();
    var cfg = getConfig();
    state.running = true;
    updateActionButtons();
    setStatus('Extrayendo fotos de "' + file.name + '" para reacomodarlas en mosaico (Sin IA)…');
    setProgress(8, 'Leyendo diapositivas del PowerPoint…');

    try {
      var buf = await file.arrayBuffer();
      var pkg = await MiniZip.unzip(buf);

      // Leer orden real de diapositivas desde ppt/presentation.xml
      var presXml = pkg.getText('ppt/presentation.xml');
      var presRelsXml = pkg.getText('ppt/_rels/presentation.xml.rels');
      if (!presXml || !presRelsXml) throw new Error('Archivo .pptx inválido.');

      var prDoc = parseXml(presRelsXml);
      var rMap = {};
      Array.from(prDoc.getElementsByTagName('Relationship')).forEach(function (rn) {
        rMap[rn.getAttribute('Id')] = resolveRelPath('ppt/presentation.xml', rn.getAttribute('Target'));
      });

      var pDoc = parseXml(presXml);
      var sldIds = Array.from(pDoc.getElementsByTagName('p:sldId'));
      if (!sldIds.length) sldIds = Array.from(pDoc.getElementsByTagName('sldId'));
      var slidePaths = sldIds.map(function (n) {
        var rid = n.getAttribute('r:id') || n.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
        return rMap[rid];
      }).filter(Boolean);

      if (slidePaths.length < 2) {
        throw new Error('La presentación no tiene diapositivas interiores con fotos para reacomodar.');
      }

      // Detectar logo repetido en 2+ diapositivas interiores (ej. image8.png) para no meterlo como foto
      var mediaCount = {};
      var slideMediaItems = [];

      for (var s = 1; s < slidePaths.length; s++) {
        var spath = slidePaths[s];
        var sxml = pkg.getText(spath);
        var srels = pkg.getText(relsPathFor(spath));
        if (!sxml || !srels) continue;

        var srMap = {};
        Array.from(parseXml(srels).getElementsByTagName('Relationship')).forEach(function (rn) {
          srMap[rn.getAttribute('Id')] = resolveRelPath(spath, rn.getAttribute('Target'));
        });

        var sDoc = parseXml(sxml);
        var pics = Array.from(sDoc.getElementsByTagName('p:pic'));
        if (!pics.length) pics = Array.from(sDoc.getElementsByTagName('pic'));

        var seenInSlide = {};
        var itemsThisSlide = [];

        pics.forEach(function (pic) {
          var blip = pic.getElementsByTagName('a:blip')[0] || pic.getElementsByTagName('blip')[0];
          var emb = blip ? (blip.getAttribute('r:embed') || blip.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed')) : null;
          var mPath = emb ? srMap[emb] : null;
          if (!mPath || !pkg.files.has(mPath)) return;

          var off = pic.getElementsByTagName('a:off')[0] || pic.getElementsByTagName('off')[0];
          var ext = pic.getElementsByTagName('a:ext')[0] || pic.getElementsByTagName('ext')[0];
          var x = off ? parseInt(off.getAttribute('x') || '0', 10) : 0;
          var y = off ? parseInt(off.getAttribute('y') || '0', 10) : 0;
          var cy = ext ? parseInt(ext.getAttribute('cy') || '0', 10) : 0;

          if (!seenInSlide[mPath]) {
            seenInSlide[mPath] = true;
            mediaCount[mPath] = (mediaCount[mPath] || 0) + 1;
          }
          itemsThisSlide.push({ mPath: mPath, x: x, y: y, cy: cy });
        });

        // Orden visual arriba -> abajo, izquierda -> derecha
        itemsThisSlide.sort(function (a, b) {
          var ra = Math.round(a.y / 500000), rb = Math.round(b.y / 500000);
          return ra !== rb ? ra - rb : a.x - b.x;
        });
        slideMediaItems.push(itemsThisSlide);
      }

      var logoPaths = {};
      Object.keys(mediaCount).forEach(function (mp) {
        if (mediaCount[mp] >= 2) logoPaths[mp] = true;
      });

      var extractedBlobs = [];
      slideMediaItems.forEach(function (list) {
        list.forEach(function (it) {
          if (logoPaths[it.mPath]) return;
          // Si solo había 1 slide interior y tiene el logo BBVA chico arriba
          if (slidePaths.length === 2 && it.y < 6858000 * 0.16 && it.cy < 6858000 * 0.16) return;
          var u8 = pkg.files.get(it.mPath);
          var mime = /\.png$/i.test(it.mPath) ? 'image/png' : 'image/jpeg';
          extractedBlobs.push(new Blob([u8], { type: mime }));
        });
      });

      if (!extractedBlobs.length) throw new Error('No se encontraron fotos de evidencia dentro del PowerPoint.');

      // Conservar intacta la portada del PPTX subido (autofillCover = false) y reacomodar todas las fotos en mosaico
      var outBytes = await buildMosaicPptxFromTemplatePkg(pkg, extractedBlobs, cfg.fotosPorSlide, false, 'Reacomodando diapositiva ');
      var outName = file.name.replace(/\.pptx$/i, '') + '_MOSAICO.pptx';
      var savedReacWhere = await saveOutputBlob(new Blob([outBytes], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }), outName);

      setProgress(100, '¡PowerPoint reacomodado!');
      setTimeout(function () { setProgress(null); }, 1500);
      setStatus('¡Listo (Sin IA)! Se reacomodaron ' + extractedBlobs.length + ' fotos en ' + Math.ceil(extractedBlobs.length / cfg.fotosPorSlide) + ' diapositivas → ' + savedReacWhere);
    } catch (err) {
      setProgress(null);
      setStatus('No se pudo reacomodar el PPTX: ' + (err.message || err), true);
    } finally {
      event.target.value = '';
      state.running = false;
      updateActionButtons();
    }
  };

  /* ---------- PRECIARIO MAESTRO BBVA (2,714 CONCEPTOS) + BUSCADOR DE ADICIONALES ---------- */
  var STOPWORDS_ES = {
    de:1, la:1, el:1, en:1, con:1, para:1, por:1, una:1, uno:1, del:1, los:1, las:1,
    que:1, sin:1, sobre:1, entre:1, hasta:1, todo:1, obra:1, foto:1, vista:1, area:1,
    zona:1, local:1, sucursal:1, bbva:1, trabajo:1, trabajos:1, imagen:1, muestra:1
  };

  var SYNONYMS_OBRA = {
    pintura: ['vinilica', 'esmalte', 'sellador', 'pintar', 'resane'],
    pintado: ['pintura', 'vinilica', 'esmalte', 'sellador'],
    pared: ['muro', 'tablaroca', 'durock', 'resane', 'aplanado', 'pintura'],
    muro: ['tablaroca', 'durock', 'panel', 'yeso', 'resane', 'pintura'],
    techo: ['plafon', 'reticular', 'tablaroca', 'falso'],
    lampara: ['luminaria', 'led', 'gabinete', 'iluminacion', 'spot'],
    foco: ['luminaria', 'led', 'iluminacion'],
    luz: ['luminaria', 'led', 'iluminacion', 'contacto', 'apagador'],
    enchufe: ['contacto', 'salida', 'electrica', 'placa'],
    cable: ['cableado', 'salida', 'conduit', 'tuberia', 'electrica', 'voz', 'datos'],
    cables: ['cableado', 'salida', 'conduit', 'tuberia', 'electrica'],
    piso: ['loseta', 'porcelanato', 'ceramico', 'zoclo', 'firme', 'nivelacion'],
    loseta: ['piso', 'porcelanato', 'ceramico', 'zoclo'],
    vidrio: ['cristal', 'canceleria', 'templado', 'pelicula', 'esmerilada'],
    ventana: ['cristal', 'canceleria', 'aluminio', 'pelicula', 'persiana'],
    puerta: ['cerradura', 'bisagra', 'cierrapuertas', 'chapa', 'marco', 'jaladera'],
    chapa: ['cerradura', 'puerta', 'cilindro', 'picaporte'],
    bano: ['inodoro', 'lavabo', 'mingitorio', 'wc', 'tarja', 'accesorios', 'coladera', 'llave'],
    taza: ['inodoro', 'wc', 'sanitario', 'cespol'],
    llave: ['mezcladora', 'valvula', 'hidrosanitaria', 'lavabo'],
    tubo: ['tuberia', 'conduit', 'pvc', 'cobre', 'hidrosanitaria', 'desmontaje'],
    clima: ['aire', 'acondicionado', 'minisplit', 'difusor', 'rejilla', 'evaporador'],
    minisplit: ['aire', 'acondicionado', 'evaporador', 'condensadora'],
    reja: ['herreria', 'ptr', 'lamina', 'soldadura', 'acero', 'boveda', 'puerta'],
    metal: ['herreria', 'ptr', 'lamina', 'acero', 'soldadura', 'estructura'],
    cajero: ['atm', 'desmantelamiento', 'tapiado', 'muro', 'anclaje'],
    atm: ['cajero', 'tapiado', 'desmontaje', 'muro'],
    escombro: ['demolicion', 'retiro', 'acarreo', 'limpieza', 'desmontaje'],
    basura: ['limpieza', 'retiro', 'acarreo'],
    letrero: ['senalizacion', 'anuncio', 'vinil', 'rotulo', 'placa', 'numero'],
    numero: ['senalizacion', 'ventanilla', 'placa', 'acrilico', 'vinil'],
    tapiado: ['muro', 'tablaroca', 'triplay', 'desmontaje', 'retiro'],
    agua: ['impermeabilizacion', 'sellador', 'filtracion', 'humedad', 'hidrosanitaria'],
    gotera: ['impermeabilizacion', 'sellador', 'plafon', 'azotea'],
    mueble: ['carpinteria', 'laminado', 'cubierta', 'escritorio', 'modulo', 'desmontaje']
  };

  function normSearchText(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  async function loadPreciario() {
    if (state.preciarioList) return state.preciarioList;
    var res = await fetch(PRECIARIO_URL, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('No se pudo cargar el Preciario BBVA (' + res.status + ').');
    var list = await res.json();
    var map = {};
    list.forEach(function (it) {
      it._norm = normSearchText(it.c + ' ' + it.d + ' ' + it.s);
      it._isMat = String(it.s || '').indexOf('M ') === 0;
      map[it.c.toUpperCase()] = it;
    });
    state.preciarioList = list;
    state.preciarioMap = map;
    return list;
  }

  function getUnassignedWorkPhotos() {
    var cfg = getConfig();
    return state.photos.filter(function (p) {
      if (p.omitLocal || p.es_duplicada || !p.es_evidencia_obra) return false;
      if (!p.analyzed) return false;
      if (!state.sheetOrder.length) return true;
      return maxConfOf(p) < cfg.umbralMinima;
    });
  }

  /* Pre-filtro local inteligente (5 ms, 0 tokens): elige los 65 conceptos más probables del preciario de 2,714 */
  function selectPreciarioCandidates(photosBatch, preciarioList, maxCandidates) {
    var existingCodes = {};
    Object.keys(state.catalog || {}).forEach(function (k) { existingCodes[k.trim().toUpperCase()] = true; });

    var tokenWeights = {};
    photosBatch.forEach(function (p) {
      var words = normSearchText(p.descripcion || '').split(' ');
      words.forEach(function (w) {
        if (w.length < 3 || STOPWORDS_ES[w]) return;
        tokenWeights[w] = (tokenWeights[w] || 0) + 3;
        var syns = SYNONYMS_OBRA[w];
        if (syns) {
          syns.forEach(function (sw) {
            tokenWeights[sw] = (tokenWeights[sw] || 0) + 1.6;
          });
        }
      });
    });

    var tokens = Object.keys(tokenWeights);
    var scored = [];

    for (var i = 0; i < preciarioList.length; i++) {
      var it = preciarioList[i];
      if (existingCodes[it.c.toUpperCase()]) continue;
      var score = 0;
      for (var t = 0; t < tokens.length; t++) {
        var tk = tokens[t];
        if (it._norm.indexOf(tk) > -1) score += tokenWeights[tk];
      }
      if (score > 0) {
        // Priorizar conceptos de mano de obra/trabajo sobre materiales sueltos M
        if (!it._isMat) score *= 1.35;
        scored.push({ it: it, score: score });
      }
    }

    scored.sort(function (a, b) { return b.score - a.score; });
    var picked = scored.slice(0, maxCandidates || 65).map(function (x) { return x.it; });

    // Si las descripciones eran muy genéricas y hubo pocos matches, agregar conceptos generales comunes de obra menor
    if (picked.length < 20) {
      var fallbackPrefixes = ['A1-', 'B1-', 'C1-', 'C2-', 'C3-', 'C4-', 'D3-', 'D5-', 'G3-', 'G4-', 'Z1-'];
      for (var k = 0; k < preciarioList.length && picked.length < 55; k++) {
        var item = preciarioList[k];
        if (existingCodes[item.c.toUpperCase()]) continue;
        if (fallbackPrefixes.some(function (pf) { return item.c.indexOf(pf) === 0; }) && picked.indexOf(item) === -1) {
          picked.push(item);
        }
      }
    }

    var catalogObj = {};
    picked.forEach(function (it) {
      catalogObj[it.c] = it.d + ' [' + it.u + ' · ' + it.s + ']';
    });
    return catalogObj;
  }

  window.runAdicionalesSearch = async function () {
    if (state.running) return;
    var unass = getUnassignedWorkPhotos();
    if (!unass.length) {
      return setStatus('No hay fotos de obra en "Sin asignar". Todas ya quedaron cubiertas en tu Excel.', false);
    }

    var pendientes = unass.filter(function (p) { return !p.busco_adicionales; });
    if (!pendientes.length) {
      renderAdicionalesSummary();
      return setStatus('Las ' + unass.length + ' foto(s) sin asignar ya fueron revisadas contra el Preciario (guardado en memoria).');
    }

    var cfg = getConfig();
    state.running = true;
    state.abortRequested = false;
    updateActionButtons();
    setStatus('Cargando Preciario BBVA (2,714 conceptos) y pre-filtrando candidatos localmente…');
    setProgress(5, 'Pre-filtrando Preciario BBVA (0 tokens)…');

    try {
      var preciario = await loadPreciario();
      var cache = loadCache();
      var totalLotes = Math.ceil(pendientes.length / TAMANO_LOTE);

      for (var li = 0; li < totalLotes; li++) {
        if (state.abortRequested) break;
        var lote = pendientes.slice(li * TAMANO_LOTE, (li + 1) * TAMANO_LOTE);
        var candidateCatalog = selectPreciarioCandidates(lote, preciario, 65);
        var candCount = Object.keys(candidateCatalog).length;

        setProgress(
          10 + Math.round((li / totalLotes) * 85),
          'Buscando adicionales · lote ' + (li + 1) + '/' + totalLotes + ' (' + lote.length + ' fotos vs ' + candCount + ' códigos candidatos)…'
        );
        setStatus('Revisando ' + lote.length + ' foto(s) sobrantes contra ' + candCount + ' conceptos candidatos del Preciario…');

        var payloadPhotos = [];
        for (var pi = 0; pi < lote.length; pi++) {
          var imgEl = await loadImageElement(lote[pi].file);
          payloadPhotos.push({ name: lote[pi].name, mimeType: 'image/jpeg', data: buildAiThumbnailBase64(imgEl) });
        }

        var headers = { 'Content-Type': 'application/json' };
        var tempKey = getTempApiKey();
        if (tempKey) headers['x-gemini-key'] = tempKey;

        var ctrl2 = typeof AbortController !== 'undefined' ? new AbortController() : null;
        state.abortController = ctrl2;
        var resp = await fetch('/api/classify-photos', {
          method: 'POST',
          headers: headers,
          credentials: 'same-origin',
          signal: ctrl2 ? ctrl2.signal : undefined,
          body: JSON.stringify({ catalog: candidateCatalog, photos: payloadPhotos, model: cfg.modelo, batchIndex: li })
        });
        state.abortController = null;
        var data = await resp.json().catch(function () { return {}; });
        if (!resp.ok) {
          if (data.code === 'MISSING_GEMINI_KEY') {
            var kw = el('fia-key-box'); if (kw) kw.classList.remove('hidden');
          }
          throw new Error(data.error || ('Error HTTP ' + resp.status));
        }

        var byName = {};
        (data.resultados || []).forEach(function (r) { if (r && r.nombre_archivo) byName[r.nombre_archivo] = r; });

        lote.forEach(function (p) {
          var r = byName[p.name];
          p.busco_adicionales = true;
          var found = [];
          if (r && Array.isArray(r.asignaciones)) {
            r.asignaciones.forEach(function (a) {
              var kNorm = String(a.clave_concepto || '').trim().toUpperCase();
              var conf = Math.max(0, Math.min(100, parseInt(a.confianza, 10) || 0));
              if (conf >= cfg.umbralMinima && state.preciarioMap && state.preciarioMap[kNorm]) {
                found.push({ clave_concepto: state.preciarioMap[kNorm].c, confianza: conf, motivo: a.motivo || '' });
              }
            });
          }
          p.adicionales = found;
          persistPhotoToCache(p);
        });

        if (li < totalLotes - 1 && !state.abortRequested) await sleep(PAUSA_ENTRE_LOTES_MS);
      }

      setProgress(100, 'Búsqueda de adicionales completada');
      setTimeout(function () { setProgress(null); }, 1400);
      renderAdicionalesSummary();
      renderFotosIaGrid();
      setStatus('¡Listo! Revisa los adicionales sugeridos del Preciario BBVA (con PU Local y Foráneo) justo arriba de las fotos.');
    } catch (err) {
      setProgress(null);
      setStatus('Error al buscar adicionales: ' + (err.message || err), true);
    } finally {
      state.abortController = null;
      cancelActiveSleep();
      state.running = false;
      updateActionButtons();
    }
  };

  function collectGroupedAdicionales() {
    var groups = {};
    state.photos.forEach(function (p) {
      if (p.omitLocal || p.es_duplicada || !p.es_evidencia_obra) return;
      (p.adicionales || []).forEach(function (a) {
        var code = a.clave_concepto;
        if (!groups[code]) {
          var meta = state.preciarioMap && state.preciarioMap[code.toUpperCase()];
          groups[code] = {
            code: code,
            desc: meta ? meta.d : 'Concepto del Preciario BBVA',
            u: meta ? meta.u : '',
            pl: meta ? meta.pl : null,
            pf: meta ? meta.pf : null,
            sec: meta ? meta.s : '',
            maxConf: a.confianza,
            photos: [],
            motivos: []
          };
        }
        if (a.confianza > groups[code].maxConf) groups[code].maxConf = a.confianza;
        groups[code].photos.push(p.name);
        if (a.motivo && groups[code].motivos.indexOf(a.motivo) === -1) groups[code].motivos.push(a.motivo);
      });
    });
    return Object.values(groups).sort(function (a, b) { return b.maxConf - a.maxConf || b.photos.length - a.photos.length; });
  }

  function renderAdicionalesSummary() {
    var box = el('fia-adicionales-box');
    if (!box) return;
    var list = collectGroupedAdicionales();
    if (!list.length) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }

    // Si todavía no se ha cargado preciarioMap (por ejemplo, vino de localStorage), cargarlo en segundo plano para mostrar precios
    if (!state.preciarioMap) {
      loadPreciario().then(function () { renderAdicionalesSummary(); }).catch(function () {});
    }

    box.classList.remove('hidden');
    var fmtM = function (v) { return typeof v === 'number' ? ('$' + v.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })) : '—'; };

    box.innerHTML =
      '<div class="fia-adic-head">' +
        '<div><h4>★ Adicionales sugeridos (' + list.length + ')</h4></div>' +
        '<div class="row-btns" style="margin:0">' +
          '<button type="button" class="btn btn-line fia-tool-btn" data-fia-act="copy-adic">Copiar para Excel</button>' +
          '<button type="button" class="btn btn-aqua fia-tool-btn" data-fia-act="csv-adic">Descargar CSV</button>' +
        '</div>' +
      '</div>' +
      '<div class="fia-adic-list">' +
        list.map(function (g) {
          return '<div class="fia-adic-row">' +
            '<div class="fia-adic-main">' +
              '<span class="pill pill-green">' + esc(g.code) + '</span> ' +
              '<span class="pill pill-blue">' + g.maxConf + '%</span> ' +
              '<strong>' + esc(g.desc) + '</strong>' +
              '<small>Unidad: <b>' + esc(g.u || '—') + '</b> · PU Local: <b>' + fmtM(g.pl) + '</b> · PU Foráneo: <b>' + fmtM(g.pf) + '</b> · ' + g.photos.length + ' foto(s): ' + esc(g.photos.slice(0, 3).join(', ')) + (g.photos.length > 3 ? '…' : '') + '</small>' +
            '</div>' +
          '</div>';
        }).join('') +
      '</div>';
  }

  window.copyAdicionalesToClipboard = async function () {
    var list = collectGroupedAdicionales();
    if (!list.length) return;
    var lines = ['CLAVE\tDESCRIPCION\tUNIDAD\tPU_LOCAL\tPU_FORANEO\tCONFIANZA\tFOTOS'];
    list.forEach(function (g) {
      lines.push([g.code, g.desc, g.u, g.pl != null ? g.pl : '', g.pf != null ? g.pf : '', g.maxConf + '%', g.photos.join('; ')].join('\t'));
    });
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setStatus('Lista de ' + list.length + ' adicional(es) copiada. Pégala directo en tu Excel con Ctrl+V.');
    } catch (e) {
      setStatus('No se pudo copiar al portapapeles; usa el botón Descargar CSV.', true);
    }
  };

  window.exportAdicionalesCsv = async function () {
    var list = collectGroupedAdicionales();
    if (!list.length) return;
    await prepareExportFolderAccess();
    var csvEsc = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
    var rows = [['CLAVE', 'DESCRIPCION', 'UNIDAD', 'PU_LOCAL', 'PU_FORANEO', 'CONFIANZA', 'FOTOS_EVIDENCIA', 'MOTIVO'].join(',')];
    list.forEach(function (g) {
      rows.push([
        csvEsc(g.code), csvEsc(g.desc), csvEsc(g.u),
        g.pl != null ? g.pl : '', g.pf != null ? g.pf : '',
        g.maxConf + '%', csvEsc(g.photos.join('; ')), csvEsc(g.motivos.join(' | '))
      ].join(','));
    });
    var d = readLiveUdaData();
    var fname = 'ADICIONALES_' + sanitizeFilenamePart(d.sucursal || d.uda || 'UDA').replace(/\s+/g, '_') + '.csv';
    var savedWhere = await saveOutputBlob(new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' }), fname);
    setStatus('Listo: ' + savedWhere + ' (' + list.length + ' concepto(s) adicionales).');
  };

  /* ---------- Buscador Instantáneo del Preciario (2,714 conceptos, 0 tokens) ---------- */
  window.togglePreciarioQuickSearch = async function () {
    var box = el('fia-preciario-search-box');
    if (!box) return;
    var willShow = box.classList.contains('hidden');
    box.classList.toggle('hidden', !willShow);
    if (willShow) {
      var resEl = el('fia-preciario-results');
      if (!state.preciarioList) {
        if (resEl) resEl.innerHTML = '<div class="fia-empty" style="padding:12px">Cargando 2,714 conceptos del Preciario BBVA…</div>';
        try { await loadPreciario(); } catch (err) {
          if (resEl) resEl.innerHTML = '<div class="fia-empty" style="padding:12px;color:var(--red)">' + esc(err.message) + '</div>';
          return;
        }
      }
      var inp = el('fia-preciario-query');
      if (inp) { inp.focus(); window.onPreciarioQuickSearch(); }
    }
  };

  window.onPreciarioQuickSearch = function () {
    var inp = el('fia-preciario-query');
    var resEl = el('fia-preciario-results');
    if (!inp || !resEl || !state.preciarioList) return;
    var q = normSearchText(inp.value);
    if (!q || q.length < 2) {
      resEl.innerHTML = '<div class="fia-empty" style="padding:12px">Escribe código o concepto para buscar…</div>';
      return;
    }
    var terms = q.split(' ').filter(Boolean);
    var matches = [];
    for (var i = 0; i < state.preciarioList.length; i++) {
      var it = state.preciarioList[i];
      var ok = true;
      for (var t = 0; t < terms.length; t++) {
        if (it._norm.indexOf(terms[t]) === -1) { ok = false; break; }
      }
      if (ok) {
        matches.push(it);
        if (matches.length >= 25) break;
      }
    }
    if (!matches.length) {
      resEl.innerHTML = '<div class="fia-empty" style="padding:12px">Sin coincidencias en el Preciario para "' + esc(inp.value) + '".</div>';
      return;
    }
    var fmtM = function (v) { return typeof v === 'number' ? ('$' + v.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })) : '—'; };
    resEl.innerHTML = matches.map(function (it) {
      return '<div class="fia-prec-item">' +
        '<div><span class="pill pill-blue">' + esc(it.c) + '</span> <strong>' + esc(it.d) + '</strong></div>' +
        '<small>' + esc(it.s) + ' · Unidad: <b>' + esc(it.u) + '</b> · Local: <b>' + fmtM(it.pl) + '</b> · Foráneo: <b>' + fmtM(it.pf) + '</b></small>' +
      '</div>';
    }).join('');
  };


  /* ---------- VISOR FOTOGRÁFICO LATERAL IZQUIERDO (SPLIT-VIEW + ZOOM + TECLADO) ---------- */
  function getFilteredPhotosList() {
    return state.photos.filter(function (p) {
      return state.filterView === 'ALL' ? true : photoBucket(p) === state.filterView;
    });
  }

  function applyViewerTransform() {
    var img = el('fia-v-img');
    var lbl = el('fia-v-zoom-lbl');
    var canvas = el('fia-v-canvas');
    if (!img) return;
    img.style.transform =
      'translate(' + Math.round(state.viewerPanX) + 'px, ' + Math.round(state.viewerPanY) + 'px) ' +
      'scale(' + state.viewerZoom.toFixed(3) + ') ' +
      'rotate(' + state.viewerRot + 'deg)';
    if (lbl) lbl.textContent = Math.round(state.viewerZoom * 100) + '%';
    if (canvas) canvas.classList.toggle('is-zoomed', state.viewerZoom > 1.01);
  }

  function resetViewerTransform() {
    state.viewerZoom = 1;
    state.viewerRot = 0;
    state.viewerPanX = 0;
    state.viewerPanY = 0;
    applyViewerTransform();
  }

  function syncFiaPhotoViewer() {
    var panel = el('fia-viewer-panel');
    var drawer = el('drawer');
    if (!panel || !drawer) return;

    var p = state.viewerPhotoId
      ? state.photos.find(function (x) { return x.id === state.viewerPhotoId; })
      : null;

    if (!p) {
      window.closeFiaPhotoViewer();
      return;
    }

    panel.classList.remove('hidden');
    drawer.classList.add('has-photo-viewer');

    var filtered = getFilteredPhotosList();
    var idxInFiltered = filtered.findIndex(function (x) { return x.id === p.id; });
    if (idxInFiltered >= 0) state.viewerLastFilterIdx = idxInFiltered;

    var counterEl = el('fia-v-counter');
    if (counterEl) {
      if (idxInFiltered >= 0) {
        counterEl.textContent = (idxInFiltered + 1) + ' / ' + filtered.length;
      } else {
        var allIdx = state.photos.indexOf(p);
        counterEl.textContent = (allIdx + 1) + ' / ' + state.photos.length;
      }
    }

    var fnameEl = el('fia-v-fname');
    if (fnameEl) { fnameEl.textContent = p.name; fnameEl.title = p.name; }

    var vImg = el('fia-v-img');
    if (vImg && vImg.dataset.curId !== p.id) {
      vImg.dataset.curId = p.id;
      vImg.src = p.thumbUrl || '';
      vImg.alt = p.name;
    }

    var cfg = getConfig();
    var b = photoBucket(p);
    var maxC = maxConfOf(p);
    var badgeCls = b === 'BLUE' ? 'pill-blue' : (b === 'YELLOW' ? 'pill-amber' : (b === 'OMITTED' ? 'pill-gray' : 'pill-red'));
    var badgeTxt = p.omitLocal
      ? 'Repetida local'
      : (!p.es_evidencia_obra ? 'Ajena a obra' : (p.es_duplicada ? 'Duplicada IA' : (!p.analyzed ? 'Pendiente IA' : (state.sheetOrder.length ? (maxC + '%') : 'Evidencia'))));

    var confEl = el('fia-v-conf');
    if (confEl) {
      confEl.className = 'pill ' + badgeCls;
      confEl.textContent = badgeTxt;
    }

    var dateEl = el('fia-v-date');
    if (dateEl) {
      if (p.fecha_foto) {
        dateEl.textContent = p.fecha_foto.slice(0, 16);
        dateEl.classList.remove('hidden');
      } else {
        dateEl.classList.add('hidden');
      }
    }

    var descEl = el('fia-v-desc');
    if (descEl) descEl.textContent = p.descripcion || 'Sin descripción.';

    var pillsHost = el('fia-v-pills');
    if (pillsHost) {
      var pillsHtml = (p.asignaciones || []).map(function (a) {
        var pCls = a.confianza >= cfg.umbralAlta ? 'pill-blue' : (a.confianza >= cfg.umbralMinima ? 'pill-amber' : 'pill-gray');
        return '<span class="pill ' + pCls + ' fia-asig-pill" title="' + esc(a.motivo || '') + '">' +
          esc(a.clave_concepto) + ' (' + a.confianza + '%) ' +
          '<button type="button" class="fia-v-rm-asig fia-rm-asig" data-v-rm-clave="' + esc(a.clave_concepto) + '" aria-label="Quitar">&times;</button>' +
        '</span>';
      }).join('') + (p.adicionales || []).map(function (a) {
        return '<span class="pill pill-green fia-asig-pill" title="Adicional Preciario: ' + esc(a.motivo || '') + '">★ ' +
          esc(a.clave_concepto) + ' (' + a.confianza + '%)</span>';
      }).join('');
      pillsHost.innerHTML = pillsHtml;
    }

    var addSel = el('fia-v-add-sheet');
    if (addSel) {
      if (state.sheetOrder.length) {
        addSel.classList.remove('hidden');
        addSel.innerHTML = '<option value="">+ Agregar concepto…</option>' +
          state.sheetOrder.map(function (k) {
            var d = state.catalog[k] || '';
            return '<option value="' + esc(k) + '">' + esc(k) + ' · ' + esc(d.length > 48 ? d.slice(0, 48) + '…' : d) + '</option>';
          }).join('');
        addSel.value = '';
      } else {
        addSel.classList.add('hidden');
      }
    }

    var tipoSel = el('fia-v-tipo');
    if (tipoSel) tipoSel.value = p.tipo === 'CROQUIS' ? 'CROQUIS' : 'REPORTE';

    var useChk = el('fia-v-use');
    if (useChk) useChk.checked = !(p.omitLocal || p.es_duplicada || !p.es_evidencia_obra);

    var navList = filtered.length ? filtered : state.photos;
    var prevBtn = el('fia-v-prev');
    var nextBtn = el('fia-v-next');
    if (prevBtn) prevBtn.disabled = navList.length <= 1;
    if (nextBtn) nextBtn.disabled = navList.length <= 1;

    // Resaltar tarjeta activa en la cuadrícula derecha
    var grid = el('fia-grid');
    if (grid) {
      var cards = grid.querySelectorAll('.fia-card[data-photo-id]');
      for (var i = 0; i < cards.length; i++) {
        cards[i].classList.toggle('is-viewing', cards[i].getAttribute('data-photo-id') === p.id);
      }
    }
  }

  window.openFiaPhotoViewer = function (photoId) {
    var p = state.photos.find(function (x) { return x.id === photoId; });
    if (!p) return;
    state.viewerPhotoId = p.id;
    resetViewerTransform();
    wireFiaViewerEvents();
    syncFiaPhotoViewer();
    var grid = el('fia-grid');
    if (grid) {
      var activeCard = grid.querySelector('.fia-card[data-photo-id="' + p.id + '"]');
      if (activeCard) activeCard.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  };

  window.closeFiaPhotoViewer = function () {
    state.viewerPhotoId = null;
    var panel = el('fia-viewer-panel');
    var drawer = el('drawer');
    var vImg = el('fia-v-img');
    if (panel) panel.classList.add('hidden');
    if (drawer) drawer.classList.remove('has-photo-viewer');
    if (vImg) { vImg.removeAttribute('src'); vImg.dataset.curId = ''; }
    var grid = el('fia-grid');
    if (grid) {
      var cards = grid.querySelectorAll('.fia-card.is-viewing');
      for (var i = 0; i < cards.length; i++) cards[i].classList.remove('is-viewing');
    }
  };

  function stepFiaViewer(delta) {
    if (!state.viewerPhotoId || !state.photos.length) return;
    var list = getFilteredPhotosList();
    if (!list.length) list = state.photos;
    var curIdx = list.findIndex(function (x) { return x.id === state.viewerPhotoId; });
    var nextIdx;
    if (curIdx >= 0) {
      nextIdx = (curIdx + delta + list.length) % list.length;
    } else {
      // Si la foto actual acaba de salir del filtro (ej. la asignaste estando en "Sin asignar"), avanzar desde su posición previa
      var base = Math.min(state.viewerLastFilterIdx, list.length - 1);
      nextIdx = delta > 0 ? base : ((base - 1 + list.length) % list.length);
    }
    if (list[nextIdx]) window.openFiaPhotoViewer(list[nextIdx].id);
  }

  function zoomFiaViewer(factor) {
    var next = Math.max(1, Math.min(5, state.viewerZoom * factor));
    state.viewerZoom = next;
    if (next <= 1.01) {
      state.viewerZoom = 1;
      state.viewerPanX = 0;
      state.viewerPanY = 0;
    }
    applyViewerTransform();
  }

  function wireFiaViewerEvents() {
    var panel = el('fia-viewer-panel');
    if (!panel || panel.dataset.wired === '1') return;
    panel.dataset.wired = '1';

    panel.addEventListener('click', function (e) {
      var actBtn = e.target.closest('[data-v-act]');
      if (actBtn) {
        var act = actBtn.getAttribute('data-v-act');
        if (act === 'close') window.closeFiaPhotoViewer();
        else if (act === 'prev') stepFiaViewer(-1);
        else if (act === 'next') stepFiaViewer(1);
        else if (act === 'zoom-in') zoomFiaViewer(1.3);
        else if (act === 'zoom-out') zoomFiaViewer(1 / 1.3);
        else if (act === 'zoom-reset') resetViewerTransform();
        else if (act === 'rotate') { state.viewerRot = (state.viewerRot + 90) % 360; applyViewerTransform(); }
        return;
      }

      var rmBtn = e.target.closest('[data-v-rm-clave]');
      if (rmBtn && state.viewerPhotoId) {
        var p = state.photos.find(function (x) { return x.id === state.viewerPhotoId; });
        if (!p) return;
        var cl = rmBtn.getAttribute('data-v-rm-clave');
        p.asignaciones = (p.asignaciones || []).filter(function (a) { return a.clave_concepto !== cl; });
        p.manualEdit = true;
        persistPhotoToCache(p);
        renderFotosIaSummary();
        renderFotosIaGrid();
        syncFiaPhotoViewer();
      }
    });

    panel.addEventListener('change', function (e) {
      if (!state.viewerPhotoId) return;
      var p = state.photos.find(function (x) { return x.id === state.viewerPhotoId; });
      if (!p) return;

      if (e.target.id === 'fia-v-add-sheet') {
        var newClave = e.target.value;
        if (newClave && !(p.asignaciones || []).some(function (a) { return a.clave_concepto === newClave; })) {
          p.asignaciones.push({ clave_concepto: newClave, confianza: 95, motivo: 'Asignado manualmente' });
          p.omitLocal = false; p.es_duplicada = false; p.es_evidencia_obra = true;
          p.analyzed = true; p.tiene_clasificacion_excel = true; p.manualEdit = true;
          persistPhotoToCache(p);
        }
        e.target.value = '';
      } else if (e.target.id === 'fia-v-tipo') {
        p.tipo = e.target.value === 'CROQUIS' ? 'CROQUIS' : 'REPORTE';
        p.manualEdit = true;
        persistPhotoToCache(p);
      } else if (e.target.id === 'fia-v-use') {
        var use = e.target.checked;
        p.manualEdit = true;
        if (use) { p.omitLocal = false; p.es_duplicada = false; p.es_evidencia_obra = true; p.analyzed = true; }
        else { p.es_duplicada = true; }
        persistPhotoToCache(p);
      }
      renderFotosIaSummary();
      renderFotosIaGrid();
      syncFiaPhotoViewer();
    });

    // Zoom con rueda del mouse, doble clic y paneo arrastrando
    var stage = el('fia-v-stage');
    var canvas = el('fia-v-canvas');
    if (stage && canvas) {
      stage.addEventListener('wheel', function (e) {
        if (!state.viewerPhotoId) return;
        e.preventDefault();
        zoomFiaViewer(e.deltaY < 0 ? 1.16 : (1 / 1.16));
      }, { passive: false });

      canvas.addEventListener('dblclick', function () {
        if (state.viewerZoom > 1.05) resetViewerTransform();
        else { state.viewerZoom = 2.25; applyViewerTransform(); }
      });

      var dragging = false, startX = 0, startY = 0, origPanX = 0, origPanY = 0;
      canvas.addEventListener('pointerdown', function (e) {
        if (state.viewerZoom <= 1.01) return;
        dragging = true;
        startX = e.clientX; startY = e.clientY;
        origPanX = state.viewerPanX; origPanY = state.viewerPanY;
        canvas.setPointerCapture(e.pointerId);
        canvas.classList.add('is-panning');
      });
      canvas.addEventListener('pointermove', function (e) {
        if (!dragging) return;
        state.viewerPanX = origPanX + (e.clientX - startX);
        state.viewerPanY = origPanY + (e.clientY - startY);
        applyViewerTransform();
      });
      var stopDrag = function () { dragging = false; canvas.classList.remove('is-panning'); };
      canvas.addEventListener('pointerup', stopDrag);
      canvas.addEventListener('pointercancel', stopDrag);

      // Swipe táctil izquierda/derecha en celular cuando no hay zoom activo
      var tStartX = 0, tStartY = 0, tActive = false;
      stage.addEventListener('touchstart', function (e) {
        if (e.touches.length !== 1 || state.viewerZoom > 1.05) { tActive = false; return; }
        tStartX = e.touches[0].clientX;
        tStartY = e.touches[0].clientY;
        tActive = true;
      }, { passive: true });
      stage.addEventListener('touchend', function (e) {
        if (!tActive || !e.changedTouches.length) return;
        tActive = false;
        var dx = e.changedTouches[0].clientX - tStartX;
        var dy = e.changedTouches[0].clientY - tStartY;
        if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.6) {
          stepFiaViewer(dx < 0 ? 1 : -1);
        }
      }, { passive: true });
    }

    // Atajos de teclado: ← / → para navegar, + / - zoom, R girar, Esc cerrar visor
    document.addEventListener('keydown', function (e) {
      if (!state.viewerPhotoId) return;
      var tag = (e.target && e.target.tagName || '').toLowerCase();
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        window.closeFiaPhotoViewer();
        return;
      }
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); stepFiaViewer(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); stepFiaViewer(1); }
      else if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomFiaViewer(1.25); }
      else if (e.key === '-') { e.preventDefault(); zoomFiaViewer(1 / 1.25); }
      else if (e.key === '0') { e.preventDefault(); resetViewerTransform(); }
      else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); state.viewerRot = (state.viewerRot + 90) % 360; applyViewerTransform(); }
    }, true);
  }

})();
