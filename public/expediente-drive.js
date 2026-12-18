/* ============================================================================
   EXPEDIENTE DOCUMENTAL BASADO EN ARCHIVOS (v53 · SUBCARPETAS REALES EN DRIVE)
   - Respeta la estructura real dentro de ASIGNACIONES:
     ACCESOS | ACTAS | CERTIFICACIONES | CORREO | REPORTE |
     FICHERO - CARATULA AZUL (y CARATULA AZUL) | COTIZACION (y EXTRAS)
   - 9 apartados obligatorios con barra de progreso individual (50% / 100%)
   - 1 apartado opcional "Cotización y Extras" que NO afecta el progreso
   - Vista previa integrada + descarga directa + vínculo automático con Fotos IA
   ============================================================================ */
(function () {
  'use strict';

  var MAX_UPLOAD_BYTES = 3.4 * 1024 * 1024;

  var SLOTS = [
    {
      id: 'actas',
      title: 'Actas (Inicio / Entrega)',
      hint: 'Carpeta ACTAS · PDF',
      reqs: [{ key: 'pdf', label: 'PDF', accept: '.pdf,application/pdf' }],
      multiple: true,
      required: true,
      legacyChecks: ['chk-actaini', 'chk-actaent']
    },
    {
      id: 'accesos',
      title: 'Accesos',
      hint: 'Carpeta ACCESOS · Excel + PDF',
      reqs: [
        { key: 'excel', label: 'Excel', accept: '.xlsx,.xls,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel' },
        { key: 'pdf', label: 'PDF', accept: '.pdf,application/pdf' }
      ],
      required: true,
      legacyChecks: ['chk-accesos']
    },
    {
      id: 'certificacion',
      title: 'Certificación / Levantamiento',
      hint: 'Carpeta CERTIFICACIONES · PDF o Excel',
      reqs: [{ key: 'any', label: 'Subir archivo', accept: '.pdf,.xlsx,.xls,.xlsm,.ppt,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }],
      multiple: true,
      required: true,
      legacyChecks: ['chk-cert']
    },
    {
      id: 'generador',
      title: 'Generador',
      hint: 'FICHERO - CARATULA AZUL · Excel (Fotos IA) + PDF',
      reqs: [
        { key: 'excel', label: 'Excel', accept: '.xlsx,.xls,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel' },
        { key: 'pdf', label: 'PDF', accept: '.pdf,application/pdf' }
      ],
      required: true,
      legacyChecks: ['chk-ppt']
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
      legacyChecks: ['chk-caratula']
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
      legacyChecks: ['chk-vobo']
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
      title: 'Cotización y Extras (INEs, carta responsiva…)',
      hint: 'Carpeta COTIZACION · Opcional (no afecta progreso)',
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
    loading: false,
    uploadingSlot: ''
  };

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return typeof escapeText === 'function'
      ? escapeText(String(s == null ? '' : s))
      : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
  }

  function detectFileKind(name, mimeType) {
    var n = String(name || '').toLowerCase();
    var m = String(mimeType || '').toLowerCase();
    if (m === 'application/pdf' || /\.pdf$/.test(n)) return 'pdf';
    if (m.indexOf('spreadsheet') !== -1 || m.indexOf('excel') !== -1 || /\.(xlsx|xls|xlsm|csv)$/.test(n)) return 'excel';
    if (m.indexOf('image/') === 0 || /\.(jpe?g|png|webp|gif)$/.test(n)) return 'image';
    return 'file';
  }

  function inferSlotFromFile(f) {
    // 1. Etiqueta explícita guardada al subir desde la web
    var desc = String(f.description || '');
    var m = desc.match(/slot:([a-z0-9_]+)/i);
    if (m && SLOTS.some(function (s) { return s.id === m[1].toLowerCase(); })) {
      return m[1].toLowerCase();
    }

    // 2. Subcarpeta real en Drive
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
      // Si es PDF dentro de FICHERO - CARATULA AZUL sin palabra clave, suele ser Carátula o Generador
      return detectFileKind(n, f.mimeType) === 'pdf' ? 'caratula' : 'fichero';
    }

    // 3. Archivos sueltos en la raíz de la UDA: inferir por nombre
    if (/acta|inicio|entrega/.test(n)) return 'actas';
    if (/acceso/.test(n)) return 'accesos';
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
      return { files: files, doneCount: files.length, totalReq: 0, pct: 0, complete: false };
    }
    var totalReq = slot.reqs.length;
    var met = 0;
    slot.reqs.forEach(function (req) {
      var found = files.some(function (f) {
        if (req.key === 'any') return true;
        return f.kind === req.key;
      });
      if (found) met++;
    });
    var pct = totalReq ? Math.round((met / totalReq) * 100) : 0;
    return { files: files, doneCount: met, totalReq: totalReq, pct: pct, complete: met >= totalReq };
  }

  function syncLegacyCheckboxes() {
    var reqSlots = SLOTS.filter(function (s) { return s.required; });
    var completedSlots = 0;
    var totalPctSum = 0;

    reqSlots.forEach(function (slot) {
      var info = computeSlotProgress(slot);
      if (info.complete) completedSlots++;
      totalPctSum += info.pct;
      (slot.legacyChecks || []).forEach(function (chkId) {
        var box = el(chkId);
        if (box) box.checked = info.complete;
      });
    });

    var meter = el('drawer-exp-meter');
    var fill = el('drawer-exp-bar-fill');
    var overallPct = reqSlots.length ? Math.round(totalPctSum / reqSlots.length) : 0;
    if (meter) meter.textContent = completedSlots + ' / ' + reqSlots.length;
    if (fill) fill.style.width = overallPct + '%';
  }

  function renderExpedienteUI() {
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

    syncLegacyCheckboxes();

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
        statusBadge = '<span class="exp-slot-badge exp-badge-ok">Completo</span>';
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
        return '<button type="button" class="' + btnCls + '" data-exp-upload="' + slot.id + '" data-exp-kind="' + req.key + '" data-exp-accept="' + esc(req.accept) + '" title="Subir ' + esc(req.label) + ' para ' + esc(slot.title) + '">' + esc(label) + '</button>';
      }).join('');

      var filesHtml = '';
      if (info.files.length) {
        filesHtml = '<div class="exp-file-list">' + info.files.map(function (f) {
          var kindTag = f.kind === 'pdf' ? 'PDF' : (f.kind === 'excel' ? 'XLS' : (f.kind === 'image' ? 'IMG' : 'DOC'));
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

      return '<div class="' + cardCls + '" data-exp-drop-slot="' + slot.id + '">' +
        '<div class="exp-slot-top">' +
          '<div class="exp-slot-title-wrap">' +
            '<strong>' + esc(slot.title) + '</strong>' +
            '<small>' + esc(slot.hint) + '</small>' +
          '</div>' +
          statusBadge +
        '</div>' +
        barHtml +
        '<div class="exp-slot-actions">' + actionBtns + '</div>' +
        filesHtml +
      '</div>';
    }).join('');
  }

  function readFileAsBase64(file) {
    return new Promise(function (resolve, reject) {
      if (file.size > MAX_UPLOAD_BYTES) {
        return reject(new Error('"' + file.name + '" pesa más de 3.4 MB. Guárdalo directo en tu carpeta local ASIGNACIONES y dale Actualizar.'));
      }
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('No se pudo leer el archivo ' + file.name)); };
      reader.onload = function () {
        var res = String(reader.result || '');
        resolve(res.split(',')[1] || '');
      };
      reader.readAsDataURL(file);
    });
  }

  async function uploadSingleFileToSlot(slotId, file, explicitKind) {
    if (!state.udaCode) return;
    var kind = explicitKind && explicitKind !== 'any' ? explicitKind : detectFileKind(file.name, file.type);
    state.uploadingSlot = slotId;
    renderExpedienteUI();
    setStatus('Subiendo "' + file.name + '" a la subcarpeta correspondiente en Drive…', false);

    try {
      var b64 = await readFileAsBase64(file);
      var res = await api('expediente-drive', {
        subAction: 'upload',
        uda: state.udaCode,
        sucursal: state.udaObj ? (state.udaObj.sucursal || '') : '',
        cr: state.udaObj ? (state.udaObj.cr || '') : '',
        slot: slotId,
        kind: kind,
        name: file.name,
        mimeType: file.type || (kind === 'pdf' ? 'application/pdf' : (kind === 'excel' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/octet-stream')),
        base64: b64
      });

      if (res.folderUrl) state.folderUrl = res.folderUrl;
      if (res.folderName) state.folderName = res.folderName;
      if (res.file) {
        var fObj = res.file;
        fObj.slot = slotId;
        fObj.kind = detectFileKind(fObj.name, fObj.mimeType);
        state.files.unshift(fObj);
      }
      setStatus('Guardado en Drive: ' + file.name, false);
    } catch (err) {
      setStatus(err.message || 'No se pudo subir el archivo.', true);
    } finally {
      state.uploadingSlot = '';
      renderExpedienteUI();
    }
  }

  function openExpedientePreview(fileId) {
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

    bodyEl.innerHTML = '';
    var iframe = document.createElement('iframe');
    iframe.src = 'https://drive.google.com/file/d/' + encodeURIComponent(f.id) + '/preview';
    iframe.allow = 'autoplay';
    iframe.style.cssText = 'width:100%;height:70vh;border:none;background:#fff';
    bodyEl.appendChild(iframe);
    modal.classList.add('open');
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
      renderExpedienteUI();
    } catch (err) {
      setStatus(err.message || 'No se pudo eliminar el archivo.', true);
    }
  }

  async function loadExpedienteForCurrentUda(silent) {
    if (!state.udaCode) return;
    state.loading = true;
    if (!silent) renderExpedienteUI();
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
        return {
          id: f.id,
          name: f.name || 'Archivo',
          mimeType: f.mimeType || '',
          description: f.description || '',
          subfolder: f.subfolder || '',
          viewUrl: f.viewUrl || f.url || '',
          downloadUrl: f.downloadUrl || ('https://drive.google.com/uc?export=download&id=' + encodeURIComponent(f.id)),
          slot: inferSlotFromFile(f),
          kind: detectFileKind(f.name, f.mimeType)
        };
      });
      if (!silent) setStatus(state.files.length ? (state.files.length + ' archivo(s) detectados en las subcarpetas de Drive.') : 'Carpeta lista en Drive. Sube o arrastra tus archivos en cada tarjeta.', false);
    } catch (err) {
      if (!silent) setStatus(err.message || 'No se pudo consultar la carpeta en Drive.', true);
    } finally {
      state.loading = false;
      renderExpedienteUI();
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
        state.folderUrl = '';
        state.folderName = '';
        setStatus('');
      }
      renderExpedienteUI();
      loadExpedienteForCurrentUda(true);
    },
    refresh: function () {
      loadExpedienteForCurrentUda(false);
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
      if (blob.size > MAX_UPLOAD_BYTES) return false;
      try {
        var file = new File([blob], filename, { type: blob.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        var b64 = await readFileAsBase64(file);
        var u = (Array.isArray(udas) ? udas.find(function (x) { return x.uda === udaCode; }) : null) || {};
        var res = await api('expediente-drive', {
          subAction: 'upload',
          uda: udaCode,
          sucursal: u.sucursal || '',
          cr: u.cr || '',
          slot: slotId || 'generador',
          kind: detectFileKind(filename, file.type),
          name: filename,
          mimeType: file.type,
          base64: b64
        });
        if (res.ok && res.file && state.udaCode === udaCode) {
          var fObj = res.file;
          fObj.slot = slotId || 'generador';
          fObj.kind = detectFileKind(fObj.name, fObj.mimeType);
          state.files.unshift(fObj);
          if (res.folderUrl) state.folderUrl = res.folderUrl;
          renderExpedienteUI();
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
})();
