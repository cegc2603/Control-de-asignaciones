/* ============================================================================
   EVIDENCIAS EN SITIO (CÁMARA / GALERÍA → CARPETA POR UDA EN GOOGLE DRIVE)
   + BOTONES DIRECTOS A GOOGLE MAPS + CONFIGURACIÓN DE PUENTE APPS SCRIPT
   ============================================================================ */
(function () {
  'use strict';

  var evState = {
    udaCode: '',
    udaObj: null,
    files: [],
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
  window.buildGoogleMapsUrl = function (direccion, sucursal, region) {
    var addr = String(direccion || '').trim();
    if (!addr) return '';
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(addr);
  };

  window.syncDrawerMapsBtn = function (uOverride) {
    var input = el('edit-direccion');
    var btn = el('btn-drawer-maps');
    var u = uOverride || (typeof selectedUdaIndex === 'number' && selectedUdaIndex !== null && Array.isArray(udas) ? udas[selectedUdaIndex] : null);
    var dir = input ? String(input.value || '').trim() : String(u?.direccion || '').trim();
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

    // Actualizar tarjeta resumen de Modo Proveedor si está activa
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
            '<button type="button" class="btn btn-aqua prov-foto-cta" onclick="switchDrawerTab(\'tab-evidencias\')"><i class="fa-solid fa-images"></i> Subir fotos</button>' +
          '</div>';
      }
    }
  };

  window.openDrawerToEvidencias = function (code) {
    if (typeof openDrawerByUda === 'function') openDrawerByUda(code);
    if (typeof switchDrawerTab === 'function') switchDrawerTab('tab-evidencias');
  };

  /* ---------- 2. Compresión rápida en el teléfono (max 1600px JPEG 80%) ---------- */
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

  async function compressPhotoForDrive(file) {
    var MAX_SIDE = 1600;
    var QUALITY = 0.80;
    var img = await loadImageElement(file);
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

  /* ---------- 3. Listado y Subida de Fotos de la UDA ---------- */
  function setEvStatus(msg, isErr) {
    var st = el('ev-status');
    if (!st) return;
    st.textContent = msg || '';
    st.style.color = isErr ? 'var(--red)' : 'var(--ink-2)';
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
      if (!isProv && evState.folderUrl) {
        folderBox.classList.remove('hidden');
        folderBox.innerHTML =
          '<a href="' + esc(evState.folderUrl) + '" target="_blank" rel="noopener noreferrer" class="btn btn-line btn-xs">' +
            '<i class="fa-solid fa-folder-open"></i> Abrir carpeta en Drive' +
          '</a>' +
          (typeof can === 'function' && can('links.add')
            ? '<button type="button" class="btn btn-line btn-xs" onclick="linkEvidenciaFolderToExpediente()"><i class="fa-solid fa-plus"></i> Guardar carpeta en Expediente</button>'
            : '');
      } else {
        folderBox.classList.add('hidden');
        folderBox.innerHTML = '';
      }
    }

    if (!grid) return;
    if (evState.loading) {
      grid.innerHTML = '<div class="ev-empty">Consultando fotos de esta asignación…</div>';
      return;
    }
    if (!evState.files.length) {
      grid.innerHTML = '<div class="ev-empty">Aún no hay fotos cargadas. Toca <b>Subir todas las fotos</b> para cargar todo el lote de una sola vez.</div>';
      return;
    }

    grid.innerHTML = evState.files.map(function (f, i) {
      var dateStr = '';
      if (f.createdAt) {
        try {
          dateStr = new Date(f.createdAt).toLocaleString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
        } catch (e) {}
      }
      var thumb = f.thumbUrl || f.localPreview || '';
      return '<article class="ev-photo-card" onclick="openEvidenciaLightbox(' + i + ')" role="button" tabindex="0">' +
        '<div class="ev-thumb-wrap">' +
          (thumb ? '<img src="' + esc(thumb) + '" alt="' + esc(f.name || 'Foto') + '" loading="lazy">' : '<div class="ev-no-thumb"><i class="fa-solid fa-images"></i></div>') +
        '</div>' +
        '<div class="ev-meta">' +
          '<strong>' + esc(dateStr || f.name || ('Foto ' + (i + 1))) + '</strong>' +
        '</div>' +
      '</article>';
    }).join('');
  }

  window.initEvidenciasForDrawer = function (u) {
    if (!u) return;
    var changedUda = evState.udaCode !== u.uda;
    evState.udaCode = u.uda;
    evState.udaObj = u;
    if (changedUda) {
      evState.files = [];
      evState.folderUrl = '';
      evState.folderName = '';
      setEvStatus('');
    }
    renderEvidenciasGallery();
  };

  window.loadEvidenciasForCurrentUda = async function (silent) {
    if (!evState.udaCode || evState.loading) return;
    evState.loading = true;
    if (!silent) renderEvidenciasGallery();
    try {
      var res = await api('provider-photos-list', { uda: evState.udaCode });
      evState.loading = false;
      if (res.notConfigured) {
        setEvStatus(res.error || 'Almacenamiento en Google Drive pendiente de configurar.', false);
        renderEvidenciasGallery();
        return;
      }
      evState.files = Array.isArray(res.files) ? res.files : [];
      evState.folderUrl = res.folderUrl || '';
      evState.folderName = res.folderName || '';
      if (!silent) setEvStatus(evState.files.length ? (evState.files.length + ' foto(s) en la carpeta de esta asignación.') : '');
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
    setEvStatus('');
    if (progWrap) progWrap.classList.remove('hidden');
    if (progBar) progBar.style.width = '2%';
    if (progTxt) progTxt.textContent = 'Subiendo 0 de ' + rawFiles.length + ' fotos…';

    var total = rawFiles.length;
    var doneCount = 0;
    var okCount = 0;
    var lastErr = '';
    var stopAll = false;
    var cursor = 0;
    var CONCURRENCY = 3;

    async function worker() {
      while (!stopAll) {
        var idx = cursor++;
        if (idx >= total) break;
        var f = rawFiles[idx];
        try {
          var b64 = await compressPhotoForDrive(f);
          var upRes = await api('provider-photo-upload', {
            uda: evState.udaCode,
            origName: String(f.name || ('foto_' + (idx + 1))).slice(0, 120),
            data: b64
          });
          if (upRes.notConfigured) {
            lastErr = upRes.error || 'Falta configurar Google Drive en Ajustes.';
            stopAll = true;
            break;
          }
          if (upRes.file) {
            upRes.file.localPreview = 'data:image/jpeg;base64,' + b64;
            evState.files.unshift(upRes.file);
          }
          if (upRes.folderUrl) evState.folderUrl = upRes.folderUrl;
          if (upRes.folderName) evState.folderName = upRes.folderName;
          okCount++;
        } catch (err) {
          lastErr = err.message || 'Error al subir fotografía.';
        } finally {
          doneCount++;
          var pct = Math.round((doneCount / total) * 100);
          if (progBar) progBar.style.width = pct + '%';
          if (progTxt) progTxt.textContent = 'Subiendo ' + doneCount + ' de ' + total + ' fotos…';
          renderEvidenciasGallery();
        }
      }
    }

    var workers = [];
    for (var w = 0; w < Math.min(CONCURRENCY, total); w++) {
      workers.push(worker());
    }
    await Promise.all(workers);

    if (progBar) progBar.style.width = '100%';
    setTimeout(function () {
      if (progWrap) progWrap.classList.add('hidden');
      if (progBar) progBar.style.width = '0%';
    }, 700);

    evState.uploading = false;
    input.value = '';

    if (okCount > 0 && !lastErr) {
      setEvStatus('Listo: se subieron ' + okCount + ' foto(s) a la carpeta de la asignación.', false);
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
    if (cap) cap.textContent = (f.description || f.name || '');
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
          : 'Pendiente: pega la URL de tu Google Apps Script para crear carpetas automáticas por asignación.';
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

  window.copyGoogleAppsScriptTemplate = function () {
    var secIn = el('drive-webhook-secret');
    var chosenSecret = (secIn && secIn.value.trim()) ? secIn.value.trim() : ('itsmaid_drive_' + Math.random().toString(36).slice(2, 12));
    if (secIn && !secIn.value.trim()) secIn.value = chosenSecret;

    var scriptCode = [
      "const ROOT_FOLDER_ID = 'PEGA_AQUI_EL_ID_DE_TU_CARPETA_DE_DRIVE';",
      "const WEBHOOK_SECRET = '" + chosenSecret.replace(/'/g, '') + "';",
      "",
      "function sanitizeName_(s) {",
      "  return String(s || '').replace(/[\\\\/:*?\"<>|#]+/g, ' ').replace(/\\s+/g, ' ').trim().slice(0, 120);",
      "}",
      "function getOrCreateUdaFolder_(root, folderName, udaCode) {",
      "  const cleanTarget = sanitizeName_(folderName);",
      "  const codePrefix = sanitizeName_(udaCode);",
      "  const it = root.getFolders();",
      "  while (it.hasNext()) {",
      "    const f = it.next();",
      "    const n = f.getName();",
      "    if (n === cleanTarget || (codePrefix && n.indexOf(codePrefix) === 0)) return f;",
      "  }",
      "  return root.createFolder(cleanTarget || codePrefix || 'UDA');",
      "}",
      "function jsonOut_(obj) {",
      "  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);",
      "}",
      "function doPost(e) {",
      "  try {",
      "    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');",
      "    if (!WEBHOOK_SECRET || body.secret !== WEBHOOK_SECRET) return jsonOut_({ ok: false, error: 'Clave secreta no coincide.' });",
      "    const root = DriveApp.getFolderById(ROOT_FOLDER_ID);",
      "    const action = String(body.action || 'upload');",
      "    if (action === 'ping') return jsonOut_({ ok: true, rootName: root.getName() });",
      "    const udaCode = sanitizeName_(body.uda || '');",
      "    const sucursal = sanitizeName_(body.sucursal || '');",
      "    const cr = sanitizeName_(body.cr || '');",
      "    if (!udaCode) return jsonOut_({ ok: false, error: 'Falta código de UDA.' });",
      "    const folderLabel = [udaCode, sucursal, cr ? ('CR ' + cr) : ''].filter(Boolean).join(' · ');",
      "    const udaFolder = getOrCreateUdaFolder_(root, folderLabel, udaCode);",
      "    if (action === 'list') {",
      "      const files = [];",
      "      const fit = udaFolder.getFiles();",
      "      while (fit.hasNext()) {",
      "        const file = fit.next();",
      "        if (String(file.getMimeType() || '').indexOf('image/') !== 0) continue;",
      "        files.push({",
      "          id: file.getId(), name: file.getName(), description: file.getDescription() || '',",
      "          createdAt: file.getDateCreated().toISOString(), url: file.getUrl(),",
      "          thumbUrl: 'https://drive.google.com/thumbnail?id=' + file.getId() + '&sz=w800'",
      "        });",
      "      }",
      "      files.sort(function (a, b) { return b.createdAt.localeCompare(a.createdAt); });",
      "      return jsonOut_({ ok: true, folderUrl: udaFolder.getUrl(), folderName: udaFolder.getName(), files: files.slice(0, 120) });",
      "    }",
      "    const origBase = sanitizeName_(String(body.origName || 'foto').replace(/\.[^.]+$/, '')).slice(0, 60);",
      "    const autor = sanitizeName_(body.autor || 'tecnico');",
      "    const rawB64 = String(body.data || '').replace(/^data:[^;]+;base64,/, '');",
      "    if (!rawB64) return jsonOut_({ ok: false, error: 'Imagen vacía.' });",
      "    const ts = Utilities.formatDate(new Date(), 'America/Tijuana', 'yyyy-MM-dd_HH-mm-ss');",
      "    const fileName = [ts, origBase].filter(Boolean).join('_') + '.jpg';",
      "    const saved = udaFolder.createFile(Utilities.newBlob(Utilities.base64Decode(rawB64), 'image/jpeg', fileName));",
      "    saved.setDescription('Subido por ' + autor);",
      "    return jsonOut_({",
      "      ok: true, folderUrl: udaFolder.getUrl(), folderName: udaFolder.getName(),",
      "      file: { id: saved.getId(), name: saved.getName(), description: saved.getDescription() || '', createdAt: saved.getDateCreated().toISOString(), url: saved.getUrl(), thumbUrl: 'https://drive.google.com/thumbnail?id=' + saved.getId() + '&sz=w800' }",
      "    });",
      "  } catch (err) {",
      "    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });",
      "  }",
      "}"
    ].join('\n');

    navigator.clipboard.writeText(scriptCode);
    var st = el('drive-cfg-status');
    if (st) st.textContent = 'Código copiado al portapapeles con tu clave secreta lista. Pégalo en script.google.com y coloca el ID de tu carpeta.';
  };
})();
