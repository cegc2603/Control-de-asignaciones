/* ============================================================================
   EXPEDIENTE DOCUMENTAL BASADO EN ARCHIVOS (v54)
   - Sincroniza automáticamente los bloques verdes de la tabla principal (Gantt)
   - Condición en Accesos: "Listado personal" (captura/PDF) completa al 100%
   - Auto-reemplazo limpio: al subir un archivo nuevo en la misma ranura,
     actualiza/reemplaza el anterior (lo manda a papelera de Drive) sin duplicar
   ============================================================================ */
(function () {
  'use strict';

  var SMALL_UPLOAD_BYTES = 3.2 * 1024 * 1024; // <= 3.2 MB vía Vercel
  var MAX_DIRECT_BYTES = 35 * 1024 * 1024;    // Hasta 35 MB directo a Apps Script

  var SLOTS = [
    {
      id: 'actas',
      title: 'Actas',
      hint: 'Carpeta ACTAS · PDF o Word',
      reqs: [{ key: 'any', label: 'Subir acta', accept: '.pdf,.doc,.docx,.jpg,.jpeg,.png,application/pdf,image/*' }],
      multiple: true,
      required: true,
      legacyChecks: [{ id: 'chk-actaini', prop: 'actaIni' }, { id: 'chk-actaent', prop: 'actaEnt' }]
    },
    {
      id: 'accesos',
      title: 'Accesos',
      hint: 'Excel + PDF o Listado personal',
      reqs: [
        { key: 'excel', label: 'Excel', accept: '.xlsx,.xls,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel' },
        { key: 'pdf', label: 'PDF', accept: '.pdf,application/pdf' },
        { key: 'listado', label: 'Listado personal', accept: '.png,.jpg,.jpeg,.webp,.pdf,image/*,application/pdf', completesSlot: true }
      ],
      required: true,
      legacyChecks: [{ id: 'chk-accesos', prop: 'accesos' }]
    },
    {
      id: 'certificacion',
      title: 'Certificación / Levantamiento',
      hint: 'Carpeta CERTIFICACIONES · PPTX + PDF',
      reqs: [
        { key: 'pptx', label: 'PPTX', accept: '.pptx,.ppt,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.ms-powerpoint' },
        { key: 'pdf', label: 'PDF', accept: '.pdf,application/pdf' }
      ],
      required: true,
      legacyChecks: [{ id: 'chk-cert', prop: 'cert' }]
    },
    {
      id: 'generador',
      title: 'Generador',
      hint: 'FICHERO - CARATULA AZUL · Excel + PDF',
      reqs: [
        { key: 'excel', label: 'Excel', accept: '.xlsx,.xls,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel' },
        { key: 'pdf', label: 'PDF', accept: '.pdf,application/pdf' }
      ],
      required: true,
      legacyChecks: [{ id: 'chk-ppt', prop: 'ppt' }]
    },
    {
      id: 'caratula',
      title: 'Carátula Azul',
      hint: 'FICHERO - CARATULA AZUL · Excel + PDF',
      reqs: [
        { key: 'excel', label: 'Excel', accept: '.xlsx,.xls,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel' },
        { key: 'pdf', label: 'PDF', accept: '.pdf,application/pdf' }
      ],
      required: true,
      legacyChecks: [{ id: 'chk-caratula', prop: 'caratula' }]
    },
    {
      id: 'fichero',
      title: 'Fichero',
      hint: 'FICHERO - CARATULA AZUL · Excel',
      reqs: [{ key: 'excel', label: 'Excel', accept: '.xlsx,.xls,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel' }],
      required: true,
      legacyChecks: []
    },
    {
      id: 'gmi',
      title: 'Cargas de Inversión / GMI',
      hint: 'FICHERO - CARATULA AZUL · Excel',
      reqs: [{ key: 'excel', label: 'Excel', accept: '.xlsx,.xls,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel' }],
      required: true,
      legacyChecks: []
    },
    {
      id: 'correo',
      title: 'Correo',
      hint: 'Carpeta CORREO · PDF',
      reqs: [{ key: 'pdf', label: 'PDF', accept: '.pdf,application/pdf' }],
      required: true,
      legacyChecks: [{ id: 'chk-vobo', prop: 'vobo' }]
    },
    {
      id: 'reporte_final',
      title: 'Reporte Final',
      hint: 'Carpeta REPORTE · Excel + PDF',
      reqs: [
        { key: 'excel', label: 'Excel', accept: '.xlsx,.xls,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel' },
        { key: 'pdf', label: 'PDF', accept: '.pdf,application/pdf' }
      ],
      required: true,
      legacyChecks: []
    },
    {
      id: 'extras',
      title: 'Cotización y Extras',
      hint: 'Carpeta COTIZACION · Opcional',
      reqs: [{ key: 'any', label: 'Subir archivo', accept: '.pdf,.xlsx,.xls,.xlsm,.doc,.docx,.ppt,.pptx,.jpg,.jpeg,.png,.webp,image/*,application/pdf' }],
      multiple: true,
      required: false,
      legacyChecks: []
    }
  ];

  var state = {
    udaCode: '',
    udaObj: null,
    folderUrl: '',
    folderName: '',
    files: [],
    expandedSlots: {},
    loadedFromDrive: false,
    loading: false,
    uploadingSlot: ''
  };

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return typeof escapeText === 'function'
      ? escapeText(String(s == null ? '' : s))
      : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
  }

  function detectFileKind(name, mimeType, description, slotId) {
    var desc = String(description || '');
    var km = desc.match(/kind:([a-z0-9_]+)/i);
    if (km && km[1].toLowerCase() === 'listado') return 'listado';

    var n = String(name || '').toLowerCase();
    var m = String(mimeType || '').toLowerCase();
    if (slotId === 'accesos' && (m.indexOf('image/') === 0 || /\.(jpe?g|png|webp|gif)$/.test(n) || /listado|personal|correo/.test(n))) {
      return 'listado';
    }
    if (m === 'application/pdf' || /\.pdf$/.test(n)) return 'pdf';
    if (m.indexOf('spreadsheet') !== -1 || m.indexOf('excel') !== -1 || /\.(xlsx|xls|xlsm|csv)$/.test(n)) return 'excel';
    if (m.indexOf('presentation') !== -1 || m.indexOf('powerpoint') !== -1 || /\.(pptx|ppt)$/.test(n)) return 'pptx';
    if (m.indexOf('image/') === 0 || /\.(jpe?g|png|webp|gif)$/.test(n)) return 'image';
    return 'file';
  }

  function inferSlotFromFile(f) {
    var desc = String(f.description || '');
    var m = desc.match(/slot:([a-z0-9_]+)/i);
    if (m && SLOTS.some(function (s) { return s.id === m[1].toLowerCase(); })) {
      return m[1].toLowerCase();
    }

    var sub = String(f.subfolder || '').toUpperCase().trim();
    var n = String(f.name || '').toLowerCase();

    if (sub === 'ACCESOS') return 'accesos';
    if (sub === 'ACTAS') return 'actas';
    if (sub === 'CERTIFICACIONES' || sub === 'CERTIFICACION') return 'certificacion';
    if (sub === 'CORREO' || sub === 'CORREOS') return 'correo';
    if (sub === 'REPORTE' || sub === 'REPORTES') return 'reporte_final';
    if (sub === 'COTIZACION' || sub === 'COTIZACIONES' || sub === 'EXTRAS') return 'extras';
    if (sub === 'CARATULA AZUL') return 'caratula';

    if (sub.indexOf('FICHERO') !== -1) {
      if (/generador|con_fotos|fotograf/.test(n)) return 'generador';
      if (/gmi|carga|inversi/.test(n)) return 'gmi';
      if (/caratula|carátula/.test(n)) return 'caratula';
      if (/fichero/.test(n)) return 'fichero';
      return detectFileKind(n, f.mimeType, '', '') === 'pdf' ? 'caratula' : 'fichero';
    }

    if (/acta|inicio|entrega/.test(n)) return 'actas';
    if (/acceso|listado.*personal/.test(n)) return 'accesos';
    if (/certific|levantam/.test(n)) return 'certificacion';
    if (/generador|con_fotos|fotograf/.test(n)) return 'generador';
    if (/caratula|carátula/.test(n)) return 'caratula';
    if (/fichero/.test(n)) return 'fichero';
    if (/gmi|carga|inversi/.test(n)) return 'gmi';
    if (/correo|mail|vobo/.test(n)) return 'correo';
    if (/reporte/.test(n)) return 'reporte_final';
    return 'extras';
  }

  function setStatus(msg, isErr) {
    var st = el('exp-drive-status');
    if (!st) return;
    st.textContent = msg || '';
    st.style.color = isErr ? 'var(--red)' : '#475569';
  }

  function getFilesForSlot(slotId) {
    return state.files.filter(function (f) { return f.slot === slotId; });
  }

  function computeSlotProgress(slot) {
    var files = getFilesForSlot(slot.id);
    if (!slot.required) {
      return { files: files, doneCount: files.length, totalReq: 0, pct: 0, complete: false, shortcutComplete: false };
    }

    // Condición especial: si existe un archivo con completesSlot (ej. Listado personal en Accesos), marca 100%
    var shortcutReq = slot.reqs.find(function (r) { return r.completesSlot; });
    if (shortcutReq && files.some(function (f) { return f.kind === shortcutReq.key; })) {
      return { files: files, doneCount: 1, totalReq: 1, pct: 100, complete: true, shortcutComplete: true };
    }

    var normalReqs = slot.reqs.filter(function (r) { return !r.completesSlot; });
    var totalReq = normalReqs.length;
    var met = 0;
    normalReqs.forEach(function (req) {
      var found = files.some(function (f) {
        if (req.key === 'any') return true;
        return f.kind === req.key;
      });
      if (found) met++;
    });
    var pct = totalReq ? Math.round((met / totalReq) * 100) : 0;
    return { files: files, doneCount: met, totalReq: totalReq, pct: pct, complete: met >= totalReq, shortcutComplete: false };
  }

  var EXP_CACHE_KEY = 'bbva_exp_progress_v1';

  function readExpProgressCache() {
    try {
      return JSON.parse(localStorage.getItem(EXP_CACHE_KEY) || '{}') || {};
    } catch (_) {
      return {};
    }
  }

  function writeExpProgressCache(udaCode, entry) {
    if (!udaCode) return;
    try {
      var map = readExpProgressCache();
      map[udaCode] = entry;
      localStorage.setItem(EXP_CACHE_KEY, JSON.stringify(map));
    } catch (_) {}
  }

  window.getExpedienteProgressForUda = function (u) {
    if (!u || !u.uda) return { states: [], count: 0, total: 9 };
    var map = readExpProgressCache();
    var cached = map[u.uda];
    if (cached && Array.isArray(cached.states) && cached.states.length) {
      return cached;
    }
    var flags = [u.vobo, u.accesos, u.cert, u.caratula, u.actaIni, u.actaEnt, u.ppt];
    return {
      states: flags.map(function (f) { return f ? 'on' : ''; }),
      count: flags.filter(Boolean).length,
      total: 7
    };
  };

  function syncLegacyCheckboxes(persistToTable) {
    var reqSlots = SLOTS.filter(function (s) { return s.required; });
    var completedSlots = 0;
    var totalPctSum = 0;
    var slotStates = [];
    var u = (typeof udas !== 'undefined' && Array.isArray(udas) && state.udaCode)
      ? udas.find(function (x) { return x.uda === state.udaCode; })
      : null;
    var changedUda = false;

    reqSlots.forEach(function (slot) {
      var info = computeSlotProgress(slot);
      if (info.complete) completedSlots++;
      totalPctSum += info.pct;
      slotStates.push(info.complete ? 'on' : (info.pct > 0 ? 'half' : ''));
      (slot.legacyChecks || []).forEach(function (chk) {
        var box = el(chk.id);
        if (box) box.checked = info.complete;
        if (persistToTable && state.loadedFromDrive && u && Boolean(u[chk.prop]) !== Boolean(info.complete)) {
          u[chk.prop] = Boolean(info.complete);
          changedUda = true;
        }
      });
    });

    var meter = el('drawer-exp-meter');
    var fill = el('drawer-exp-bar-fill');
    var overallPct = reqSlots.length ? Math.round(totalPctSum / reqSlots.length) : 0;
    if (meter) meter.textContent = completedSlots + ' / ' + reqSlots.length;
    if (fill) fill.style.width = overallPct + '%';

    if (typeof window.syncDrawerBaselineCheckboxes === 'function') {
      window.syncDrawerBaselineCheckboxes();
    }

    if (persistToTable && state.loadedFromDrive && state.udaCode) {
      writeExpProgressCache(state.udaCode, {
        states: slotStates,
        count: completedSlots,
        total: reqSlots.length,
        updatedAt: Date.now()
      });
      if (changedUda && typeof saveData === 'function') saveData();
      if (typeof renderAll === 'function') renderAll();
      if (typeof renderCompletadasView === 'function') renderCompletadasView();
      if (typeof renderCanceladasView === 'function') renderCanceladasView();
    }
  }

  function renderExpedienteUI(persistToTable) {
    var grid = el('exp-slots-grid');
    var folderBtn = el('btn-exp-open-folder');
    if (folderBtn) {
      if (state.folderUrl) {
        folderBtn.href = state.folderUrl;
        folderBtn.classList.remove('hidden');
      } else {
        folderBtn.classList.add('hidden');
      }
    }

    syncLegacyCheckboxes(Boolean(persistToTable));

    if (!grid) return;
    if (state.loading && !state.files.length) {
      grid.innerHTML = '<div class="exp-loading">Sincronizando expediente con Google Drive…</div>';
      return;
    }

    grid.innerHTML = SLOTS.map(function (slot) {
      var info = computeSlotProgress(slot);
      var isBusy = state.uploadingSlot === slot.id;
      var cardCls = 'exp-slot-card' +
        (slot.required ? (info.complete ? ' is-complete' : (info.pct > 0 ? ' is-partial' : '')) : ' is-extras') +
        (isBusy ? ' is-busy' : '');

      var statusBadge = '';
      if (!slot.required) {
        statusBadge = '<span class="exp-slot-badge exp-badge-opt">' +
          (info.files.length ? (info.files.length + ' archivo(s)') : 'Opcional') + '</span>';
      } else if (info.complete) {
        statusBadge = '<span class="exp-slot-badge exp-badge-ok">' +
          'Completo' + '</span>';
      } else if (info.pct > 0) {
        statusBadge = '<span class="exp-slot-badge exp-badge-half">' + info.doneCount + ' / ' + info.totalReq + '</span>';
      } else {
        statusBadge = '<span class="exp-slot-badge exp-badge-pend">Pendiente</span>';
      }

      var barHtml = slot.required
        ? '<div class="exp-slot-bar"><i style="width:' + info.pct + '%"></i></div>'
        : '';

      var actionBtns = slot.reqs.map(function (req) {
        var hasIt = slot.required && info.files.some(function (f) { return req.key === 'any' || f.kind === req.key; });
        var btnCls = hasIt ? 'exp-up-btn is-done' : 'exp-up-btn';
        var label = hasIt ? ('✓ ' + req.label) : ('+ ' + req.label);
        return '<button type="button" class="' + btnCls + '" data-exp-upload="' + slot.id + '" data-exp-kind="' + req.key + '" data-exp-accept="' + esc(req.accept) + '" title="Subir o reemplazar ' + esc(req.label) + ' para ' + esc(slot.title) + '">' + esc(label) + '</button>';
      }).join('');

      var filesHtml = '';
      if (info.files.length) {
        filesHtml = '<div class="exp-file-list">' + info.files.map(function (f) {
          var kindTag = f.kind === 'listado' ? 'LIST' : (f.kind === 'pdf' ? 'PDF' : (f.kind === 'excel' ? 'XLS' : (f.kind === 'pptx' ? 'PPT' : (f.kind === 'image' ? 'IMG' : 'DOC'))));
          var kindCls = f.kind === 'pdf' ? 'is-pdf' : (f.kind === 'excel' ? 'is-xls' : 'is-other');
          return '<div class="exp-file-row">' +
            '<button type="button" class="exp-file-open" data-exp-preview="' + esc(f.id) + '" title="Clic para vista previa: ' + esc(f.name) + '">' +
              '<span class="exp-kind-pill ' + kindCls + '">' + kindTag + '</span>' +
              '<span class="exp-file-name">' + esc(f.name) + '</span>' +
            '</button>' +
            (f.kind === 'excel' && f.downloadUrl
              ? '<a href="' + esc(f.downloadUrl) + '" target="_blank" rel="noopener noreferrer" class="exp-file-dl" title="Descargar para abrir en Excel">Abrir</a>'
              : '') +
            '<button type="button" class="exp-file-rm" data-exp-delete="' + esc(f.id) + '" title="Quitar archivo">×</button>' +
          '</div>';
        }).join('') + '</div>';
      }

      var isOpen = Boolean(state.expandedSlots[slot.id] || isBusy);
      var countPill = info.files.length ? ('<span class="exp-file-cnt">' + info.files.length + '</span>') : '';
      return '<div class="' + cardCls + (isOpen ? ' is-open' : ' is-collapsed') + '" data-exp-drop-slot="' + slot.id + '">' +
        '<div class="exp-slot-head" data-exp-toggle="' + slot.id + '" role="button" tabindex="0" title="Clic para expandir o contraer · También puedes arrastrar archivos aquí">' +
          '<div class="exp-slot-top">' +
            '<div class="exp-slot-title-wrap">' +
              '<span class="exp-chev">' + (isOpen ? '▾' : '▸') + '</span>' +
              '<strong>' + esc(slot.title) + '</strong>' +
              countPill +
            '</div>' +
            statusBadge +
          '</div>' +
          barHtml +
        '</div>' +
        (isOpen
          ? ('<div class="exp-slot-body">' +
              '<small class="exp-slot-hint">' + esc(slot.hint) + '</small>' +
              '<div class="exp-slot-actions">' + actionBtns + '</div>' +
              filesHtml +
            '</div>')
          : '') +
      '</div>';
    }).join('');
  }

  function readFileAsBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('No se pudo leer el archivo ' + file.name)); };
      reader.onload = function () {
        var res = String(reader.result || '');
        resolve(res.split(',')[1] || '');
      };
      reader.readAsDataURL(file);
    });
  }

  async function uploadDirectToDrive(udaCode, udaObj, slotId, kind, file, mimeType, onProgress) {
    var MAX_GAS_BYTES = 35 * 1024 * 1024; // ~35 MB reales (~47 MB en base64, dentro del tope de 50 MB de Apps Script)
    if (file.size > MAX_GAS_BYTES) {
      throw new Error('"' + file.name + '" supera los 35 MB permitidos por subida web. Guárdalo en tu carpeta local ASIGNACIONES y dale Actualizar.');
    }

    if (typeof onProgress === 'function') onProgress(10);
    var cfg = await api('expediente-drive', {
      subAction: 'direct-config',
      uda: udaCode
    });
    if (!cfg || !cfg.webhookUrl || !cfg.token) {
      throw new Error((cfg && cfg.error) || 'No se pudo obtener configuración de subida directa.');
    }

    if (typeof onProgress === 'function') onProgress(25);
    var b64 = await readFileAsBase64(file);
    if (typeof onProgress === 'function') onProgress(55);

    var payload = {
      token: cfg.token,
      secret: cfg.token,
      tipo: 'expediente',
      action: 'upload',
      uda: udaCode,
      sucursal: udaObj ? (udaObj.sucursal || '') : '',
      cr: udaObj ? (udaObj.cr || '') : '',
      slot: slotId,
      kind: kind,
      name: file.name,
      mimeType: mimeType,
      base64: b64,
      autor: cfg.autor || 'operacion'
    };

    var r = await fetch(cfg.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
      body: JSON.stringify(payload)
    });

    if (typeof onProgress === 'function') onProgress(95);
    var d = await r.json().catch(function () { return {}; });
    if (!r.ok || !d || d.ok === false) {
      throw new Error((d && d.error) || 'Google Apps Script rechazó el archivo pesado.');
    }
    if (typeof onProgress === 'function') onProgress(100);
    return d;
  }

  async function uploadSingleFileToSlot(slotId, file, explicitKind) {
    if (!state.udaCode) return;
    var slotObj = SLOTS.find(function (s) { return s.id === slotId; });
    var kind = (explicitKind && explicitKind !== 'any') ? explicitKind : detectFileKind(file.name, file.type, '', slotId);
    var mimeType = file.type || (kind === 'pdf' ? 'application/pdf' : (kind === 'excel' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/octet-stream'));

    // Buscar si ya existe un archivo previo en la misma ranura+tipo para reemplazarlo (excepto en extras/múltiples)
    var toReplace = [];
    if (slotObj && slotObj.required && !slotObj.multiple) {
      toReplace = state.files.filter(function (f) { return f.slot === slotId && f.kind === kind; });
    }

    state.uploadingSlot = slotId;
    renderExpedienteUI(false);
    var mbStr = (file.size / (1024 * 1024)).toFixed(1);
    setStatus((toReplace.length ? 'Actualizando "' : 'Subiendo "') + file.name + '" (' + mbStr + ' MB)…', false);

    try {
      var res;
      if (file.size > SMALL_UPLOAD_BYTES) {
        res = await uploadDirectToDrive(state.udaCode, state.udaObj, slotId, kind, file, mimeType, function (pct) {
          setStatus('Subiendo "' + file.name + '" directo a Drive… ' + pct + '%', false);
        });
      } else {
        var b64 = await readFileAsBase64(file);
        res = await api('expediente-drive', {
          subAction: 'upload',
          uda: state.udaCode,
          sucursal: state.udaObj ? (state.udaObj.sucursal || '') : '',
          cr: state.udaObj ? (state.udaObj.cr || '') : '',
          slot: slotId,
          kind: kind,
          name: file.name,
          mimeType: mimeType,
          base64: b64
        });
      }

      if (res.folderUrl) state.folderUrl = res.folderUrl;
      if (res.folderName) state.folderName = res.folderName;
      if (res.file) {
        var fObj = res.file;
        fObj.slot = slotId;
        fObj.kind = kind;
        // Reemplazar en Drive los archivos anteriores de esa misma ranura+tipo
        for (var r = 0; r < toReplace.length; r++) {
          var oldId = toReplace[r].id;
          if (oldId && oldId !== fObj.id) {
            api('expediente-drive', { subAction: 'delete', uda: state.udaCode, fileId: oldId }).catch(function () {});
            state.files = state.files.filter(function (x) { return x.id !== oldId; });
          }
        }
        state.files.unshift(fObj);
        state.loadedFromDrive = true;
      }
      setStatus((toReplace.length ? 'Actualizado (reemplazó anterior): ' : 'Guardado en Drive: ') + file.name, false);
    } catch (err) {
      setStatus(err.message || 'No se pudo subir el archivo.', true);
    } finally {
      state.uploadingSlot = '';
      renderExpedienteUI(true);
    }
  }

  async function openExpedientePreview(fileId) {
    var f = state.files.find(function (x) { return x.id === fileId; });
    if (!f) return;

    var modal = el('gastoPreviewModal');
    var titleEl = el('gasto-preview-title');
    var counterEl = el('gasto-preview-counter');
    var bodyEl = el('gasto-preview-body');
    var prevBtn = el('gasto-preview-prev');
    var nextBtn = el('gasto-preview-next');
    var openLink = el('gasto-preview-open');

    if (!modal || !bodyEl) {
      if (f.viewUrl) window.open(f.viewUrl, '_blank', 'noopener');
      return;
    }

    if (titleEl) titleEl.textContent = f.name || 'Documento';
    if (counterEl) counterEl.textContent = f.subfolder || (f.kind === 'excel' ? 'Excel' : (f.kind === 'pdf' ? 'PDF' : 'Archivo'));
    if (prevBtn) prevBtn.disabled = true;
    if (nextBtn) nextBtn.disabled = true;
    if (openLink) {
      if (f.viewUrl) {
        openLink.href = f.viewUrl;
        openLink.classList.remove('hidden');
      } else {
        openLink.classList.add('hidden');
      }
    }

    bodyEl.innerHTML = '<div style="color:#e2e8f0;padding:28px;text-align:center;font-size:13px">Preparando vista previa…</div>';
    modal.classList.add('open');

    var isImg = /\.(jpe?g|png|webp|gif)$/i.test(f.name || '') || String(f.mimeType || '').indexOf('image/') === 0;

    try {
      // Habilita permisos de lectura en Drive (archivos subidos desde PC no tenían ANYONE_WITH_LINK)
      // y si es imagen o PDF ligero, trae también base64 directo por si el navegador bloquea iframes/cookies
      var prep = await api('expediente-drive', {
        subAction: 'share-preview',
        uda: state.udaCode,
        fileId: f.id
      });

      bodyEl.innerHTML = '';

      if (isImg) {
        var img = document.createElement('img');
        img.src = (prep && prep.dataUrl)
          ? prep.dataUrl
          : ('https://drive.google.com/thumbnail?id=' + encodeURIComponent(f.id) + '&sz=w1600');
        img.alt = f.name || 'Vista previa';
        img.style.cssText = 'max-width:100%;max-height:70vh;object-fit:contain;margin:auto;display:block';
        bodyEl.appendChild(img);
        return;
      }

      if (f.kind === 'pdf' && prep && prep.base64) {
        try {
          var pdfjs = await import('/vendor/pdf.min.mjs');
          pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs';
          var bin = atob(prep.base64);
          var bytes = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          var task = pdfjs.getDocument({ data: bytes, isEvalSupported: false, useWasm: false });
          var pdf = await task.promise;
          var wrap = document.createElement('div');
          wrap.style.cssText = 'width:100%;max-height:70vh;overflow:auto;padding:10px;box-sizing:border-box;text-align:center';
          var maxPages = Math.min(pdf.numPages, 12);
          for (var p = 1; p <= maxPages; p++) {
            var page = await pdf.getPage(p);
            var vp = page.getViewport({ scale: 1.3 });
            var canvas = document.createElement('canvas');
            canvas.width = vp.width;
            canvas.height = vp.height;
            canvas.style.cssText = 'max-width:100%;height:auto;display:block;margin:0 auto 12px;background:#fff;border-radius:4px;box-shadow:0 4px 16px rgba(0,0,0,.4)';
            await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
            wrap.appendChild(canvas);
          }
          bodyEl.appendChild(wrap);
          await task.destroy();
          return;
        } catch (_pdfErr) {}
      }
    } catch (_e) {
      bodyEl.innerHTML = '';
    }

    // Respaldo universal con iframe de Drive (ya con permisos de vista actualizados)
    var iframe = document.createElement('iframe');
    iframe.src = 'https://drive.google.com/file/d/' + encodeURIComponent(f.id) + '/preview';
    iframe.allow = 'autoplay';
    iframe.style.cssText = 'width:100%;height:70vh;border:none;background:#fff';
    bodyEl.appendChild(iframe);
  }

  async function deleteFileFromSlot(fileId) {
    var f = state.files.find(function (x) { return x.id === fileId; });
    if (!f) return;
    if (!confirm('¿Quitar "' + f.name + '" del expediente (se enviará a la papelera de Drive)?')) return;
    setStatus('Eliminando "' + f.name + '"…', false);
    try {
      await api('expediente-drive', {
        subAction: 'delete',
        uda: state.udaCode,
        fileId: fileId
      });
      state.files = state.files.filter(function (x) { return x.id !== fileId; });
      setStatus('Archivo quitado del expediente.', false);
      renderExpedienteUI(true);
    } catch (err) {
      setStatus(err.message || 'No se pudo eliminar el archivo.', true);
    }
  }

  async function loadExpedienteForCurrentUda(silent) {
    if (!state.udaCode) return;
    state.loading = true;
    if (!silent) renderExpedienteUI(false);
    try {
      var res = await api('expediente-drive', {
        subAction: 'list',
        uda: state.udaCode,
        sucursal: state.udaObj ? (state.udaObj.sucursal || '') : '',
        cr: state.udaObj ? (state.udaObj.cr || '') : ''
      });
      state.folderUrl = res.folderUrl || '';
      state.folderName = res.folderName || '';
      var raw = Array.isArray(res.files) ? res.files : [];
      state.files = raw.map(function (f) {
        var slotId = inferSlotFromFile(f);
        return {
          id: f.id,
          name: f.name || 'Archivo',
          mimeType: f.mimeType || '',
          description: f.description || '',
          subfolder: f.subfolder || '',
          viewUrl: f.viewUrl || f.url || '',
          downloadUrl: f.downloadUrl || ('https://drive.google.com/uc?export=download&id=' + encodeURIComponent(f.id)),
          slot: slotId,
          kind: detectFileKind(f.name, f.mimeType, f.description, slotId)
        };
      });
      state.loadedFromDrive = true;
      if (!silent) setStatus(state.files.length ? (state.files.length + ' archivo(s) detectados en las subcarpetas de Drive.') : 'Carpeta lista en Drive. Sube o arrastra tus archivos en cada tarjeta.', false);
    } catch (err) {
      if (!silent) setStatus(err.message || 'No se pudo consultar la carpeta en Drive.', true);
    } finally {
      state.loading = false;
      renderExpedienteUI(true);
    }
  }

  window.ExpedienteDrive = {
    initForDrawer: function (u) {
      if (!u) return;
      var changed = state.udaCode !== u.uda;
      state.udaCode = u.uda;
      state.udaObj = u;
      if (changed) {
        state.files = [];
        state.expandedSlots = {};
        state.loadedFromDrive = false;
        state.folderUrl = '';
        state.folderName = '';
        setStatus('');
      }
      renderExpedienteUI(false);
      loadExpedienteForCurrentUda(true);
    },
    refresh: function () {
      loadExpedienteForCurrentUda(false);
    },
    toggleAll: function () {
      var anyOpen = SLOTS.some(function (s) { return !!state.expandedSlots[s.id]; });
      state.expandedSlots = {};
      if (!anyOpen) {
        SLOTS.forEach(function (s) { state.expandedSlots[s.id] = true; });
      }
      renderExpedienteUI(false);
    },
    ensureFolderForUda: function (u) {
      if (!u || !u.uda) return;
      api('expediente-drive', {
        subAction: 'init',
        uda: u.uda,
        sucursal: u.sucursal || '',
        cr: u.cr || ''
      }).catch(function () {});
    },
    uploadGeneratedBlob: async function (udaCode, slotId, blob, filename) {
      if (!udaCode || !blob || !filename) return false;
      if (blob.size > MAX_DIRECT_BYTES) return false;
      try {
        var mime = blob.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        var file = new File([blob], filename, { type: mime });
        var u = (typeof udas !== 'undefined' && Array.isArray(udas) ? udas.find(function (x) { return x.uda === udaCode; }) : null) || {};
        var kind = detectFileKind(filename, mime, '', slotId);
        var res;
        if (file.size > SMALL_UPLOAD_BYTES) {
          res = await uploadDirectToDrive(udaCode, u, slotId || 'generador', kind, file, mime);
        } else {
          var b64 = await readFileAsBase64(file);
          res = await api('expediente-drive', {
            subAction: 'upload',
            uda: udaCode,
            sucursal: u.sucursal || '',
            cr: u.cr || '',
            slot: slotId || 'generador',
            kind: kind,
            name: filename,
            mimeType: mime,
            base64: b64
          });
        }
        if (res.ok && res.file && state.udaCode === udaCode) {
          var fObj = res.file;
          fObj.slot = slotId || 'generador';
          fObj.kind = detectFileKind(fObj.name, fObj.mimeType, fObj.description, fObj.slot);
          state.files.unshift(fObj);
          state.loadedFromDrive = true;
          if (res.folderUrl) state.folderUrl = res.folderUrl;
          renderExpedienteUI(true);
        }
        return Boolean(res && res.ok);
      } catch (_) {
        return false;
      }
    }
  };

  /* ---------- Delegación de clics y Drag & Drop ---------- */
  var hiddenPicker = null;
  var pendingPick = null;

  function ensureHiddenPicker() {
    if (hiddenPicker) return hiddenPicker;
    hiddenPicker = document.createElement('input');
    hiddenPicker.type = 'file';
    hiddenPicker.style.display = 'none';
    hiddenPicker.addEventListener('change', async function () {
      var files = Array.from(hiddenPicker.files || []);
      hiddenPicker.value = '';
      if (!files.length || !pendingPick) return;
      var pick = pendingPick;
      pendingPick = null;
      for (var i = 0; i < files.length; i++) {
        await uploadSingleFileToSlot(pick.slotId, files[i], pick.kind);
      }
    });
    document.body.appendChild(hiddenPicker);
    return hiddenPicker;
  }

  document.addEventListener('click', function (ev) {
    var toggleEl = ev.target.closest('[data-exp-toggle]');
    if (toggleEl) {
      var sId = toggleEl.getAttribute('data-exp-toggle');
      state.expandedSlots[sId] = !state.expandedSlots[sId];
      renderExpedienteUI(false);
      return;
    }
    var upBtn = ev.target.closest('[data-exp-upload]');
    if (upBtn) {
      var slotId = upBtn.getAttribute('data-exp-upload');
      var kind = upBtn.getAttribute('data-exp-kind') || 'any';
      var accept = upBtn.getAttribute('data-exp-accept') || '';
      var slot = SLOTS.find(function (s) { return s.id === slotId; });
      var picker = ensureHiddenPicker();
      picker.accept = accept;
      picker.multiple = Boolean(slot && slot.multiple);
      pendingPick = { slotId: slotId, kind: kind };
      picker.click();
      return;
    }

    var prevBtn = ev.target.closest('[data-exp-preview]');
    if (prevBtn) {
      openExpedientePreview(prevBtn.getAttribute('data-exp-preview'));
      return;
    }

    var rmBtn = ev.target.closest('[data-exp-delete]');
    if (rmBtn) {
      deleteFileFromSlot(rmBtn.getAttribute('data-exp-delete'));
      return;
    }
  });

  document.addEventListener('dragover', function (ev) {
    var card = ev.target.closest && ev.target.closest('[data-exp-drop-slot]');
    if (!card) return;
    ev.preventDefault();
    card.classList.add('is-dragover');
  });

  document.addEventListener('dragleave', function (ev) {
    var card = ev.target.closest && ev.target.closest('[data-exp-drop-slot]');
    if (!card) return;
    if (!card.contains(ev.relatedTarget)) card.classList.remove('is-dragover');
  });

  document.addEventListener('drop', async function (ev) {
    var card = ev.target.closest && ev.target.closest('[data-exp-drop-slot]');
    if (!card) return;
    ev.preventDefault();
    card.classList.remove('is-dragover');
    var slotId = card.getAttribute('data-exp-drop-slot');
    var files = Array.from((ev.dataTransfer && ev.dataTransfer.files) || []);
    for (var i = 0; i < files.length; i++) {
      await uploadSingleFileToSlot(slotId, files[i], '');
    }
  });

  /* ---------- Auto-sincronización silenciosa (sin picar Actualizar) ---------- */
  var batchSyncRunning = false;
  var lastDrawerSyncAt = 0;

  function computeProgressEntryFromRawFiles(rawFiles) {
    var mapped = (Array.isArray(rawFiles) ? rawFiles : []).map(function (f) {
      var sId = inferSlotFromFile(f);
      return {
        slot: sId,
        kind: detectFileKind(f.name, f.mimeType, f.description, sId)
      };
    });
    var reqSlots = SLOTS.filter(function (s) { return s.required; });
    var completed = 0;
    var states = [];
    var flags = {};

    reqSlots.forEach(function (slot) {
      var sFiles = mapped.filter(function (x) { return x.slot === slot.id; });
      var shortcut = slot.reqs.find(function (r) { return r.completesSlot; });
      var pct = 0;
      var done = false;
      if (shortcut && sFiles.some(function (f) { return f.kind === shortcut.key; })) {
        pct = 100;
        done = true;
      } else {
        var normals = slot.reqs.filter(function (r) { return !r.completesSlot; });
        var met = 0;
        normals.forEach(function (req) {
          if (sFiles.some(function (f) { return req.key === 'any' || f.kind === req.key; })) met++;
        });
        pct = normals.length ? Math.round((met / normals.length) * 100) : 0;
        done = met >= normals.length;
      }
      if (done) completed++;
      states.push(done ? 'on' : (pct > 0 ? 'half' : ''));
      (slot.legacyChecks || []).forEach(function (chk) { flags[chk.prop] = done; });
    });

    return { states: states, count: completed, total: reqSlots.length, flags: flags, updatedAt: Date.now() };
  }

  async function runBackgroundBatchSync() {
    if (batchSyncRunning) return;
    if (typeof currentAccount !== 'undefined' && currentAccount && currentAccount.isProvider) return;
    if (typeof udas === 'undefined' || !Array.isArray(udas) || !udas.length) return;

    batchSyncRunning = true;
    try {
      var activeList = udas.filter(function (u) {
        return Boolean(u && u.uda);
      });
      var CHUNK = 25;
      var anyChanged = false;

      for (var i = 0; i < activeList.length; i += CHUNK) {
        var slice = activeList.slice(i, i + CHUNK).map(function (u) {
          return { uda: u.uda, sucursal: u.sucursal || '', cr: u.cr || '' };
        });
        var res = await api('expediente-drive', { subAction: 'batch-sync', items: slice });
        if (res && res.results && typeof res.results === 'object') {
          var cacheMap = readExpProgressCache();
          Object.keys(res.results).forEach(function (code) {
            var entry = computeProgressEntryFromRawFiles(res.results[code]);
            var prev = cacheMap[code];
            if (!prev || JSON.stringify(prev.states) !== JSON.stringify(entry.states)) {
              cacheMap[code] = { states: entry.states, count: entry.count, total: entry.total, updatedAt: entry.updatedAt };
              anyChanged = true;
            }
            var uObj = udas.find(function (x) { return x.uda === code; });
            if (uObj && entry.flags) {
              Object.keys(entry.flags).forEach(function (k) { uObj[k] = entry.flags[k]; });
            }
          });
          try { localStorage.setItem(EXP_CACHE_KEY, JSON.stringify(cacheMap)); } catch (_) {}
        }
      }

      if (anyChanged) {
        if (typeof renderAll === 'function') renderAll();
        if (typeof renderCompletadasView === 'function') renderCompletadasView();
        if (typeof renderCanceladasView === 'function') renderCanceladasView();
      }
    } catch (_) {
    } finally {
      batchSyncRunning = false;
    }
  }

  function maybeAutoRefreshOpenDrawer() {
    var drawer = el('drawer');
    if (!drawer || !drawer.classList.contains('open')) return;
    if (!state.udaCode || state.loading || state.uploadingSlot) return;
    var now = Date.now();
    if (now - lastDrawerSyncAt < 4000) return;
    lastDrawerSyncAt = now;
    loadExpedienteForCurrentUda(true);
  }

  window.addEventListener('focus', function () {
    maybeAutoRefreshOpenDrawer();
  });

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') {
      maybeAutoRefreshOpenDrawer();
    }
  });

  // Mientras tengas abierto el panel de una asignación, revisa Drive solo cada 15 s
  setInterval(function () {
    if (document.visibilityState === 'visible') {
      maybeAutoRefreshOpenDrawer();
    }
  }, 15000);

  // Sincronización automática de todas las pastillas verdes al entrar y cada 90 s
  setTimeout(function () { runBackgroundBatchSync(); }, 3500);
  setInterval(function () {
    if (document.visibilityState === 'visible') runBackgroundBatchSync();
  }, 90000);
})();
