(function () {
  'use strict';

  const MAX_FILES = 10;
  const MAX_PDF_BYTES = 3 * 1024 * 1024;
  const MAX_BATCH_B64 = 3400000;

  let existingFiles = [];
  let pendingFiles = [];
  let lastSavedEvidencias = null;

  let previewList = [];
  let previewIndex = 0;

  const SVG_PDF = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#dc2626" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M8 13h2a1 1 0 0 1 0 2H8v-2zm0 2v2"/><path d="M13 13h1.5a1.5 1.5 0 0 1 0 3H13v-3z"/></svg>';
  const SVG_IMG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#2563eb" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>';

  function $(id) {
    return document.getElementById(id);
  }

  function esc(str) {
    return String(str || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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

  function formatSize(bytes) {
    if (!bytes || bytes < 1024) return 'Listo';
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function setStatus(msg, isError) {
    const el = $('gasto-fotos-status');
    if (!el) return;
    el.textContent = msg || '';
    el.style.color = isError ? '#b91c1c' : '#64748b';
  }

  function updateCount() {
    const el = $('gasto-fotos-count');
    if (!el) return;
    const total = existingFiles.length + pendingFiles.length;
    el.textContent = total
      ? `${total} archivo(s) (${existingFiles.length} en Drive · ${pendingFiles.length} nuevo(s))`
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

  async function renderPreviewModal() {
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
    bodyEl.style.overflow = 'auto';

    // 1. Local PDF preview using PDF.js canvas
    if (item.isPdf && item.file) {
      bodyEl.innerHTML = '<div style="color:#e2e8f0;padding:28px;text-align:center;font-size:13px">Cargando vista previa del PDF...</div>';
      try {
        const pdfjs = await import('/vendor/pdf.min.mjs');
        pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs';
        const buf = await item.file.arrayBuffer();
        const task = pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, useWasm: false });
        const pdf = await task.promise;
        const page = await pdf.getPage(1);
        const viewport = page.getViewport({ scale: 1.35 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.style.cssText = 'max-width:100%;height:auto;display:block;margin:12px auto;background:#fff;border-radius:4px;box-shadow:0 4px 20px rgba(0,0,0,.45)';
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        bodyEl.innerHTML = '';
        const wrap = document.createElement('div');
        wrap.style.cssText = 'width:100%;padding:8px;box-sizing:border-box;text-align:center';
        wrap.appendChild(canvas);
        if (pdf.numPages > 1) {
          const note = document.createElement('div');
          note.style.cssText = 'color:#cbd5e1;font-size:12px;margin-top:6px';
          note.textContent = `Mostrando página 1 de ${pdf.numPages}`;
          wrap.appendChild(note);
        }
        bodyEl.appendChild(wrap);
        await task.destroy();
      } catch (_err) {
        const blobUrl = URL.createObjectURL(item.file);
        bodyEl.innerHTML = `
          <div style="color:#e2e8f0;padding:32px;text-align:center;max-width:420px">
            <div style="margin-bottom:12px">${SVG_PDF}</div>
            <div style="font-weight:600;font-size:14px;margin-bottom:8px;word-break:break-all">${esc(item.name)}</div>
            <p style="font-size:12px;color:#94a3b8;margin:0 0 16px">No se pudo renderizar en línea, pero el PDF está listo para subirse.</p>
            <a href="${blobUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm">Abrir PDF en pestaña nueva</a>
          </div>`;
      }
      return;
    }

    // 2. Local image preview
    if (item.localUrl) {
      const img = document.createElement('img');
      img.src = item.localUrl;
      img.alt = item.name || 'Vista previa';
      img.style.cssText = 'max-width:100%;max-height:70vh;object-fit:contain';
      bodyEl.appendChild(img);
      return;
    }

    // 3. Google Drive preview
    const driveId = extractDriveId(item);
    if (driveId) {
      const iframe = document.createElement('iframe');
      iframe.src = `https://drive.google.com/file/d/${driveId}/preview`;
      iframe.allow = 'autoplay';
      iframe.style.cssText = 'width:100%;height:70vh;border:none;background:#fff';
      bodyEl.appendChild(iframe);
      return;
    }

    bodyEl.innerHTML = '<div style="color:#e2e8f0;padding:24px;text-align:center;font-size:13px">No se pudo cargar la vista previa. Usa "Abrir en Drive".</div>';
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
      file: x.file,
      name: x.name,
      isPdf: x.isPdf,
      localUrl: x.previewUrl
    }));
    return a.concat(b);
  }

  function makeCard({ isPdf, title, subtitle, thumbUrl, isDrive, onOpen, onRemove }) {
    const card = document.createElement('div');
    card.title = `${title} (clic para vista previa)`;
    card.style.cssText = `position:relative;min-width:168px;max-width:210px;height:66px;border-radius:8px;border:1px solid ${isDrive ? '#93c5fd' : '#cbd5e1'};background:${isDrive ? '#eff6ff' : '#fff'};display:flex;align-items:center;gap:10px;padding:8px 26px 8px 8px;box-sizing:border-box;cursor:pointer;box-shadow:0 1px 2px rgba(15,23,42,.05)`;
    card.onclick = onOpen;

    const thumb = document.createElement('div');
    thumb.style.cssText = `width:44px;height:48px;border-radius:6px;overflow:hidden;flex-shrink:0;display:flex;flex-direction:column;align-items:center;justify-content:center;background:${isPdf ? '#fef2f2' : '#f1f5f9'};border:1px solid ${isPdf ? '#fecaca' : '#e2e8f0'}`;
    if (!isPdf && thumbUrl) {
      const img = document.createElement('img');
      img.src = thumbUrl;
      img.alt = title;
      img.style.cssText = 'width:100%;height:100%;object-fit:cover';
      img.onerror = () => { thumb.innerHTML = SVG_IMG; };
      thumb.appendChild(img);
    } else if (isPdf) {
      thumb.innerHTML = `${SVG_PDF}<span style="font-size:8px;font-weight:800;color:#dc2626;letter-spacing:.4px;margin-top:1px">PDF</span>`;
    } else {
      thumb.innerHTML = SVG_IMG;
    }
    card.appendChild(thumb);

    const info = document.createElement('div');
    info.style.cssText = 'flex:1;min-width:0;display:flex;flex-direction:column;gap:3px';
    info.innerHTML = `
      <div style="font-size:11px;font-weight:600;color:#0f172a;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(title)}</div>
      <div style="font-size:10px;color:${isDrive ? '#2563eb' : '#059669'};font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(subtitle)}</div>
    `;
    card.appendChild(info);

    const rm = document.createElement('button');
    rm.type = 'button';
    rm.textContent = '×';
    rm.title = 'Quitar archivo';
    rm.style.cssText = 'position:absolute;top:5px;right:5px;width:18px;height:18px;border:none;border-radius:50%;background:#e2e8f0;color:#334155;font-size:13px;font-weight:700;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center';
    rm.onclick = (e) => {
      e.stopPropagation();
      onRemove();
    };
    card.appendChild(rm);

    return card;
  }

  function renderPreviews() {
    const wrap = $('gasto-fotos-preview');
    if (!wrap) return;
    wrap.innerHTML = '';

    existingFiles.forEach((item, idx) => {
      const pdf = isPdfMeta(item);
      const driveId = extractDriveId(item);
      wrap.appendChild(makeCard({
        isPdf: pdf,
        title: item.name || 'Archivo en Drive',
        subtitle: 'Guardado en Drive',
        thumbUrl: (!pdf && driveId) ? `https://drive.google.com/thumbnail?id=${driveId}&sz=w200` : '',
        isDrive: true,
        onOpen: () => openPreviewFromList(getCombinedModalPreviewList(), idx),
        onRemove: () => {
          existingFiles.splice(idx, 1);
          renderPreviews();
        }
      }));
    });

    pendingFiles.forEach((item, idx) => {
      const combinedIdx = existingFiles.length + idx;
      wrap.appendChild(makeCard({
        isPdf: item.isPdf,
        title: item.name,
        subtitle: `${formatSize(item.file && item.file.size)} · Listo para subir`,
        thumbUrl: item.isPdf ? '' : item.previewUrl,
        isDrive: false,
        onOpen: () => openPreviewFromList(getCombinedModalPreviewList(), combinedIdx),
        onRemove: () => {
          if (item.previewUrl) {
            try { URL.revokeObjectURL(item.previewUrl); } catch (_) {}
          }
          pendingFiles.splice(idx, 1);
          renderPreviews();
        }
      }));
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
      body: JSON.stringify({ asignacion, gastoNombre, files: batchFiles })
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
      prepared.push(item.isPdf ? await readPdfAsBase64(item.file) : await compressImage(item.file));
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
    resetForNew: function () { resetAll(); },
    loadExisting: function (list) {
      clearPendingOnly();
      existingFiles = Array.isArray(list) ? list.map(x => ({ ...x })) : [];
      lastSavedEvidencias = null;
      renderPreviews();
      setStatus(existingFiles.length ? 'Haz clic en cualquier tarjeta para ver la vista previa.' : '');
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
            previewUrl: pdf ? '' : URL.createObjectURL(f)
          });
        }
        input.value = '';
        renderPreviews();
        setStatus(skippedMsg || 'Haz clic en una tarjeta para ver la vista previa.', Boolean(skippedMsg));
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
