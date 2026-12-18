(function () {
  'use strict';

  let pendingFiles = [];

  function $(id) {
    return document.getElementById(id);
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
      ? `${pendingFiles.length} foto(s) lista(s) para Drive`
      : 'Opcional · máx. 10 fotos';
  }

  function renderPreviews() {
    const wrap = $('gasto-fotos-preview');
    if (!wrap) return;
    wrap.innerHTML = '';
    pendingFiles.forEach((item, idx) => {
      const box = document.createElement('div');
      box.style.cssText = 'position:relative;width:58px;height:58px;border-radius:6px;overflow:hidden;border:1px solid #cbd5e1;background:#fff';
      const img = document.createElement('img');
      img.src = item.previewUrl;
      img.alt = item.name;
      img.style.cssText = 'width:100%;height:100%;object-fit:cover';
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = '×';
      rm.title = 'Quitar foto';
      rm.style.cssText = 'position:absolute;top:1px;right:1px;width:18px;height:18px;border:none;border-radius:50%;background:rgba(15,23,42,.75);color:#fff;font-size:12px;line-height:1;cursor:pointer';
      rm.onclick = () => {
        try { URL.revokeObjectURL(item.previewUrl); } catch (_) {}
        pendingFiles.splice(idx, 1);
        renderPreviews();
        updateCount();
      };
      box.appendChild(img);
      box.appendChild(rm);
      wrap.appendChild(box);
    });
    updateCount();
  }

  function clearGastoFotos() {
    pendingFiles.forEach(item => {
      try { URL.revokeObjectURL(item.previewUrl); } catch (_) {}
    });
    pendingFiles = [];
    const input = $('gasto-fotos-input');
    if (input) input.value = '';
    renderPreviews();
    setStatus('');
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
          resolve({ mimeType: 'image/jpeg', base64 });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function uploadPendingGastoFotos() {
    if (!pendingFiles.length) return [];
    const asignacion = ($('gasto-uda')?.value || $('gasto-uda-search')?.value || 'SIN_ASIGNACION').trim();
    const gastoNombre = ($('gasto-concepto')?.value || $('gasto-cat')?.value || 'gasto').trim();

    setStatus(`Comprimiendo ${pendingFiles.length} foto(s)...`, false);
    const compressed = [];
    for (const item of pendingFiles) {
      compressed.push(await compressImage(item.file));
    }

    setStatus(`Subiendo ${compressed.length} foto(s) a Google Drive...`, false);
    const res = await fetch('/api/gastos-drive-upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        asignacion,
        gastoNombre,
        files: compressed
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'No se pudieron subir las fotos a Google Drive.');
    }
    return Array.isArray(data.files) ? data.files : [];
  }

  function initGastosDrive() {
    const input = $('gasto-fotos-input');
    if (input) {
      input.addEventListener('change', (ev) => {
        const picked = Array.from(ev.target.files || []);
        for (const f of picked) {
          if (pendingFiles.length >= 10) break;
          pendingFiles.push({
            file: f,
            name: f.name,
            previewUrl: URL.createObjectURL(f)
          });
        }
        input.value = '';
        renderPreviews();
        setStatus('');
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
            setStatus(`Listo: ${uploaded.length} foto(s) guardadas en Drive.`, false);
            clearGastoFotos();
          } catch (err) {
            setStatus(err.message || 'Error subiendo fotos a Drive.', true);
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
