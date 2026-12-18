(function () {
  'use strict';

  const MAX_FILES = 10;
  const MAX_PDF_BYTES = 3 * 1024 * 1024;
  const MAX_BATCH_B64 = 3400000;

  let existingFiles = []; // [{ id, name, viewUrl, mimeType, uploadedAt }]
  let pendingFiles = [];  // [{ file, name, isPdf, previewUrl }]
  let lastSavedEvidencias = null;

  let previewList = [];
  let previewIndex = 0;

  function $(id) {
    return document.getElementById(id);
  }

  function isPdfFile(file) {
    return file && (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || ''));
  }

  function isPdfMeta(item) {
    if (!item) return false;
    return item.mimeType === 'application/pdf' || /\.pdf$/i.test(item.name || '');
  }

  function extractDriveId(item) {
    if (item && item.id && /^[a-zA-Z0-9_-]{10,}$/.test(item.id)) return item.id;
    const url = String((item && item.viewUrl) || '');
    const m = url.match(/\/d\/([a-zA-Z0-9_-]{10,})/) || url.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
    return m ? m[1] : '';
  }

  function setStatus(msg, isError) {
    const el = $('gasto-fotos-status');
    if (!el) return;
    el.textContent = msg || '';
    el.style.color = isError ? '#b91c1c' : '#475569';
  }

  function updateCount() {
    const el = $('gasto-fotos-count');
    if (!el) return;
    const total = existingFiles.length + pendingFiles.length;
    el.textContent = total
      ? `${total} archivo(s) (${existingFiles.length} en Drive, ${pendingFiles.length} nuevo(s))`
      : 'Opcional · máx. 10 archivos';
  }

  function openPreviewFromList(list, startIndex) {
    if (!Array.isArray(list) || !list.length) return;
    previewList = list;
    previewIndex = Math.max(0, Math.min(startIndex || 0, list.length - 1));
    renderPreviewModal();
    const modal = $('gastoPreviewModal');
    if (modal) modal.classList.add('open');
  }

  function renderPreviewModal() {
    const item = previewList[previewIndex];
    if (!item) return;

    const titleEl = $('gasto-preview-title');
    const counterEl = $('gasto-preview-counter');
    const bodyEl = $('gasto-preview-body');
    const prevBtn = $('gasto-preview-prev');
    const nextBtn = $('gasto-preview-next');
    const openLink = $('gasto-preview-open');

    if (titleEl) titleEl.textContent = item.name || 'Comprobante';
    if (counterEl) counterEl.textContent = previewList.length > 1 ? `${previewIndex + 1} / ${previewList.length}` : '';
    if (prevBtn) prevBtn.disabled = previewIndex <= 0;
    if (nextBtn) nextBtn.disabled = previewIndex >= previewList.length - 1;

    if (openLink) {
      if (item.viewUrl) {
        openLink.href = item.viewUrl;
        openLink.classList.remove('hidden');
      } else {
        openLink.classList.add('hidden');
      }
    }

    if (!bodyEl) return;
    bodyEl.innerHTML = '';

    // Local preview (before uploading)
    if (item.localUrl) {
      if (item.isPdf) {
        const iframe = document.createElement('iframe');
        iframe.src = item.localUrl;
        iframe.style.cssText = 'width:100%;height:70vh;border:none;background:#fff';
        bodyEl.appendChild(iframe);
      } else {
        const img = document.createElement('img');
        img.src = item.localUrl;
        img.alt = item.name || 'Vista previa';
        img.style.cssText = 'max-width:100%;max-height:70vh;object-fit:contain';
        bodyEl.appendChild(img);
      }
      return;
    }

    // Google Drive preview (works for both images and PDFs)
    const driveId = extractDriveId(item);
    if (driveId) {
      const iframe = document.createElement('iframe');
      iframe.src = `https://drive.google.com/file/d/${driveId}/preview`;
      iframe.allow = 'autoplay';
      iframe.style.cssText = 'width:100%;height:70vh;border:none;background:#fff';
      bodyEl.appendChild(iframe);
      return;
    }

    const msg = document.createElement('div');
    msg.style.cssText = 'color:#e2e8f0;padding:24px;text-align:center;font-size:14px';
    msg.textContent = 'No se pudo cargar la vista previa integrada. Usa "Abrir en Drive".';
    bodyEl.appendChild(msg);
  }

  window.closeGastoPreviewModal = function () {
    const modal = $('gastoPreviewModal');
    if (modal) modal.classList.remove('open');
    const bodyEl = $('gasto-preview-body');
    if (bodyEl) bodyEl.innerHTML = '';
  };

  window.stepGastoPreview = function (delta) {
    const next = previewIndex + delta;
    if (next < 0 || next >= previewList.length) return;
    previewIndex = next;
    renderPreviewModal();
  };

  window.openGastoEvidenciasPreview = function (gastoId) {
    if (typeof gastos === 'undefined' || !Array.isArray(gastos)) return;
    const g = gastos.find(x => x.id === gastoId);
    if (!g) return;
    const list = (typeof getGastoEvidenciasList === 'function')
      ? getGastoEvidenciasList(g)
      : (Array.isArray(g.evidencias) ? g.evidencias : []);
    if (!list.length) return alert('Este gasto no tiene comprobantes adjuntos.');
    openPreviewFromList(list.map(x => ({
      id: x.id || '',
      name: x.name || 'Comprobante',
      viewUrl: x.viewUrl || '',
      mimeType: x.mimeType || ''
    })), 0);
  };

  function getCombinedModalPreviewList() {
    const a = existingFiles.map(x => ({
      id: x.id || '',
      name: x.name || 'Archivo en Drive',
      viewUrl: x.viewUrl || '',
      mimeType: x.mimeType || ''
    }));
    const b = pendingFiles.map(x => ({
      name: x.name,
      isPdf: x.isPdf,
      localUrl: x.previewUrl
    }));
    return a.concat(b);
  }

  function renderPreviews() {
    const wrap = $('gasto-fotos-preview');
    if (!wrap) return;
    wrap.innerHTML = '';

    // 1. Existing Drive files
    existingFiles.forEach((item, idx) => {
      const box = document.createElement('div');
      box.title = `${item.name || 'Archivo en Drive'} (clic para vista previa)`;
      box.style.cssText = 'position:relative;width:68px;height:68px;border-radius:6px;overflow:hidden;border:1px solid #93c5fd;background:#eff6ff;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:3px;box-sizing:border-box;cursor:pointer';
      box.onclick = () => openPreviewFromList(getCombinedModalPreviewList(), idx);

      const pdf = isPdfMeta(item);
      const driveId = extractDriveId(item);
      if (!pdf && driveId) {
        box.style.padding = '0';
        const img = document.createElement('img');
        img.src = `https://drive.google.com/thumbnail?id=${driveId}&sz=w200`;
        img.alt = item.name || 'Foto';
        img.style.cssText = 'width:100%;height:100%;object-fit:cover';
        img.onerror = () => {
          img.remove();
          box.style.padding = '3px';
          box.insertAdjacentHTML('afterbegin', '<i class="fa-solid fa-image" style="font-size:20px;color:#2563eb"></i>');
        };
        box.appendChild(img);
      } else {
        const icon = document.createElement('div');
        icon.innerHTML = pdf
          ? '<i class="fa-solid fa-file-pdf" style="font-size:20px;color:#dc2626"></i>'
          : '<i class="fa-solid fa-file-image" style="font-size:20px;color:#2563eb"></i>';
        const lbl = document.createElement('div');
        lbl.textContent = item.name || 'Archivo';
        lbl.style.cssText = 'font-size:9px;color:#1e3a8a;max-width:60px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:3px;text-align:center';
        box.appendChild(icon);
        box.appendChild(lbl);
      }

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = '×';
      rm.title = 'Quitar de este gasto';
      rm.style.cssText = 'position:absolute;top:1px;right:1px;width:18px;height:18px;border:none;border-radius:50%;background:rgba(15,23,42,.8);color:#fff;font-size:12px;line-height:1;cursor:pointer';
      rm.onclick = (e) => {
        e.stopPropagation();
        existingFiles.splice(idx, 1);
        renderPreviews();
      };
      box.appendChild(rm);
      wrap.appendChild(box);
    });

    // 2. Newly picked local files
    pendingFiles.forEach((item, idx) => {
      const combinedIdx = existingFiles.length + idx;
      const box = document.createElement('div');
      box.title = `${item.name} (clic para vista previa)`;
      box.style.cssText = 'position:relative;width:68px;height:68px;border-radius:6px;overflow:hidden;border:1px solid #cbd5e1;background:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:3px;box-sizing:border-box;cursor:pointer';
      box.onclick = () => openPreviewFromList(getCombinedModalPreviewList(), combinedIdx);

      if (item.isPdf) {
        const icon = document.createElement('div');
        icon.innerHTML = '<i class="fa-solid fa-file-pdf" style="font-size:20px;color:#dc2626"></i>';
        const lbl = document.createElement('div');
        lbl.textContent = item.name;
        lbl.style.cssText = 'font-size:9px;color:#334155;max-width:60px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:3px;text-align:center';
        box.appendChild(icon);
        box.appendChild(lbl);
      } else {
        box.style.padding = '0';
        const img = document.createElement('img');
        img.src = item.previewUrl;
        img.alt = item.name;
        img.style.cssText = 'width:100%;height:100%;object-fit:cover';
        box.appendChild(img);
      }

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = '×';
      rm.title = 'Quitar archivo';
      rm.style.cssText = 'position:absolute;top:1px;right:1px;width:18px;height:18px;border:none;border-radius:50%;background:rgba(15,23,42,.8);color:#fff;font-size:12px;line-height:1;cursor:pointer';
      rm.onclick = (e) => {
        e.stopPropagation();
        if (item.previewUrl) {
          try { URL.revokeObjectURL(item.previewUrl); } catch (_) {}
        }
        pendingFiles.splice(idx, 1);
        renderPreviews();
      };
      box.appendChild(rm);
      wrap.appendChild(box);
    });

    updateCount();
  }

  function clearPendingOnly() {
    pendingFiles.forEach(item => {
      if (item.previewUrl) {
        try { URL.revokeObjectURL(item.previewUrl); } catch (_) {}
      }
    });
    pendingFiles = [];
    const input = $('gasto-fotos-input');
    if (input) input.value = '';
  }

  function resetAll() {
    clearPendingOnly();
    existingFiles = [];
    lastSavedEvidencias = null;
    renderPreviews();
    setStatus('');
  }

  function readPdfAsBase64(file) {
    return new Promise((resolve, reject) => {
      if (file.size > MAX_PDF_BYTES) {
        return reject(new Error(`El PDF "${file.name}" pesa más de 3 MB.`));
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error(`No se pudo leer el PDF "${file.name}".`));
      reader.onload = () => {
        const res = String(reader.result || '');
        const base64 = res.split(',')[1] || '';
        resolve({ name: file.name, mimeType: 'application/pdf', base64 });
      };
      reader.readAsDataURL(file);
    });
  }

  function compressImage(file, maxSide = 1600, quality = 0.78) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Imagen no válida.'));
        img.onload = () => {
          let { width, height } = img;
          if (width > maxSide || height > maxSide) {
            if (width >= height) {
              height = Math.round((height * maxSide) / width);
              width = maxSide;
            } else {
              width = Math.round((width * maxSide) / height);
              height = maxSide;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          const base64 = dataUrl.split(',')[1] || '';
          resolve({ name: file.name, mimeType: 'image/jpeg', base64 });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function uploadBatch(asignacion, gastoNombre, batchFiles) {
    const res = await fetch('/api/gastos-drive-upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        asignacion,
        gastoNombre,
        files: batchFiles
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'No se pudieron subir los archivos a Google Drive.');
    }
    return Array.isArray(data.files) ? data.files : [];
  }

  async function uploadPendingGastoFotos() {
    if (!pendingFiles.length) return [];
    const asignacion = ($('gasto-uda')?.value || $('gasto-uda-search')?.value || 'SIN_ASIGNACION').trim();
    const gastoNombre = ($('gasto-concepto')?.value || $('gasto-cat')?.value || 'gasto').trim();

    setStatus(`Preparando ${pendingFiles.length} archivo(s)...`, false);
    const prepared = [];
    for (const item of pendingFiles) {
      if (item.isPdf) {
        prepared.push(await readPdfAsBase64(item.file));
      } else {
        prepared.push(await compressImage(item.file));
      }
    }

    const batches = [];
    let current = [];
    let currentSize = 0;
    for (const f of prepared) {
      const sz = (f.base64 || '').length;
      if (current.length && currentSize + sz > MAX_BATCH_B64) {
        batches.push(current);
        current = [];
        currentSize = 0;
      }
      current.push(f);
      currentSize += sz;
    }
    if (current.length) batches.push(current);

    const allUploaded = [];
    for (let i = 0; i < batches.length; i++) {
      setStatus(
        batches.length > 1
          ? `Subiendo lote ${i + 1} de ${batches.length} a Google Drive...`
          : `Subiendo ${prepared.length} archivo(s) a Google Drive...`,
        false
      );
      const uploaded = await uploadBatch(asignacion, gastoNombre, batches[i]);
      allUploaded.push(...uploaded);
    }
    return allUploaded.map((u, idx) => ({
      id: u.id || '',
      name: u.name || (prepared[idx] && prepared[idx].name) || 'archivo',
      viewUrl: u.viewUrl || '',
      mimeType: (prepared[idx] && prepared[idx].mimeType) || '',
      uploadedAt: u.uploadedAt || new Date().toISOString()
    }));
  }

  window.GastosDrive = {
    resetForNew: function () {
      resetAll();
    },
    loadExisting: function (list) {
      clearPendingOnly();
      existingFiles = Array.isArray(list) ? list.map(x => ({ ...x })) : [];
      lastSavedEvidencias = null;
      renderPreviews();
      setStatus(existingFiles.length ? 'Haz clic en cualquier miniatura para verla en grande.' : '');
    },
    getFinalEvidencias: function () {
      if (lastSavedEvidencias !== null) return lastSavedEvidencias;
      return existingFiles.map(x => ({ ...x }));
    }
  };

  function initGastosDrive() {
    const input = $('gasto-fotos-input');
    if (input) {
      input.addEventListener('change', (ev) => {
        const picked = Array.from(ev.target.files || []);
        let skippedMsg = '';
        for (const f of picked) {
          if (existingFiles.length + pendingFiles.length >= MAX_FILES) break;
          const pdf = isPdfFile(f);
          if (pdf && f.size > MAX_PDF_BYTES) {
            skippedMsg = `"${f.name}" supera el máximo de 3 MB por PDF.`;
            continue;
          }
          pendingFiles.push({
            file: f,
            name: f.name,
            isPdf: pdf,
            previewUrl: URL.createObjectURL(f)
          });
        }
        input.value = '';
        renderPreviews();
        setStatus(skippedMsg || 'Haz clic en una miniatura para vista previa.', Boolean(skippedMsg));
      });
    }

    if (typeof window.closeGastoModal === 'function' && !window.closeGastoModal.__gDriveWrapped) {
      const origClose = window.closeGastoModal;
      window.closeGastoModal = function () {
        resetAll();
        return origClose.apply(this, arguments);
      };
      window.closeGastoModal.__gDriveWrapped = true;
    }

    if (typeof window.saveNewGasto === 'function' && !window.saveNewGasto.__gDriveWrapped) {
      const origSave = window.saveNewGasto;
      window.saveNewGasto = async function () {
        const saveBtn = $('gasto-save-btn') || document.querySelector('#gastoModal .modal-foot .btn-primary');
        let uploaded = [];
        if (pendingFiles.length) {
          if (saveBtn) saveBtn.disabled = true;
          try {
            uploaded = await uploadPendingGastoFotos();
            setStatus(`Listo: ${uploaded.length} archivo(s) guardados en Drive.`, false);
          } catch (err) {
            setStatus(err.message || 'Error subiendo archivos a Drive.', true);
            if (saveBtn) saveBtn.disabled = false;
            return;
          } finally {
            if (saveBtn) saveBtn.disabled = false;
          }
        }
        lastSavedEvidencias = existingFiles.concat(uploaded);
        return origSave.apply(this, arguments);
      };
      window.saveNewGasto.__gDriveWrapped = true;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(initGastosDrive, 150));
  } else {
    setTimeout(initGastosDrive, 150);
  }
})();
