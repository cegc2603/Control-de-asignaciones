(function () {
  'use strict';

  const MAX_FILES = 10;
  const MAX_PDF_BYTES = 3 * 1024 * 1024; // 3 MB por PDF (límite seguro de Vercel)
  const MAX_BATCH_B64 = 3400000; // ~2.5 MB en binario por petición

  let pendingFiles = [];

  function $(id) {
    return document.getElementById(id);
  }

  function isPdfFile(file) {
    return file && (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || ''));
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
    el.textContent = pendingFiles.length
      ? `${pendingFiles.length} archivo(s) listo(s) para Drive`
      : 'Opcional · máx. 10 archivos';
  }

  function renderPreviews() {
    const wrap = $('gasto-fotos-preview');
    if (!wrap) return;
    wrap.innerHTML = '';
    pendingFiles.forEach((item, idx) => {
      const box = document.createElement('div');
      box.style.cssText = 'position:relative;width:64px;height:64px;border-radius:6px;overflow:hidden;border:1px solid #cbd5e1;background:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:3px;box-sizing:border-box';

      if (item.isPdf) {
        const icon = document.createElement('div');
        icon.innerHTML = '<i class="fa-solid fa-file-pdf" style="font-size:20px;color:#dc2626"></i>';
        const lbl = document.createElement('div');
        lbl.textContent = item.name;
        lbl.title = item.name;
        lbl.style.cssText = 'font-size:9px;color:#334155;max-width:56px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:3px;text-align:center';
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
      rm.style.cssText = 'position:absolute;top:1px;right:1px;width:18px;height:18px;border:none;border-radius:50%;background:rgba(15,23,42,.75);color:#fff;font-size:12px;line-height:1;cursor:pointer';
      rm.onclick = () => {
        if (item.previewUrl) {
          try { URL.revokeObjectURL(item.previewUrl); } catch (_) {}
        }
        pendingFiles.splice(idx, 1);
        renderPreviews();
        updateCount();
      };
      box.appendChild(rm);
      wrap.appendChild(box);
    });
    updateCount();
  }

  function clearGastoFotos() {
    pendingFiles.forEach(item => {
      if (item.previewUrl) {
        try { URL.revokeObjectURL(item.previewUrl); } catch (_) {}
      }
    });
    pendingFiles = [];
    const input = $('gasto-fotos-input');
    if (input) input.value = '';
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

    // Agrupar en lotes para no rebasar el límite de tamaño de Vercel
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
    return allUploaded;
  }

  function initGastosDrive() {
    const input = $('gasto-fotos-input');
    if (input) {
      input.addEventListener('change', (ev) => {
        const picked = Array.from(ev.target.files || []);
        let skippedMsg = '';
        for (const f of picked) {
          if (pendingFiles.length >= MAX_FILES) break;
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
        setStatus(skippedMsg, Boolean(skippedMsg));
      });
    }

    if (typeof window.openNewGastoModal === 'function' && !window.openNewGastoModal.__gDriveWrapped) {
      const origOpen = window.openNewGastoModal;
      window.openNewGastoModal = function () {
        clearGastoFotos();
        return origOpen.apply(this, arguments);
      };
      window.openNewGastoModal.__gDriveWrapped = true;
    }

    if (typeof window.closeGastoModal === 'function' && !window.closeGastoModal.__gDriveWrapped) {
      const origClose = window.closeGastoModal;
      window.closeGastoModal = function () {
        clearGastoFotos();
        return origClose.apply(this, arguments);
      };
      window.closeGastoModal.__gDriveWrapped = true;
    }

    if (typeof window.saveNewGasto === 'function' && !window.saveNewGasto.__gDriveWrapped) {
      const origSave = window.saveNewGasto;
      window.saveNewGasto = async function () {
        const saveBtn = document.querySelector('#gastoModal .modal-foot .btn-primary');
        if (pendingFiles.length) {
          if (saveBtn) saveBtn.disabled = true;
          try {
            const uploaded = await uploadPendingGastoFotos();
            const folioInput = $('gasto-folio');
            if (uploaded.length && folioInput && !folioInput.value.trim()) {
              folioInput.value = uploaded[0].viewUrl || uploaded[0].name || '';
            }
            setStatus(`Listo: ${uploaded.length} archivo(s) guardados en Drive.`, false);
            clearGastoFotos();
          } catch (err) {
            setStatus(err.message || 'Error subiendo archivos a Drive.', true);
            if (saveBtn) saveBtn.disabled = false;
            return;
          } finally {
            if (saveBtn) saveBtn.disabled = false;
          }
        }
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
