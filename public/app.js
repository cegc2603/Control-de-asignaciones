
// ============================================================================
// 0. ACCESO (usuario y contraseña)
// ============================================================================
function togglePass() {
    const i = document.getElementById('loginPass');
    const show = i.type === 'password';
    i.type = show ? 'text' : 'password';
    document.getElementById('eyeBtn').textContent = show ? 'Ocultar' : 'Mostrar';
}





// ============================================================================
// 1. BASE DE DATOS COMPLETA (LAS 40 ASIGNACIONES REALES DE TU EXCEL BBVA)
// ============================================================================
const INITIAL_DATA = [];
const INITIAL_GASTOS = [];
let gastos = [];
let gastosSubView = "detalle";

// ============================================================================
// 2. ESTADO GLOBAL Y CONFIGURACIÓN DEL GANTT
// ============================================================================
let udas = [];
let expandedRows = {};
let selectedUdaIndex = null;
let dayWidth = 28; // Píxeles por día en el Gantt
let currentFilter = 'ALL';
let selectedFilters = new Set(['ALL']);
let ganttMonthlyOpen = false;

function grossSale(net) {
    const n = parseFloat(net) || 0;
    if (typeof DocTools !== 'undefined' && DocTools && typeof DocTools.vatAmounts === 'function') {
        const v = DocTools.vatAmounts(n);
        if (v) return v.total;
    }
    return Math.round(n * 116) / 100;
}

function compactMoney(val) {
    const num = Number(val) || 0;
    const abs = Math.abs(num);
    const sign = num < 0 ? '-' : '';
    if (abs >= 1000000) return sign + '$' + (abs / 1000000).toFixed(2) + 'M';
    if (abs >= 1000) return sign + '$' + (abs / 1000).toFixed(1) + 'k';
    return sign + '$' + Math.round(abs).toLocaleString('es-MX');
}
let GANTT_START = new Date('2026-05-20T00:00:00'); // se recalculan según los datos y el zoom
let GANTT_END   = new Date('2027-05-31T00:00:00');
let ganttWindowAnchor = null;
let zoomMode = 'fit'; // fit | win | normal | wide
const TODAY       = new Date(new Date().setHours(0,0,0,0)); // Fecha actual de referencia
let firebaseBaseUrl = ''; // sincronización con Firebase no disponible en página publicada

function inferTipo(item) {
    const d = item.desc || '';
    return d.includes('PERSIANA') ? 'PIC' : (d.includes('ATM') || d.includes('cajero') ? 'RAS' : (d.includes('PISO') ? 'Interceramic' : 'General'));
}

function normalizeUda(u) { return Core.normalizeUdaRecord(u); }

// Estatus según el flujo real: trámite → obra → cobranza
const ESTATUS_CANCEL = ['Cancelada', 'Desestimada'];
const ESTATUS_DONE = ['Por cobrar', 'Pagada'];
const ESTATUS_INFO = {
    'Por certificar': 'Falta enviar certificación.',
    'Esperando VoBo': 'Esperando VoBo escrito del supervisor.',
    'Por programar': 'Falta programar inicio y accesos.',
    'En obra': 'Trabajos en ejecución.',
    'En cierre': 'Obra terminada · pendiente enviar cierre (10 días).',
    'Por cobrar': 'Cierre entregado.',
    'Pagada': 'Cierre entregado.',
    'En pausa': 'En espera por BBVA o cliente.',
    'Cancelada': 'Cancelada por el banco.',
    'Desestimada': 'Desestimada por gestión interna.'
};

function displayStatus(st) {
    if (st === 'Por cobrar' || st === 'Pagada' || st === 'Completado' || st === 'Completada') return 'Completada';
    return st || '';
}
window.displayStatus = displayStatus;

function migrarEstatus(o) {
    switch (o.estatus) {
        case 'Certificación': return 'Por certificar';
        case 'En Espera': return o.fCert ? 'Esperando VoBo' : 'Por certificar';
        case 'Trabajos Iniciados': return 'En obra';
        case 'Pausado': return 'En pausa';
        case 'Completado': return o.fPago ? 'Pagada' : 'Por cobrar';
        case 'Cancelado': return 'Cancelada';
        case 'Desestimado': return 'Desestimada';
        default: return o.estatus;
    }
}

function showEstatusHint() {
    document.getElementById('hint-estatus').textContent = ESTATUS_INFO[document.getElementById('edit-estatus').value] || '';
}

function fillEncargados() {
    const base = ['Gustavo Doñan', 'Carlos Martínez', 'Manuel Velarde', 'Fernando Olvera'];
    const extra = udas.map(x => (x.encargado || '').trim()).filter(Boolean);
    const all = [...new Set([...base, ...extra])];
    const encList = document.getElementById('list-encargados');
    if (encList) encList.innerHTML = all.map(n => `<option value="${escapeText(n)}"></option>`).join('');

    const provList = document.getElementById('list-proveedores');
    if (provList) {
        const provs = [...new Set(udas.map(x => (x.prov || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
        provList.innerHTML = provs.map(p => `<option value="${escapeText(p)}"></option>`).join('');
    }
}



function recalcAllUdaCosts() {
    const totals = new Map();
    gastos.forEach(g => totals.set(g.uda, (totals.get(g.uda) || 0) + (parseFloat(g.monto) || 0)));
    udas.forEach(u => {
        if (totals.has(u.uda) || u.costoOrigen === 'gastos') {
            u.costo = Math.round((totals.get(u.uda) || 0) * 100) / 100;
            u.costoOrigen = 'gastos';
        }
    });
    refreshCostEditor();
}

function refreshCostEditor() {
    if (selectedUdaIndex === null || !udas[selectedUdaIndex]) return;
    const u = udas[selectedUdaIndex], calculated = u.costoOrigen === 'gastos';
    const input = document.getElementById('edit-costo');
    input.readOnly = calculated;
    if (calculated) input.value = u.costo;
    document.getElementById('cost-origin-note').textContent = calculated ? 'Calculado automáticamente a partir de los gastos registrados.' : 'Costo manual; si capturas gastos, se calculará a partir de ellos.';
}

function updateNavCounters() {
    const act = udas.filter(u => !['Cancelado', 'Cancelada', 'Desestimado', 'Desestimada', 'Completado', 'Completada', 'Pagada', 'Por cobrar'].includes(u.estatus)).length;
    const comp = udas.filter(u => ['Completado', 'Completada', 'Pagada', 'Por cobrar'].includes(u.estatus)).length;
    const canc = udas.filter(u => ['Cancelado', 'Cancelada', 'Desestimado', 'Desestimada'].includes(u.estatus)).length;
    const gsz = gastos.length;

    document.getElementById('cnt-gantt').textContent = act;
    if (typeof updateCalendarCounter === 'function') updateCalendarCounter();
    document.getElementById('cnt-comp').textContent = comp;
    document.getElementById('cnt-canc').textContent = canc;
    document.getElementById('cnt-gastos').textContent = gsz;
}



function switchMainView(view) {
    ['gantt', 'calendario', 'completadas', 'canceladas', 'gastos', 'proyecciones', 'manto', 'guia'].forEach(v => {
        const pane = document.getElementById('view-' + v);
        const nav = document.getElementById('nav-' + v);
        if (pane) pane.classList.toggle('hidden', v !== view);
        if (nav) nav.classList.toggle('active', v === view);
    });
    if (view === 'gantt') renderAll();
    else if (view === 'calendario' && typeof renderCalendarioView === 'function') renderCalendarioView();
    else if (view === 'completadas') renderCompletadasView();
    else if (view === 'canceladas') renderCanceladasView();
    else if (view === 'gastos') renderGastosView();
    else if (view === 'proyecciones') renderProyeccionesView();
    else if (view === 'manto') { if (typeof initMantoView === 'function') initMantoView(); if (typeof loadMantoLevantamientos === 'function') loadMantoLevantamientos(); }
}

let compSubFilter = 'ALL'; // 'ALL' | 'COBRO' | 'PAGADA'
let compViewMode = 'resumen'; // 'resumen' | 'gantt'
let cancViewMode = 'resumen'; // 'resumen' | 'gantt'

function setCompletadasFilter(f) {
    compSubFilter = f;
    renderCompletadasView();
}

function setCompletadasMode(mode) {
    compViewMode = mode === 'gantt' ? 'gantt' : 'resumen';
    document.getElementById('btn-comp-mode-resumen')?.classList.toggle('on', compViewMode === 'resumen');
    document.getElementById('btn-comp-mode-gantt')?.classList.toggle('on', compViewMode === 'gantt');
    document.getElementById('comp-resumen-wrap')?.classList.toggle('hidden', compViewMode !== 'resumen');
    document.getElementById('comp-gantt-wrap')?.classList.toggle('hidden', compViewMode !== 'gantt');
    renderCompletadasView();
}

function setCanceladasMode(mode) {
    cancViewMode = mode === 'gantt' ? 'gantt' : 'resumen';
    document.getElementById('btn-canc-mode-resumen')?.classList.toggle('on', cancViewMode === 'resumen');
    document.getElementById('btn-canc-mode-gantt')?.classList.toggle('on', cancViewMode === 'gantt');
    document.getElementById('canc-resumen-wrap')?.classList.toggle('hidden', cancViewMode !== 'resumen');
    document.getElementById('canc-gantt-wrap')?.classList.toggle('hidden', cancViewMode !== 'gantt');
    renderCanceladasView();
}

function renderMiniGanttInto(containerId, list, isCancelledList) {
    const host = document.getElementById(containerId);
    if (!host) return;
    if (!list.length) {
        host.innerHTML = '<div class="empty">No hay asignaciones para mostrar en el cronograma.</div>';
        return;
    }
    let minD = null, maxD = null;
    const items = list.map(u => {
        const info = computePhases(u);
        if (!minD || info.overallStart < minD) minD = info.overallStart;
        if (!maxD || info.overallEnd > maxD) maxD = info.overallEnd;
        return { u, info };
    });
    const s0 = addDays(minD || TODAY, -3);
    const e0 = addDays(maxD || TODAY, 10);
    const totalDays = Math.max(14, Math.ceil((e0 - s0) / 86400000));

    // Month header ticks
    let monthsHtml = '';
    let cur = new Date(s0);
    for (let i = 0; i < totalDays; i++) {
        if (cur.getDate() === 1 || i === 0) {
            const pct = (i / totalDays) * 100;
            const lbl = capitalize(cur.toLocaleDateString('es-MX', { month: 'short', year: '2-digit' }).replace(/\./g, ''));
            monthsHtml += `<span class="mg-mo" style="left:${pct.toFixed(2)}%">${lbl}</span>`;
        }
        cur.setDate(cur.getDate() + 1);
    }

    const rowsHtml = items.map(({ u, info }) => {
        const startPct = Math.max(0, Math.min(98, ((info.overallStart - s0) / 86400000 / totalDays) * 100));
        const durDays = Math.max(3, Math.ceil((info.overallEnd - info.overallStart) / 86400000));
        const widthPct = Math.max(2.5, Math.min(100 - startPct, (durDays / totalDays) * 100));
        const barCls = isCancelledList ? 'm-cancel' : (u.estatus === 'Pagada' || u.fPago ? 'm-done' : 'm-work');
        const dateTxt = `${formatShort(u.fAsig)} – ${fmtD(info.overallEnd)}`;
        const expProg = (typeof window.getExpedienteProgressForUda === 'function')
            ? window.getExpedienteProgressForUda(u)
            : { states: [u.vobo, u.accesos, u.cert, u.caratula, u.actaIni, u.actaEnt, u.ppt].map(f => f ? 'on' : ''), count: [u.vobo, u.accesos, u.cert, u.caratula, u.actaIni, u.actaEnt, u.ppt].filter(Boolean).length, total: 7 };
        return `
            <div class="mg-row" data-row-uda="${escapeText(u.uda)}" role="button" tabindex="0">
                <div class="mg-left">
                    <div class="mg-info">
                        <div class="mg-suc">${escapeText(u.sucursal)} <small>${escapeText(DocTools.stateName(u.region))}</small></div>
                        <div class="mg-meta">${u.cr ? ('CR ' + escapeText(u.cr) + ' · ') : ''}<span class="${statusClass(u.estatus)}">${escapeText(displayStatus(u.estatus))}</span></div>
                    </div>
                    <div class="docs mg-docs" title="Documentos cumplidos: ${expProg.count}/${expProg.total}">
                        <div class="ticks">${expProg.states.map(s => `<i class="${s}"></i>`).join('')}</div>
                    </div>
                </div>
                <div class="mg-track">
                    <div class="bar-m ${barCls}" style="left:${startPct.toFixed(2)}%;width:${widthPct.toFixed(2)}%" title="${escapeText(u.sucursal)} · ${dateTxt}">
                        <span class="bt">${escapeText(u.desc)}</span>
                        <span class="bd">${dateTxt}</span>
                    </div>
                </div>
            </div>
        `;
    }).join('');

    host.innerHTML = `
        <div class="mg-head">
            <div class="mg-head-left"><span>Asignación</span><span class="mg-head-docs">Docs</span></div>
            <div class="mg-head-track">${monthsHtml}</div>
        </div>
        <div class="mg-body">${rowsHtml}</div>
    `;
}

function renderCompletadasView() {
    const comp = udas.filter(u => ['Completado', 'Completada', 'Pagada', 'Por cobrar'].includes(u.estatus));
    const tabsEl = document.getElementById('comp-filter-tabs');
    if (tabsEl) tabsEl.innerHTML = '';

    document.getElementById('comp-kpi-count').textContent = comp.length;
    let vTotIva = 0, gTot = 0;

    document.getElementById('tbody-completadas').innerHTML = comp.map(u => {
        const uG = gastos.filter(g => g.uda === u.uda).reduce((a,b) => a + (parseFloat(b.monto) || 0), 0);
        const ventaNet = parseFloat(u.venta) || 0;
        const ventaIva = grossSale(ventaNet);
        const utilIva = Math.round((ventaIva - uG) * 100) / 100;
        vTotIva += ventaIva;
        gTot += uG;
        const expProg2 = (typeof window.getExpedienteProgressForUda === 'function')
            ? window.getExpedienteProgressForUda(u)
            : { states: [u.vobo, u.accesos, u.cert, u.caratula, u.actaIni, u.actaEnt, u.ppt].map(f => f ? 'on' : ''), count: [u.vobo, u.accesos, u.cert, u.caratula, u.actaIni, u.actaEnt, u.ppt].filter(Boolean).length, total: 7 };
        const docsCount = expProg2.count;
        const docsTotal = expProg2.total;
        const docStates2 = Array.isArray(expProg2.states) ? expProg2.states : [];

        return `
            <tr data-row-uda="${escapeText(u.uda)}" style="cursor:pointer">
                <td><b>${escapeText(u.sucursal)}</b>${u.cr ? ` <small class="tbl-cr-tag">CR ${escapeText(u.cr)}</small>` : ''}</td>
                <td>${escapeText(DocTools.stateName(u.region))}</td>
                <td>${escapeText(u.desc)}</td>
                <td>${escapeText(u.prov || '---')}</td>
                <td>${u.fIni ? formatShort(u.fIni) : '---'}</td>
                <td>${u.fFin ? formatShort(u.fFin) : '---'}</td>
                <td><div class="tbl-docs-wrap" title="Documentos cumplidos: ${docsCount}/${docsTotal}"><div class="ticks">${docStates2.map(s => `<i class="${s}"></i>`).join('')}</div><small class="tbl-docs-cnt">${docsCount}/${docsTotal}</small></div></td>
                <td>$${ventaNet.toLocaleString('es-MX', {minimumFractionDigits:2, maximumFractionDigits:2})}</td>
                <td><b>$${ventaIva.toLocaleString('es-MX', {minimumFractionDigits:2, maximumFractionDigits:2})}</b></td>
                <td style="color:var(--red)">$${uG.toLocaleString('es-MX', {minimumFractionDigits:2, maximumFractionDigits:2})}</td>
                <td style="color:${utilIva>=0?'var(--green)':'var(--red)'};font-weight:700">$${utilIva.toLocaleString('es-MX', {minimumFractionDigits:2, maximumFractionDigits:2})}</td>
            </tr>
        `;
    }).join('');

    const utilTotIva = Math.round((vTotIva - gTot) * 100) / 100;
    document.getElementById('comp-kpi-venta').textContent = '$' + vTotIva.toLocaleString('es-MX', {maximumFractionDigits:0});
    document.getElementById('comp-kpi-gasto').textContent = '$' + gTot.toLocaleString('es-MX', {maximumFractionDigits:0});
    const utilEl = document.getElementById('comp-kpi-util');
    utilEl.textContent = '$' + utilTotIva.toLocaleString('es-MX', {maximumFractionDigits:0});
    utilEl.style.color = utilTotIva >= 0 ? 'var(--green)' : 'var(--red)';

    if (compViewMode === 'gantt') renderMiniGanttInto('comp-gantt-wrap', comp, false);
}

function openDrawerByUda(code) {
    const idx = udas.findIndex(x => x.uda === code);
    if (idx !== -1) openDrawer(idx);
}

function renderCanceladasView() {
    const canc = udas.filter(u => ['Cancelado', 'Cancelada', 'Desestimado', 'Desestimada'].includes(u.estatus));
    document.getElementById('canc-kpi-count').textContent = canc.length;
    let gCanc = 0;

    document.getElementById('tbody-canceladas').innerHTML = canc.map(u => {
        const uG = gastos.filter(g => g.uda === u.uda).reduce((a,b) => a + b.monto, 0);
        gCanc += uG;
        return `
            <tr data-row-uda="${escapeText(u.uda)}" style="cursor:pointer">
                <td><b>${escapeText(u.sucursal)}</b></td>
                <td>${escapeText(u.cr)}</td>
                <td>${escapeText(DocTools.stateName(u.region))}</td>
                <td>${escapeText(u.desc)}</td>
                <td>${u.fAsig ? formatShort(u.fAsig) : '---'}</td>
                <td><span class="pill pill-red">${escapeText(u.estatus)}</span></td>
                <td style="color:var(--red)">$${uG.toLocaleString('es-MX', {maximumFractionDigits:2})}</td>
                <td>${escapeText(u.comentarios || 'Cancelada por gestión interna de BBVA')}</td>
                <td><button type="button" class="btn btn-line" style="padding:3px 8px;font-size:11px" data-reactivar-uda="${escapeText(u.uda)}">Reactivar</button></td>
            </tr>
        `;
    }).join('');

    document.getElementById('canc-kpi-gasto').textContent = '$' + gCanc.toLocaleString('es-MX', {maximumFractionDigits:0});
    if (cancViewMode === 'gantt') renderMiniGanttInto('canc-gantt-wrap', canc, true);
}

function reactivarUda(code) {
    const u = udas.find(x => x.uda === code);
    if (!u) return;
    if (confirm(`¿Reactivar la UDA ${u.uda} (${escapeText(u.sucursal)}) al cronograma activo?`)) {
        u.estatus = 'Por certificar';
        saveData();
        renderAll();
        renderCanceladasView();
        renderCompletadasView();
    }
}

function switchGastosSubView(sub) {
    gastosSubView = sub;
    document.getElementById('btn-gview-det').classList.toggle('on', sub === 'detalle');
    document.getElementById('btn-gview-res').classList.toggle('on', sub === 'resumen');
    document.getElementById('gastos-subview-detalle').classList.toggle('hidden', sub !== 'detalle');
    document.getElementById('gastos-subview-resumen').classList.toggle('hidden', sub !== 'resumen');
    renderGastosView();
}

function renderGastosView() {
    const catF = document.getElementById('filterGastoCat').value;
    const filtered = gastos.filter(g => catF === 'ALL' || g.cat === catF);
    const tot = filtered.reduce((a, b) => a + (parseFloat(b.monto) || 0), 0);

    document.getElementById('gastos-kpi-total').textContent = '$' + tot.toLocaleString('es-MX', {maximumFractionDigits:2});
    document.getElementById('gastos-kpi-count').textContent = filtered.length;

    // Subvista Detalle
    const udaMap = new Map(udas.map(u => [u.uda, u]));
    document.getElementById('tbody-gastos-detalle').innerHTML = filtered.map(g => {
        const uRef = udaMap.get(g.uda);
        const sucName = uRef ? uRef.sucursal : g.sucursal;
        const crVal = uRef ? uRef.cr : g.cr;
        return `
        <tr>
            <td>${g.fecha ? formatShort(g.fecha) : '---'}</td>
            <td style="font-weight:600;color:var(--blue);cursor:pointer" onclick="openDrawerByUda('${g.uda}')">${g.uda}</td>
            <td><b>${escapeText(sucName)}</b></td>
            <td>${escapeText(crVal)}</td>
            <td><span class="pill pill-blue">${escapeText(g.cat)}</span></td>
            <td>${escapeText(g.concepto)}</td>
            <td style="font-weight:700;color:var(--red)">$${parseFloat(g.monto).toLocaleString('es-MX', {maximumFractionDigits:2})}</td>
            <td>${g.folio || '---'}</td>
            <td>${g.comercio || '---'}</td>
            <td>${renderGastoComprobanteCell(g)}</td>
            <td style="white-space:nowrap">
                <button type="button" class="btn btn-line" style="padding:3px 8px;font-size:11px;font-weight:600;border-radius:6px;margin-right:4px;color:#334155" title="Editar gasto" aria-label="Editar gasto" onclick="openEditGastoModal(${g.id})">Editar</button>
                <button type="button" class="btn btn-text-danger" style="padding:2px 6px" title="Eliminar gasto" aria-label="Eliminar gasto" onclick="deleteGasto(${g.id})"><i class="fa-solid fa-trash-can"></i></button>
            </td>
        </tr>
    `; }).join('');

    // Subvista Resumen por UDA
    const byUda = {};
    udas.forEach(u => {
        byUda[u.uda] = { uda: u.uda, sucursal: u.sucursal, cr: u.cr, estatus: u.estatus, prov: u.prov, montoAprobado: !!u.montoAprobado, venta: u.venta || 0, cats: {}, movs: 0, total: 0 };
    });
    gastos.forEach(g => {
        if (!byUda[g.uda]) {
            byUda[g.uda] = { uda: g.uda, sucursal: g.sucursal, cr: g.cr, estatus: 'Activa', prov: '', venta: 0, cats: {}, movs: 0, total: 0 };
        }
        const item = byUda[g.uda];
        item.movs++;
        item.total += (parseFloat(g.monto) || 0);
        item.cats[g.cat] = (item.cats[g.cat] || 0) + (parseFloat(g.monto) || 0);
    });

    const rowsRes = Object.values(byUda).filter(i => i.total > 0 || i.venta > 0);
    document.getElementById('tbody-gastos-resumen').innerHTML = rowsRes.map(i => {
        const prov = i.cats['Proveedor'] || 0;
        const herr = i.cats['Herramienta y equipo'] || 0;
        const mat = i.cats['Materiales'] || 0;
        const viat = (i.cats['Viáticos'] || 0) + (i.cats['Vuelos'] || 0) + (i.cats['Transporte'] || 0);
        const ggen = (i.cats['Gastos generales'] || 0) + (i.cats['Otros'] || 0);
        const util = Math.round((DocTools.vatAmounts(i.venta).total - i.total) * 100) / 100;

        return `
            <tr onclick="openDrawerByUda('${i.uda}')">
                <td><b>${i.uda}</b></td>
                <td><b>${escapeText(i.sucursal)}</b></td>
                <td>${i.cr}</td>
                <td><span class="pill pill-gray">${escapeText(displayStatus(i.estatus))}</span></td>
                <td>$${prov.toLocaleString('es-MX', {maximumFractionDigits:2})}</td>
                <td>$${herr.toLocaleString('es-MX', {maximumFractionDigits:2})}</td>
                <td>$${mat.toLocaleString('es-MX', {maximumFractionDigits:2})}</td>
                <td>$${viat.toLocaleString('es-MX', {maximumFractionDigits:2})}</td>
                <td>$${ggen.toLocaleString('es-MX', {maximumFractionDigits:2})}</td>
                <td style="font-weight:700;color:var(--red)">$${i.total.toLocaleString('es-MX', {maximumFractionDigits:2})}</td>
                <td class="sale-amount ${i.montoAprobado?'sale-approved':'sale-pending'}"><b>$${DocTools.vatAmounts(i.venta).total.toLocaleString('es-MX', {minimumFractionDigits:2,maximumFractionDigits:2})}</b><span class="sale-status">${i.montoAprobado?'Monto aprobado':'Pendiente de aprobación'}</span></td>
                <td style="color:${util>=0?'var(--green)':'var(--red)'};font-weight:700">$${util.toLocaleString('es-MX', {maximumFractionDigits:2})}</td>
                <td>${i.movs}</td>
            </tr>
        `;
    }).join('');
}

async function deleteGasto(id) {
    if (await confirmExpenseDeletion()) {
        gastos = gastos.filter(x => x.id !== id);
        recalcAllUdaCosts();
        saveData();
        renderGastosView();
        renderCompletadasView();
        if (typeof renderProyeccionesView === 'function') renderProyeccionesView();
        if (selectedUdaIndex !== null) renderDrawerGastos(udas[selectedUdaIndex].uda, udas[selectedUdaIndex].venta || 0);
    }
}

function selectGastoUda(code) {
    const u = udas.find(x => x.uda === code);
    document.getElementById('gasto-uda').value = code || '';
    if (u) {
        document.getElementById('gasto-uda-search').value = `${escapeText(u.sucursal)} — ${escapeText(u.desc)} (${u.uda})`;
        document.getElementById('gasto-suc').value = `${escapeText(u.sucursal)} · ${escapeText(u.desc)} (CR ${escapeText(u.cr)})`;
    } else {
        document.getElementById('gasto-uda-search').value = '';
        document.getElementById('gasto-suc').value = '';
    }
    document.getElementById('gasto-uda-list').classList.add('hidden');
}

function renderGastoUdaOptions(query) {
    const q = (query || '').toLowerCase().trim();
    const currentCode = document.getElementById('gasto-uda').value;
    const matches = udas.filter(u => {
        if (!q) return true;
        return u.sucursal.toLowerCase().includes(q) ||
               (u.desc || '').toLowerCase().includes(q) ||
               u.uda.toLowerCase().includes(q) ||
               String(u.cr).toLowerCase().includes(q) ||
               (u.region || '').toLowerCase().includes(q);
    });

    const listEl = document.getElementById('gasto-uda-list');
    if (matches.length === 0) {
        listEl.innerHTML = `<div class="uda-opt" style="color:var(--ink-3);cursor:default">No se encontraron asignaciones con "${escapeText(query)}"</div>`;
        return;
    }

    listEl.innerHTML = matches.map(u => `
        <div class="uda-opt ${u.uda === currentCode ? 'sel' : ''}" onmousedown="selectGastoUda('${u.uda}')">
            <div class="uda-opt-top">
                <span>${escapeText(u.sucursal)} <span style="font-weight:500;color:var(--ink-3)">(${escapeText(DocTools.stateName(u.region))})</span></span>
                <small>${u.uda}</small>
            </div>
            <div class="uda-opt-desc">🔨 ${escapeText(u.desc || 'Obra menor')}</div>
            <div class="uda-opt-meta">
                <span>CR: ${escapeText(u.cr)}</span>
                <span>·</span>
                <span>Estatus: ${escapeText(displayStatus(u.estatus))}</span>
                ${u.prov ? `<span>· Prov: ${escapeText(u.prov)}</span>` : ''}
            </div>
        </div>
    `).join('');
}

function filterGastoUdaCombo() {
    const val = document.getElementById('gasto-uda-search').value;
    document.getElementById('gasto-uda-list').classList.remove('hidden');
    renderGastoUdaOptions(val);
}

function openGastoUdaCombo() {
    document.getElementById('gasto-uda-search').select();
    document.getElementById('gasto-uda-list').classList.remove('hidden');
    renderGastoUdaOptions('');
}

function toggleGastoUdaCombo() {
    const listEl = document.getElementById('gasto-uda-list');
    const isHidden = listEl.classList.contains('hidden');
    if (isHidden) {
        listEl.classList.remove('hidden');
        renderGastoUdaOptions('');
        document.getElementById('gasto-uda-search').focus();
    } else {
        listEl.classList.add('hidden');
    }
}

document.addEventListener('click', e => {
    const wrap = document.getElementById('uda-combo-wrap');
    if (wrap && !wrap.contains(e.target)) {
        const listEl = document.getElementById('gasto-uda-list');
        if (listEl) listEl.classList.add('hidden');
    }
});

function getGastoEvidenciasList(g) {
    if (!g) return [];
    const list = Array.isArray(g.evidencias) ? g.evidencias.filter(x => x && (x.viewUrl || x.id)) : [];
    if (list.length) return list;
    const fallbackUrl = [g.folio, g.comprobante].find(v => typeof v === 'string' && /drive\.google\.com/i.test(v));
    if (fallbackUrl) {
        return [{ id: '', name: 'Comprobante', viewUrl: fallbackUrl.trim(), mimeType: '' }];
    }
    return [];
}

function renderGastoComprobanteCell(g) {
    const evs = getGastoEvidenciasList(g);
    if (evs.length) {
        const label = evs.length === 1 ? 'Ver archivo' : `Ver (${evs.length})`;
        return `<button type="button" class="btn btn-line" style="padding:3px 9px;font-size:11px;font-weight:600;border-radius:6px;color:#1d4ed8;border-color:#bfdbfe;background:#eff6ff" onclick="openGastoEvidenciasPreview(${g.id})">${label}</button>`;
    }
    return g.comprobante ? escapeText(g.comprobante) : '---';
}

function openNewGastoModal() {
    const editEl = document.getElementById('gasto-edit-id');
    if (editEl) editEl.value = '';
    const titleEl = document.getElementById('gasto-modal-title');
    if (titleEl) titleEl.textContent = 'Capturar gasto';
    const saveBtn = document.getElementById('gasto-save-btn');
    if (saveBtn) saveBtn.textContent = 'Guardar gasto';

    const firstUda = udas[0] ? udas[0].uda : '';
    selectGastoUda(firstUda);
    document.getElementById('gasto-fecha').value = formatDateISO(TODAY);
    document.getElementById('gasto-monto').value = '';
    document.getElementById('gasto-concepto').value = '';
    document.getElementById('gasto-folio').value = '';
    document.getElementById('gasto-comercio').value = '';
    if (window.GastosDrive && typeof window.GastosDrive.resetForNew === 'function') {
        window.GastosDrive.resetForNew();
    }
    document.getElementById('gastoModal').classList.add('open');
}

function openEditGastoModal(id) {
    const g = gastos.find(x => x.id === id);
    if (!g) return;
    const editEl = document.getElementById('gasto-edit-id');
    if (editEl) editEl.value = String(g.id);
    const titleEl = document.getElementById('gasto-modal-title');
    if (titleEl) titleEl.textContent = 'Editar gasto';
    const saveBtn = document.getElementById('gasto-save-btn');
    if (saveBtn) saveBtn.textContent = 'Guardar cambios';

    selectGastoUda(g.uda || '');
    const catEl = document.getElementById('gasto-cat');
    if (catEl && g.cat) catEl.value = g.cat;
    document.getElementById('gasto-fecha').value = g.fecha || formatDateISO(TODAY);
    document.getElementById('gasto-monto').value = g.monto != null ? g.monto : '';
    document.getElementById('gasto-concepto').value = g.concepto || '';
    document.getElementById('gasto-folio').value = g.folio || '';
    document.getElementById('gasto-comercio').value = g.comercio || '';

    if (window.GastosDrive && typeof window.GastosDrive.loadExisting === 'function') {
        window.GastosDrive.loadExisting(getGastoEvidenciasList(g));
    }
    document.getElementById('gastoModal').classList.add('open');
}

function openNewGastoForCurrentUda() {
    openNewGastoModal();
    if (selectedUdaIndex !== null && udas[selectedUdaIndex]) {
        selectGastoUda(udas[selectedUdaIndex].uda);
    }
}

function syncGastoSucursal() {}

function closeGastoModal() {
    document.getElementById('gastoModal').classList.remove('open');
}

function saveNewGasto() {
    if(!document.getElementById('gastoModal').classList.contains('open'))return;
    const code = document.getElementById('gasto-uda').value;
    const u = udas.find(x => x.uda === code);
    const monto = parseFloat(document.getElementById('gasto-monto').value);
    if (!code || isNaN(monto) || monto <= 0) return alert('Ingresa un monto válido.');

    const editIdRaw = document.getElementById('gasto-edit-id')?.value || '';
    const editId = editIdRaw ? Number(editIdRaw) : null;
    const finalEvs = (window.GastosDrive && typeof window.GastosDrive.getFinalEvidencias === 'function')
        ? window.GastosDrive.getFinalEvidencias()
        : null;

    if (editId) {
        const idx = gastos.findIndex(x => x.id === editId);
        if (idx === -1) return alert('No se encontró el gasto a editar.');
        const prev = gastos[idx];
        const evidencias = finalEvs !== null ? finalEvs : getGastoEvidenciasList(prev);
        const updatedGasto = {
            ...prev,
            fecha: document.getElementById('gasto-fecha').value,
            uda: code,
            sucursal: u ? u.sucursal : (prev.sucursal || ''),
            cr: u ? u.cr : (prev.cr || ''),
            cat: document.getElementById('gasto-cat').value,
            concepto: document.getElementById('gasto-concepto').value || 'Gasto operativo',
            monto: monto,
            comprobante: evidencias.length ? (evidencias.length === 1 ? (evidencias[0].name || '1 archivo') : `${evidencias.length} archivos`) : '',
            evidencias: evidencias,
            folio: document.getElementById('gasto-folio').value,
            comercio: document.getElementById('gasto-comercio').value
        };
        const validationError = Core.validateRecord('gastos', updatedGasto);
        if (validationError) return alert(validationError);
        gastos[idx] = updatedGasto;
    } else {
        const evidencias = Array.isArray(finalEvs) ? finalEvs : [];
        const newGasto = {
            id: Date.now(),
            fecha: document.getElementById('gasto-fecha').value,
            uda: code,
            sucursal: u ? u.sucursal : '',
            cr: u ? u.cr : '',
            cat: document.getElementById('gasto-cat').value,
            concepto: document.getElementById('gasto-concepto').value || 'Gasto operativo',
            monto: monto,
            comprobante: evidencias.length ? (evidencias.length === 1 ? (evidencias[0].name || '1 archivo') : `${evidencias.length} archivos`) : '',
            evidencias: evidencias,
            folio: document.getElementById('gasto-folio').value,
            comercio: document.getElementById('gasto-comercio').value,
            formaPago: 'Transferencia / Efectivo',
            registradoPor: getCurrentUser(),
            gastadoPor: ''
        };
        const validationError = Core.validateRecord('gastos', newGasto);
        if (validationError) return alert(validationError);
        gastos.unshift(newGasto);
    }

    recalcAllUdaCosts();
    saveData();
    closeGastoModal();
    renderGastosView();
    renderCompletadasView();
    if (typeof renderProyeccionesView === 'function') renderProyeccionesView();
    if (selectedUdaIndex !== null) renderDrawerGastos(udas[selectedUdaIndex].uda, udas[selectedUdaIndex].venta || 0);
}


function updateDrawerProvBalanceUI(pactado, pagadoProv, otrosGastos) {
    const fmt = (n) => '$' + (Number(n) || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const pagEl = document.getElementById('du-prov-pagado');
    const pctEl = document.getElementById('du-prov-pct');
    const salEl = document.getElementById('du-prov-saldo');
    const salSub = document.getElementById('du-prov-saldo-sub');
    const otrEl = document.getElementById('du-otros-gastos');

    if (pagEl) pagEl.textContent = fmt(pagadoProv);
    if (otrEl) otrEl.textContent = fmt(otrosGastos);

    if (pactado > 0) {
        const diff = Math.round((pactado - pagadoProv) * 100) / 100;
        const pct = Math.round((pagadoProv / pactado) * 100);
        if (pctEl) pctEl.textContent = `${pct}% del pactado`;
        if (salEl) {
            if (diff > 0) {
                salEl.textContent = fmt(diff);
                salEl.style.color = '#b45309';
                if (salSub) salSub.textContent = 'Pendiente de liquidar';
            } else if (diff === 0) {
                salEl.textContent = '$0.00';
                salEl.style.color = 'var(--green)';
                if (salSub) salSub.textContent = 'Liquidado 100%';
            } else {
                salEl.textContent = '+' + fmt(Math.abs(diff));
                salEl.style.color = 'var(--red)';
                if (salSub) salSub.textContent = 'Excede lo pactado';
            }
        }
    } else {
        if (pctEl) pctEl.textContent = 'Sin pactado capturado';
        if (salEl) {
            salEl.textContent = '---';
            salEl.style.color = '#64748b';
        }
        if (salSub) salSub.textContent = 'Captura el monto pactado';
    }
}

function renderDrawerProvControl(code, uG) {
    const u = udas.find(x => x.uda === code);
    const list = Array.isArray(uG) ? uG : gastos.filter(g => g.uda === code);
    const pagadoProv = list
        .filter(g => String(g.cat || '').trim().toLowerCase() === 'proveedor')
        .reduce((a, b) => a + (parseFloat(b.monto) || 0), 0);
    const otrosGastos = list
        .filter(g => String(g.cat || '').trim().toLowerCase() !== 'proveedor')
        .reduce((a, b) => a + (parseFloat(b.monto) || 0), 0);
    const pactado = u && Number(u.provPactado) > 0 ? Number(u.provPactado) : 0;

    const inp = document.getElementById('du-prov-pactado');
    if (inp && document.activeElement !== inp) {
        inp.value = pactado > 0 ? pactado : '';
    }
    const savedEl = document.getElementById('du-prov-saved');
    if (savedEl) savedEl.textContent = '';

    updateDrawerProvBalanceUI(pactado, pagadoProv, otrosGastos);
}

function previewDrawerProvPactado() {
    if (selectedUdaIndex === null || !udas[selectedUdaIndex]) return;
    const u = udas[selectedUdaIndex];
    const inp = document.getElementById('du-prov-pactado');
    const pactado = Math.max(0, parseFloat(inp?.value) || 0);
    const list = gastos.filter(g => g.uda === u.uda);
    const pagadoProv = list
        .filter(g => String(g.cat || '').trim().toLowerCase() === 'proveedor')
        .reduce((a, b) => a + (parseFloat(b.monto) || 0), 0);
    const otrosGastos = list
        .filter(g => String(g.cat || '').trim().toLowerCase() !== 'proveedor')
        .reduce((a, b) => a + (parseFloat(b.monto) || 0), 0);
    updateDrawerProvBalanceUI(pactado, pagadoProv, otrosGastos);
}

function saveDrawerProvPactado() {
    if (selectedUdaIndex === null || !udas[selectedUdaIndex]) return;
    const u = udas[selectedUdaIndex];
    const inp = document.getElementById('du-prov-pactado');
    const raw = parseFloat(inp?.value);
    const val = (!isNaN(raw) && raw > 0) ? Math.round(raw * 100) / 100 : 0;
    if (val > 0) {
        u.provPactado = val;
    } else {
        delete u.provPactado;
    }
    saveData();
    previewDrawerProvPactado();
    const savedEl = document.getElementById('du-prov-saved');
    if (savedEl) {
        savedEl.textContent = 'Guardado';
        setTimeout(() => { if (savedEl.textContent === 'Guardado') savedEl.textContent = ''; }, 1800);
    }
}

function renderDrawerGastos(code, venta) {
    const uG = gastos.filter(g => g.uda === code);
    document.getElementById('drawer-gastos-cnt').textContent = uG.length;
    const totalG = uG.reduce((a, b) => a + (parseFloat(b.monto) || 0), 0);
    const ventaNet = parseFloat(venta) || 0;
    const ventaIva = grossSale(ventaNet);
    const utilIva = Math.round((ventaIva - totalG) * 100) / 100;

    document.getElementById('du-venta').textContent = '$' + ventaIva.toLocaleString('es-MX', {minimumFractionDigits:2, maximumFractionDigits:2});
    const netEl = document.getElementById('du-venta-net');
    if (netEl) netEl.textContent = 'Sin IVA: $' + ventaNet.toLocaleString('es-MX', {minimumFractionDigits:2, maximumFractionDigits:2});
    document.getElementById('du-gasto').textContent = '$' + totalG.toLocaleString('es-MX', {minimumFractionDigits:2, maximumFractionDigits:2});
    const utilEl = document.getElementById('du-util');
    utilEl.textContent = '$' + utilIva.toLocaleString('es-MX', {minimumFractionDigits:2, maximumFractionDigits:2});
    utilEl.style.color = utilIva >= 0 ? 'var(--green)' : 'var(--red)';
    const marginEl = document.getElementById('du-margin-pct');
    if (marginEl) {
        if (ventaIva > 0) {
            const pctM = Math.round((utilIva / ventaIva) * 100);
            marginEl.textContent = 'Margen: ' + pctM + '%';
        } else {
            marginEl.textContent = 'Sin venta capturada';
        }
    }

    renderDrawerProvControl(code, uG);

    document.getElementById('tbody-drawer-gastos').innerHTML = uG.length === 0 ? '<tr><td colspan="5" style="text-align:center;color:var(--ink-3);padding:14px">No hay gastos en esta UDA</td></tr>' :
        uG.map(g => `
            <tr>
                <td>${g.fecha ? formatShort(g.fecha) : '---'}</td>
                <td><span class="pill pill-blue">${escapeText(g.cat)}</span></td>
                <td>${escapeText(g.concepto)}</td>
                <td style="font-weight:700;color:var(--red)">$${parseFloat(g.monto).toLocaleString('es-MX', {maximumFractionDigits:2})}</td>
                <td style="white-space:nowrap">
                    ${getGastoEvidenciasList(g).length ? `<button type="button" class="btn btn-line" style="padding:3px 8px;font-size:11px;font-weight:600;border-radius:6px;margin-right:4px;color:#1d4ed8;border-color:#bfdbfe;background:#eff6ff" title="Ver comprobante" aria-label="Ver comprobante" onclick="openGastoEvidenciasPreview(${g.id})">Ver</button>` : ''}
                    <button type="button" class="btn btn-line" style="padding:3px 8px;font-size:11px;font-weight:600;border-radius:6px;margin-right:4px;color:#334155" title="Editar gasto" aria-label="Editar gasto" onclick="openEditGastoModal(${g.id})">Editar</button>
                    <button type="button" class="btn btn-text-danger" style="padding:2px" title="Eliminar gasto" aria-label="Eliminar gasto" onclick="deleteGasto(${g.id})"><i class="fa-solid fa-trash-can"></i></button>
                </td>
            </tr>
        `).join('');
}


// ============================================================================
// 3. FECHAS Y FASES DEL GANTT
//    Llegada del correo → certificación (7 d) → [cotización si faltan alcances]
//    → respuesta del banco → obra → cierre (7 d) → pago (plazo largo, irregular)
// ============================================================================
function parseDate(str) {
    if (!str || str.startsWith('1900')) return null;
    const d = new Date(str + 'T00:00:00');
    return isNaN(d.getTime()) ? null : d;
}

function addDays(dateObj, days) {
    const d = new Date(dateObj.getTime());
    d.setDate(d.getDate() + parseInt(days || 0));
    return d;
}

function formatDateISO(d) {
    if (!d) return '';
    return d.toISOString().split('T')[0];
}

function formatShort(str) {
    const d = parseDate(str);
    if (!d) return 'Pendiente';
    return d.toLocaleDateString('es-MX', { day: '2-digit', month: 'short' }).replace(/\./g, '');
}

function fmtD(d) { return formatShort(formatDateISO(d)); }
function dayDiff(a, b) { return Math.round((a - b) / 86400000); }
function maxDate(a, b) { return a > b ? a : b; }


// ---- Metadatos de horarios y reagendación empacados en visitas (100% compatibles con Supabase sin migración SQL) ----
function isMetaVisitEntry(v) {
    return !!(v && typeof v.n === 'string' && v.n.indexOf('__META__:') === 0);
}
function getUdaScheduleMeta(u) {
    const def = { hCertProg: '', hIni: '', certReagenda: false, certMotivo: '', cierreEnviado: false };
    if (!u) return def;
    if (u.hCertProg) def.hCertProg = u.hCertProg;
    if (u.hIni) def.hIni = u.hIni;
    const found = Array.isArray(u.visitas) ? u.visitas.find(isMetaVisitEntry) : null;
    if (found) {
        try {
            const parsed = JSON.parse(found.n.slice(9)) || {};
            if (typeof parsed.hCertProg === 'string') def.hCertProg = parsed.hCertProg;
            if (typeof parsed.hIni === 'string') def.hIni = parsed.hIni;
            if (typeof parsed.certReagenda === 'boolean') def.certReagenda = parsed.certReagenda;
            if (typeof parsed.certMotivo === 'string') def.certMotivo = parsed.certMotivo;
            if (typeof parsed.cierreEnviado === 'boolean') def.cierreEnviado = parsed.cierreEnviado;
        } catch {}
    }
    return def;
}
function parseRealVisitas(u) {
    if (!u || !Array.isArray(u.visitas)) return [];
    const out = [];
    for (const v of u.visitas) {
        if (!v || !v.f || isMetaVisitEntry(v)) continue;
        let h = typeof v.h === 'string' ? v.h : '';
        let n = typeof v.n === 'string' ? v.n : '';
        const m = /^\[(\d{2}:\d{2})\]\s*(.*)$/.exec(n);
        if (m) {
            if (!h) h = m[1];
            n = m[2] || '';
        }
        out.push({ f: v.f, h, n });
    }
    return out;
}
function packVisitasForStorage(visitasArr, metaObj) {
    const packed = (visitasArr || [])
        .filter(v => v && v.f)
        .sort((a, b) => a.f.localeCompare(b.f) || (a.h || '99:99').localeCompare(b.h || '99:99'))
        .map(v => {
            const cleanN = (v.n || '').trim();
            const cleanH = (v.h && /^\d{2}:\d{2}$/.test(v.h)) ? v.h : '';
            const n = cleanH ? (cleanN ? `[${cleanH}] ${cleanN}` : `[${cleanH}]`) : cleanN;
            return { f: v.f, n };
        });
    const m = {
        hCertProg: (metaObj?.hCertProg && /^\d{2}:\d{2}$/.test(metaObj.hCertProg)) ? metaObj.hCertProg : '',
        hIni: (metaObj?.hIni && /^\d{2}:\d{2}$/.test(metaObj.hIni)) ? metaObj.hIni : '',
        certReagenda: !!metaObj?.certReagenda,
        certMotivo: String(metaObj?.certMotivo || '').trim().slice(0, 300),
        cierreEnviado: !!metaObj?.cierreEnviado
    };
    if (m.hCertProg || m.hIni || m.certReagenda || m.certMotivo || m.cierreEnviado) {
        packed.push({ f: '2099-12-31', n: '__META__:' + JSON.stringify(m) });
    }
    return packed;
}
function toggleCertReagenda() {
    const chk = document.getElementById('edit-cert-reagenda');
    const on = !!chk?.checked;
    let wrap = document.getElementById('wrap-cert-reagenda-motivo');
    if (!wrap && chk) {
        const host = chk.closest('.ent-reagenda-wrap') || chk.closest('.f') || chk.parentElement;
        if (host) {
            wrap = document.createElement('div');
            wrap.id = 'wrap-cert-reagenda-motivo';
            wrap.className = 'ent-reagenda-motivo';
            wrap.innerHTML = '<label for="edit-cert-reagenda-motivo">Motivo</label><input type="text" id="edit-cert-reagenda-motivo" maxlength="300" placeholder="Ej. Acceso detenido, falta guardia, reagendar con sucursal">';
            host.appendChild(wrap);
        }
    }
    if (wrap) {
        wrap.classList.toggle('hidden', !on);
        wrap.style.display = on ? '' : 'none';
    }
    if (on) {
        const inp = document.getElementById('edit-cert-reagenda-motivo');
        if (inp && document.activeElement === chk) setTimeout(() => inp.focus(), 20);
    }
}
function setDrawerStatusSmart(nextStatus) {
    const sel = document.getElementById('edit-estatus');
    if (!sel || sel.disabled) return;
    if (['Cancelada', 'Desestimada'].includes(sel.value)) return;
    // Asegurar que la opción exista (por si estaba en Pagada legacy y pasa a Por cobrar)
    if ([...sel.options].some(o => o.value === nextStatus)) {
        sel.value = nextStatus;
        showEstatusHint();
        if (typeof updateDrawerHeaderStatus === 'function') updateDrawerHeaderStatus();
    }
}

function onToggleCierreEnviado() {
    const on = !!document.getElementById('edit-cierre-enviado')?.checked;
    const sel = document.getElementById('edit-estatus');
    const fFinEl = document.getElementById('edit-f-fin');
    if (on) {
        ['chk-vobo', 'chk-accesos', 'chk-cert', 'chk-caratula', 'chk-actaini', 'chk-actaent', 'chk-ppt'].forEach(id => {
            const box = document.getElementById(id);
            if (box && !box.disabled) box.checked = true;
        });
        if (fFinEl && !fFinEl.readOnly && !fFinEl.disabled && !fFinEl.value) {
            fFinEl.value = formatDateISO(TODAY);
        }
        if (sel && !['Cancelada', 'Desestimada', 'Pagada'].includes(sel.value)) {
            setDrawerStatusSmart('Por cobrar');
        }
        if (typeof updateDrawerChecklistMeter === 'function') updateDrawerChecklistMeter();
    } else if (sel && (sel.value === 'Por cobrar' || sel.value === 'Pagada')) {
        setDrawerStatusSmart((fFinEl && fFinEl.value) ? 'En cierre' : 'En obra');
    }
}

function autoSyncDrawerFlow(source) {
    const sel = document.getElementById('edit-estatus');
    if (!sel || sel.disabled) return;
    const cur = sel.value;
    if (['En pausa', 'Cancelada', 'Desestimada'].includes(cur) && source !== 'estatus') return;

    const fCert = document.getElementById('edit-f-cert')?.value || '';
    const fCot = document.getElementById('edit-f-cot')?.value || '';
    const alcPend = !!document.getElementById('edit-alcances')?.checked;
    const fIni = document.getElementById('edit-f-ini')?.value || '';
    const fFin = document.getElementById('edit-f-fin')?.value || '';
    const voboOn = !!document.getElementById('chk-vobo')?.checked;
    const cierreOn = !!document.getElementById('edit-cierre-enviado')?.checked;

    if (source === 'estatus') {
        const cEl = document.getElementById('edit-cierre-enviado');
        if (cur === 'Por cobrar' || cur === 'Pagada') {
            if (cEl && !cEl.disabled && !cEl.checked) {
                cEl.checked = true;
                onToggleCierreEnviado();
            }
        } else if (cEl && !cEl.disabled && cEl.checked) {
            cEl.checked = false;
        }
        return;
    }

    if (source === 'fCert' && fCert) {
        const chkCert = document.getElementById('chk-cert');
        if (chkCert && !chkCert.disabled) chkCert.checked = true;
        const reag = document.getElementById('edit-cert-reagenda');
        if (reag && !reag.disabled && reag.checked) { reag.checked = false; toggleCertReagenda(); }
        if (typeof updateDrawerChecklistMeter === 'function') updateDrawerChecklistMeter();
    }

    if (cierreOn) {
        if (cur !== 'Por cobrar' && cur !== 'Pagada') setDrawerStatusSmart('Por cobrar');
        return;
    }

    if (source === 'fFin') {
        if (fFin && ['Por certificar', 'Esperando VoBo', 'Por programar', 'En obra'].includes(cur)) {
            setDrawerStatusSmart('En cierre');
        } else if (!fFin && cur === 'En cierre') {
            setDrawerStatusSmart(fIni ? 'En obra' : 'Por programar');
        }
        return;
    }

    if (source === 'fIni' && fIni && ['Por certificar', 'Esperando VoBo', 'Por programar'].includes(cur)) {
        setDrawerStatusSmart('En obra');
        return;
    }

    if (source === 'vobo' && voboOn && ['Por certificar', 'Esperando VoBo'].includes(cur)) {
        setDrawerStatusSmart('Por programar');
        return;
    }

    if ((source === 'fCert' || source === 'fCot') && cur === 'Por certificar' && fCert && (!alcPend || fCot)) {
        setDrawerStatusSmart(voboOn ? 'Por programar' : 'Esperando VoBo');
    }
}
window.onToggleCierreEnviado = onToggleCierreEnviado;
window.autoSyncDrawerFlow = autoSyncDrawerFlow;
window.getUdaScheduleMeta = getUdaScheduleMeta;
window.parseRealVisitas = parseRealVisitas;
window.isMetaVisitEntry = isMetaVisitEntry;
window.toggleCertReagenda = toggleCertReagenda;

function certificationTag(u){
    const meta=typeof getUdaScheduleMeta==='function'?getUdaScheduleMeta(u):{hCertProg:u?.hCertProg||'',certReagenda:false,certMotivo:''};
    const complete=!!u.fVisitaCert||!!u.fCert;
    if(!u.fCert&&meta.certReagenda){
        const tip=['Esperando reagendación de certificación',meta.certMotivo||'',u.fCertProg?('Última fecha: '+u.fCertProg):''].filter(Boolean).join(' · ');
        const txt='Por reagendar'+(meta.certMotivo?(' · '+meta.certMotivo):'');
        return `<span class="certification-tag reagenda" title="${escapeText(tip)}">${escapeText(txt)}</span>`;
    }
    if(!u.fCertProg&&!u.fVisitaCert)return '';
    const hTxt=meta.hCertProg?(' '+meta.hCertProg):'';
    const label=u.fCertProg?('Cert. programada '+formatShort(u.fCertProg)+hTxt):('Visita realizada '+formatShort(u.fVisitaCert));
    const title=[u.fCertProg?('Certificación programada: '+u.fCertProg+hTxt):'',u.fVisitaCert?'Visita realizada: '+u.fVisitaCert:'',u.fCert?'Certificación enviada: '+u.fCert:''].filter(Boolean).join(' · ');
    return `<span class="certification-tag${complete?' completed':''}" title="${escapeText(title)}">${escapeText(label)}${u.fCertProg?(u.fVisitaCert?' · realizada':u.fCert?' · enviada':''):''}</span>`;
}

function compactCertBadge(u){
    const meta=typeof getUdaScheduleMeta==='function'?getUdaScheduleMeta(u):{hCertProg:u?.hCertProg||'',certReagenda:false,certMotivo:''};
    const complete=!!u.fVisitaCert||!!u.fCert;
    if(!u.fCert&&meta.certReagenda){
        const tip=['Esperando reagendación de certificación',meta.certMotivo||'',u.fCertProg?('Última fecha: '+u.fCertProg):''].filter(Boolean).join(' · ');
        return `<span class="certification-tag reagenda" title="${escapeText(tip)}">Por reagendar</span>`;
    }
    // Si la certificación ya se realizó o envió, o la obra ya avanzó, no saturar la fila contraída (ya viene en la línea vertical)
    if(complete||u.estatus!=='Por certificar'||!u.fCertProg)return '';
    const hTxt=meta.hCertProg?(' '+meta.hCertProg):'';
    const tip='Certificación programada: '+u.fCertProg+hTxt;
    return `<span class="certification-tag" title="${escapeText(tip)}">Cert. ${escapeText(formatShort(u.fCertProg)+hTxt)}</span>`;
}

function compactStatusNote(u, info){
    const n=String(info?.note||'');
    if(!n)return '';
    // Omitir rellenos y duplicados en la vista contraída: el motivo completo y detalles viven en la línea vertical
    if(n.startsWith('Por reagendar'))return '';
    if(/sin plazo definido/i.test(n))return '';
    if(n.startsWith('Esperando banco'))return '';
    if(n==='Faltan alcances para cotizar')return 'Faltan alcances';
    if(n==='Falta programar inicio y accesos')return 'Programar inicio';
    return n;
}

function computePhases(u) {
    const globalCert = parseInt(document.getElementById('globalSlaCert').value) || 7;
    const globalExec = parseInt(document.getElementById('globalSlaExec').value) || 15;
    const slaCert = u.slaCert === 0 ? 0 : u.slaCert || globalCert;
    const slaExec = u.slaExec === 0 ? 0 : u.slaExec || globalExec;
    const slaClose = u.slaClose === 0 ? 0 : u.slaClose || 7;
    const slaPay = u.slaPay === 0 ? 0 : u.slaPay || 120;

    const cancelled = ESTATUS_CANCEL.includes(u.estatus);
    const paused = u.estatus === 'En pausa' || u.estatus === 'Pausado';
    const done = ESTATUS_DONE.includes(u.estatus);

    const dAsig = parseDate(u.fAsig) || TODAY;
    const dCert = parseDate(u.fCert);
    const dCot  = parseDate(u.fCot);
    const dIni  = parseDate(u.fIni);
    const dLim  = parseDate(u.fLim);
    const dFin  = parseDate(u.fFin);
    const dFact = parseDate(u.fFact);
    const dPago = parseDate(u.fPago);

    const schedMeta = getUdaScheduleMeta(u);
    const waitingReagenda = !dCert && !!schedMeta.certReagenda && !cancelled && !paused && !done;
    const dCertLimit = slaCert ? addDays(dAsig, slaCert) : null;
    const certOverdue = !waitingReagenda && !!dCertLimit && !dCert && TODAY > dCertLimit && !cancelled && !paused && !done;
    const certEnd = dCert || (dCertLimit ? ((certOverdue || waitingReagenda) ? maxDate(dCertLimit, TODAY) : dCertLimit) : maxDate(dAsig,TODAY));

    const phases = [];

    // 1. Certificación: desde que llega el correo
    phases.push({
        name: slaCert ? `Certificación · ${slaCert} d desde el correo` : 'Certificación · sin plazo definido',
        start: dAsig, end: certEnd,
        cls: certOverdue ? 'p-late' : 'p-cert',
        status: dCert ? `Enviada ${fmtD(dCert)}` : (waitingReagenda ? ('Esperando reagendación' + (schedMeta.certMotivo ? ' · ' + schedMeta.certMotivo : '')) : (certOverdue ? `Vencida hace ${dayDiff(TODAY, dCertLimit)} d` : dCertLimit ? `Vence ${fmtD(dCertLimit)}` : 'Sin plazo definido'))
    });

    // 2. Cotización (solo si se mandó la certificación sola y faltan alcances)
    let waitStart = dCert;
    if (u.alcancesPend) {
        if (dCert) {
            phases.push({
                name: 'Cotización · faltan alcances',
                start: dCert, end: dCot || (cancelled ? dCert : TODAY),
                cls: 'p-cot',
                status: dCot ? `Enviada ${fmtD(dCot)}` : 'Pendiente de alcances'
            });
            waitStart = dCot;
        } else {
            phases.push({ name: 'Cotización · faltan alcances', start: null, end: null, cls: 'p-cot', status: 'Pendiente' });
            waitStart = null;
        }
    }

    // 3. Respuesta del banco
    if (waitStart) {
        const wEnd = dIni || ((cancelled || done) ? waitStart : TODAY);
        phases.push({
            name: 'Respuesta del banco',
            start: waitStart, end: wEnd,
            cls: 'p-wait',
            status: dIni ? `${Math.max(0, dayDiff(dIni, waitStart))} d de espera` : (cancelled ? 'Sin respuesta' : `Esperando ${dayDiff(TODAY, waitStart)} d`)
        });
    } else {
        phases.push({ name: 'Respuesta del banco', start: null, end: null, cls: 'p-wait', status: 'Pendiente' });
    }

    // 4. Obra
    let execEnd = null;
    let execOverdue = false;
    if (dIni) {
        const limit = slaExec ? dLim || addDays(dIni, slaExec) : null;
        execOverdue = !!limit && !dFin && TODAY > limit && !cancelled && !paused && !done;
        execEnd = dFin || (limit ? (execOverdue ? TODAY : limit) : maxDate(dIni,TODAY));
        phases.push({
            name: slaExec ? `Obra · ${slaExec} d` : 'Obra · sin plazo definido',
            start: dIni, end: execEnd,
            cls: execOverdue ? 'p-late' : 'p-exec',
            status: dFin ? `Terminada ${fmtD(dFin)}` : (execOverdue ? `Vencida hace ${dayDiff(TODAY, limit)} d` : limit ? `Límite ${fmtD(limit)}` : 'Sin plazo definido')
        });
    } else {
        phases.push({ name: slaExec ? `Obra · ${slaExec} d` : 'Obra · sin plazo definido', start: null, end: null, cls: 'p-exec', status: 'Pendiente' });
    }

    // 5. Cierre administrativo
    const closeComplete = u.ppt && u.actaEnt && u.caratula;
    const closeStart = dFin || (done && execEnd ? execEnd : null);
    let closeEnd = null;
    if (closeStart) {
        closeEnd = slaClose ? addDays(closeStart, slaClose) : maxDate(closeStart,TODAY);
        const closeOverdue = !!slaClose && !closeComplete && !paused && !done && TODAY > closeEnd;
        phases.push({
            name: slaClose ? `Cierre administrativo · ${slaClose} d` : 'Cierre administrativo · sin plazo definido',
            start: closeStart, end: closeEnd,
            cls: closeOverdue ? 'p-late' : 'p-close',
            status: closeComplete ? 'Cierre completo' : (closeOverdue ? 'Cierre vencido' : slaClose ? 'En integración documental' : 'Sin plazo definido')
        });
    } else {
        phases.push({ name: slaClose ? `Cierre administrativo · ${slaClose} d` : 'Cierre administrativo · sin plazo definido', start: null, end: null, cls: 'p-close', status: 'Pendiente' });
    }

    // 6. Pago: plazo largo e irregular, se muestra como estimado hasta que haya fecha real
    let payEnd = null;
    if (closeStart) {
        const payStart = dFact || closeEnd;
        payEnd = dPago || (slaPay ? addDays(payStart, slaPay) : maxDate(payStart,TODAY));
        phases.push({
            name: slaPay ? `Pago · plazo ${slaPay} d` : 'Pago · sin plazo definido',
            start: payStart, end: payEnd,
            cls: 'p-pay' + (dPago || !slaPay ? '' : ' est'),
            status: dPago ? `Pagado ${fmtD(dPago)}` : (!slaPay ? 'Sin plazo definido' : dFact ? `Factura ${fmtD(dFact)} · pago est. ${fmtD(payEnd)}` : `Sin factura · pago est. ${fmtD(payEnd)}`)
        });
    } else {
        phases.push({ name: slaPay ? `Pago · plazo ${slaPay} d` : 'Pago · sin plazo definido', start: null, end: null, cls: 'p-pay', status: 'Pendiente' });
    }

    // Solo mostrar lo que ya pasó y la siguiente fase pendiente
    const visible = [];
    let pendingShown = false;
    phases.forEach(p => {
        if (p.start) visible.push(p);
        else if (!pendingShown && !cancelled) { visible.push({ ...p, pending: true }); pendingShown = true; }
    });

    // Fin general de la barra: sin proyectar el pago estimado
    let overallEnd = certEnd;
    visible.forEach(p => {
        if (p.start && !(p.cls.startsWith('p-pay') && !dPago)) overallEnd = maxDate(overallEnd, p.end);
    });
    if (dPago) overallEnd = maxDate(overallEnd, dPago);

    // Nota corta de "qué sigue"
    let note = '', tone = '';
    if (cancelled || paused) {
        note = '';
    } else if (done) {
        note = (!slaPay && (dFact || dPago || u.slaPay === 0)) ? 'Pago sin plazo definido' : 'Cierre enviado';
    } else if (waitingReagenda) {
        note = 'Por reagendar cert.' + (schedMeta.certMotivo ? ' · ' + schedMeta.certMotivo : '');
        tone = 'warn';
    } else if (!dCert && !slaCert) {
        note = 'Certificación sin plazo definido';
    } else if (!dCert) {
        const n = dayDiff(dCertLimit, TODAY);
        if (certOverdue) { note = `Certificación vencida ${-n} d`; tone = 'late'; }
        else { note = n === 0 ? 'Certificación vence hoy' : `Certificación vence en ${n} d`; tone = n <= 2 ? 'warn' : ''; }
    } else if (u.alcancesPend && !dCot) {
        note = 'Faltan alcances para cotizar'; tone = 'warn';
    } else if (!dIni) {
        note = u.estatus === 'Por programar' ? 'Falta programar inicio y accesos' : `Esperando banco · ${dayDiff(TODAY, waitStart || dCert)} d`;
    } else if (!dFin && !slaExec) {
        note = 'Obra sin plazo definido';
    } else if (!dFin) {
        const limit = slaExec ? dLim || addDays(dIni, slaExec) : null;
        const n = dayDiff(limit, TODAY);
        if (execOverdue) { note = `Obra vencida ${-n} d`; tone = 'late'; }
        else { note = n === 0 ? 'Obra vence hoy' : `Obra vence en ${n} d`; tone = n <= 2 ? 'warn' : ''; }
    } else if (!closeComplete && !slaClose) {
        note = 'Cierre sin plazo definido';
    } else if (!closeComplete) {
        const n = dayDiff(closeEnd, TODAY);
        if (n < 0) { note = `Cierre vencido ${-n} d`; tone = 'late'; }
        else { note = `Cierre vence en ${n} d`; tone = n <= 2 ? 'warn' : ''; }
    } else {
        note = 'Cierre completo';
    }

    return {
        overallStart: dAsig,
        overallEnd,
        isLate: visible.some(p => p.cls === 'p-late'),
        phases: visible,
        note, tone
    };
}

// ============================================================================
// 4. RENDERIZADO
// ============================================================================
const FILTER_GROUPS = {
    TRAMITE: ['Por certificar', 'Esperando VoBo', 'Por programar'],
    OBRA: ['En obra', 'En cierre'],
    PAUSA: ['En pausa']
};

const FILTERS = [
    ['ALL', 'Todas'],
    ['TRAMITE', 'En trámite'],
    ['OBRA', 'En obra'],
    ['PAUSA', 'En pausa']
];

function isCancelledStatus(st) {
    return ['Cancelado', 'Cancelada', 'Desestimado', 'Desestimada'].includes(st);
}

function isCompletedStatus(st) {
    return ['Completado', 'Completada', 'Por cobrar', 'Pagada'].includes(st);
}

function isActiveStatus(st) {
    return !isCancelledStatus(st) && !isCompletedStatus(st);
}

function matchesFilter(u, key) {
    if (!isActiveStatus(u.estatus)) return false;
    if (key === 'ALL') return true;
    return (FILTER_GROUPS[key] || []).includes(u.estatus);
}

function isFilterSelected(key) {
    if (selectedFilters.has('ALL') || selectedFilters.size === 0) return key === 'ALL';
    return selectedFilters.has(key);
}

function matchesSelectedFilters(u) {
    if (selectedFilters.has('ALL') || selectedFilters.size === 0) return true;
    for (const k of selectedFilters) {
        if (matchesFilter(u, k)) return true;
    }
    return false;
}

function setFilter(key) {
    if (key === 'ALL') {
        selectedFilters = new Set(['ALL']);
        currentFilter = 'ALL';
    } else {
        selectedFilters.delete('ALL');
        if (selectedFilters.has(key)) selectedFilters.delete(key);
        else selectedFilters.add(key);
        if (selectedFilters.size === 0) selectedFilters.add('ALL');
        currentFilter = selectedFilters.has('ALL') ? 'ALL' : [...selectedFilters][0];
    }
    renderAll();
}

function getFilteredUdas() {
    const q = document.getElementById('searchInput').value.toLowerCase().trim();
    const reg = document.getElementById('filterRegion').value;
    const sortBy = document.getElementById('sortOrder')?.value || 'RECENT';

    const list = udas.map((u, idx) => ({ ...u, _idx: idx })).filter(u => {
        if (!isActiveStatus(u.estatus)) return false;
        if (q && !(u.uda.toLowerCase().includes(q) || u.sucursal.toLowerCase().includes(q) || String(u.cr).toLowerCase().includes(q) || (u.os || '').toLowerCase().includes(q) || (u.direccion || '').toLowerCase().includes(q) || u.desc.toLowerCase().includes(q) || (u.encargado || '').toLowerCase().includes(q) || (u.prov || '').toLowerCase().includes(q))) {
            return false;
        }
        if (reg !== 'ALL' && DocTools.stateName(u.region) !== reg) return false;
        return matchesSelectedFilters(u);
    });

    if (sortBy === 'DATE_DESC' || sortBy === 'DATE_ASC') {
        list.sort((a, b) => {
            const da = a.fAsig || '';
            const db = b.fAsig || '';
            if (!da && !db) return a._idx - b._idx;
            if (!da) return 1;
            if (!db) return -1;
            const cmp = sortBy === 'DATE_DESC' ? db.localeCompare(da) : da.localeCompare(db);
            return cmp !== 0 ? cmp : a._idx - b._idx;
        });
    } else if (sortBy === 'NAME_ASC' || sortBy === 'NAME_DESC') {
        list.sort((a, b) => {
            const na = (a.sucursal || '').trim();
            const nb = (b.sucursal || '').trim();
            const cmp = sortBy === 'NAME_ASC'
                ? na.localeCompare(nb, 'es', { sensitivity: 'base' })
                : nb.localeCompare(na, 'es', { sensitivity: 'base' });
            return cmp !== 0 ? cmp : a._idx - b._idx;
        });
    }

    return list;
}

function renderTabs() {
    const multiCount = selectedFilters.has('ALL') ? 0 : selectedFilters.size;
    document.getElementById('filter-tabs').innerHTML = FILTERS.map(([key, label]) => {
        const n = udas.filter(u => matchesFilter(u, key)).length;
        const active = isFilterSelected(key);
        const check = (active && key !== 'ALL' && multiCount > 0) ? '✓ ' : '';
        return `<button class="${active ? 'on' : ''}" aria-pressed="${active}" title="${key === 'ALL' ? 'Mostrar todas las asignaciones' : 'Clic para sumar o quitar este filtro'}" onclick="setFilter('${key}')">${check}${label}<b>${n}</b></button>`;
    }).join('');
    const montoVentaIva = udas.filter(u => isActiveStatus(u.estatus)).reduce((acc, u) => acc + grossSale(u.venta || 0), 0);
    document.getElementById('money-total').textContent = '$' + montoVentaIva.toLocaleString('es-MX', { maximumFractionDigits: 0 });
}

// ============================================================================
// 4B. CORTE MENSUAL DE UTILIDAD (OBRAS TERMINADAS) Y SIMULADOR DE CUADRILLA
// ============================================================================
function buildExpenseMap() {
    const expMap = new Map();
    gastos.forEach(g => expMap.set(g.uda, (expMap.get(g.uda) || 0) + (parseFloat(g.monto) || 0)));
    return expMap;
}

function getProySizeConfig() {
    let threshold = 100000, basis = 'venta_iva';
    const thrEl = document.getElementById('proy-size-threshold');
    const basEl = document.getElementById('proy-size-basis');
    if (thrEl && thrEl.value !== '') threshold = Math.max(0, parseFloat(thrEl.value) || 0);
    else {
        try {
            const s = JSON.parse(localStorage.getItem('bbva_proy_size_split_v1') || 'null');
            if (s && typeof s.threshold === 'number') threshold = s.threshold;
            if (s && ['venta_iva', 'venta_net', 'costo'].includes(s.basis)) basis = s.basis;
        } catch {}
    }
    if (basEl && basEl.value) basis = basEl.value;
    return { threshold, basis };
}

function isLargeWork(u, expMap, cfg) {
    const c = cfg || getProySizeConfig();
    const vNet = parseFloat(u.venta) || 0;
    const vIva = grossSale(vNet);
    const gReal = expMap ? (expMap.get(u.uda) || 0) : (parseFloat(u.costo) || 0);
    const metric = c.basis === 'venta_net' ? vNet : (c.basis === 'costo' ? gReal : vIva);
    return metric >= c.threshold;
}

let proyScopeLoaded = false;
function loadProyScopePrefs() {
    if (proyScopeLoaded) return;
    proyScopeLoaded = true;
    try {
        const saved = JSON.parse(localStorage.getItem('bbva_proy_scope_v1') || 'null');
        if (!saved || typeof saved !== 'object') return;
        const sizeEl = document.getElementById('proy-scope-size');
        if (sizeEl && ['ALL', 'SMALL', 'LARGE'].includes(saved.size)) sizeEl.value = saved.size;
        const regEl = document.getElementById('proy-scope-region');
        if (regEl && saved.region) regEl.dataset.wantedRegion = saved.region;
    } catch {}
}

function syncProyRegionOptions() {
    const regEl = document.getElementById('proy-scope-region');
    if (!regEl) return;
    loadProyScopePrefs();
    const prev = regEl.dataset.wantedRegion || regEl.value || 'ALL';
    delete regEl.dataset.wantedRegion;
    const states = [...new Set(udas.map(u => {
        const raw = u.region || '';
        return (typeof DocTools !== 'undefined' && DocTools?.stateName ? DocTools.stateName(raw) : raw) || '';
    }).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));

    regEl.replaceChildren();
    regEl.add(new Option('Todos los estados', 'ALL'));
    states.forEach(s => regEl.add(new Option(s, s)));
    regEl.value = states.includes(prev) ? prev : 'ALL';
}

function getProyScopeFilter() {
    const regEl = document.getElementById('proy-scope-region');
    const sizeEl = document.getElementById('proy-scope-size');
    const cfg = getProySizeConfig();
    return {
        region: regEl ? (regEl.value || 'ALL') : 'ALL',
        size: sizeEl ? (sizeEl.value || 'ALL') : 'ALL',
        threshold: cfg.threshold,
        basis: cfg.basis
    };
}

function matchesProyScope(u, expMap, scope) {
    if (!scope) return true;
    if (scope.region && scope.region !== 'ALL') {
        const st = (typeof DocTools !== 'undefined' && DocTools?.stateName ? DocTools.stateName(u.region || '') : (u.region || ''));
        if (st !== scope.region) return false;
    }
    if (scope.size === 'SMALL' || scope.size === 'LARGE') {
        const large = isLargeWork(u, expMap, scope);
        if (scope.size === 'SMALL' && large) return false;
        if (scope.size === 'LARGE' && !large) return false;
    }
    return true;
}

function formatProyScopeLabel(scope) {
    const s = scope || getProyScopeFilter();
    const regTxt = s.region === 'ALL' ? 'Todos los estados' : s.region;
    const thrTxt = '$' + Math.round(s.threshold).toLocaleString('es-MX');
    const basisTxt = s.basis === 'venta_net' ? 's/IVA' : (s.basis === 'costo' ? 'costo' : 'c/IVA');
    const sizeTxt = s.size === 'SMALL'
        ? `Obras pequeñas (< ${thrTxt} ${basisTxt})`
        : (s.size === 'LARGE' ? `Obras grandes (≥ ${thrTxt} ${basisTxt})` : 'Todas las obras');
    return `${regTxt} · ${sizeTxt}`;
}

function onProyScopeChange() {
    const scope = getProyScopeFilter();
    try { localStorage.setItem('bbva_proy_scope_v1', JSON.stringify({ region: scope.region, size: scope.size })); } catch {}
    renderProyeccionesView();
}

function resetProyScope() {
    const regEl = document.getElementById('proy-scope-region');
    const sizeEl = document.getElementById('proy-scope-size');
    if (regEl) regEl.value = 'ALL';
    if (sizeEl) sizeEl.value = 'ALL';
    onProyScopeChange();
}

function selectProyeccionRegion(regionName) {
    const regEl = document.getElementById('proy-scope-region');
    if (!regEl) return;
    syncProyRegionOptions();
    if (regEl.value === regionName) regEl.value = 'ALL';
    else if ([...regEl.options].some(o => o.value === regionName)) regEl.value = regionName;
    onProyScopeChange();
}

function computeMonthlyProduction(scopeFilter) {
    const doneSet = new Set(['Completado', 'Completada', 'Por cobrar', 'Pagada']);
    const expMap = buildExpenseMap();

    const byMonth = new Map();
    let totalCount = 0, totalVentaIva = 0, totalGasto = 0;

    udas.forEach(u => {
        if (!doneSet.has(u.estatus)) return;
        if (scopeFilter && !matchesProyScope(u, expMap, scopeFilter)) return;
        const cutoffStr = u.fFin || u.fFact || u.fPago || u.fLim || u.fAsig || '';
        const d = parseDate(cutoffStr);
        const key = d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : 'SIN-FECHA';
        const label = d ? capitalize(d.toLocaleDateString('es-MX', { month: 'short', year: 'numeric' }).replace(/\./g, '')) : 'Sin fecha de fin';
        const vNet = parseFloat(u.venta) || 0;
        const vIva = grossSale(vNet);
        const gReal = expMap.get(u.uda) || 0;

        if (!byMonth.has(key)) {
            byMonth.set(key, { key, label, count: 0, ventaNet: 0, ventaIva: 0, gasto: 0, utilidad: 0 });
        }
        const m = byMonth.get(key);
        m.count += 1;
        m.ventaNet = Math.round((m.ventaNet + vNet) * 100) / 100;
        m.ventaIva = Math.round((m.ventaIva + vIva) * 100) / 100;
        m.gasto = Math.round((m.gasto + gReal) * 100) / 100;
        m.utilidad = Math.round((m.ventaIva - m.gasto) * 100) / 100;

        totalCount += 1;
        totalVentaIva = Math.round((totalVentaIva + vIva) * 100) / 100;
        totalGasto = Math.round((totalGasto + gReal) * 100) / 100;
    });

    const months = [...byMonth.values()].sort((a, b) => a.key.localeCompare(b.key));
    const totalUtilidad = Math.round((totalVentaIva - totalGasto) * 100) / 100;
    const avgMonthlyUtil = months.length > 0 ? Math.round((totalUtilidad / months.length) * 100) / 100 : 0;
    const avgMonthlyVentaIva = months.length > 0 ? Math.round((totalVentaIva / months.length) * 100) / 100 : 0;
    const avgMonthlyGasto = months.length > 0 ? Math.round((totalGasto / months.length) * 100) / 100 : 0;

    return { months, totalCount, totalVentaIva, totalGasto, totalUtilidad, avgMonthlyUtil, avgMonthlyVentaIva, avgMonthlyGasto, scope: scopeFilter || null };
}

function toggleGanttMonthly() {
    ganttMonthlyOpen = !ganttMonthlyOpen;
    const strip = document.getElementById('gantt-monthly-strip');
    const btn = document.getElementById('btn-gantt-monthly');
    if (strip) strip.classList.toggle('hidden', !ganttMonthlyOpen);
    if (btn) {
        btn.classList.toggle('on', ganttMonthlyOpen);
        btn.setAttribute('aria-expanded', String(ganttMonthlyOpen));
    }
    if (ganttMonthlyOpen) renderGanttMonthlyStrip();
}

function renderGanttMonthlyStrip(prodData) {
    const prod = prodData || computeMonthlyProduction();
    const avgEl = document.getElementById('gantt-monthly-avg');
    if (avgEl) avgEl.textContent = compactMoney(prod.avgMonthlyUtil);

    const strip = document.getElementById('gantt-monthly-strip');
    if (!strip) return;
    if (!prod.months.length) {
        strip.innerHTML = `<div class="gm-empty">Aún no hay asignaciones terminadas para calcular utilidad mensual.</div>`;
        return;
    }

    const maxAbs = Math.max(1, ...prod.months.map(m => Math.max(m.ventaIva, Math.abs(m.utilidad))));
    strip.innerHTML = prod.months.map(m => {
        const margin = m.ventaIva > 0 ? Math.round((m.utilidad / m.ventaIva) * 100) : 0;
        const barPct = Math.min(100, Math.max(6, Math.round((Math.abs(m.utilidad) / maxAbs) * 100)));
        return `
            <div class="gm-card" role="button" tabindex="0" onclick="focusProyeccionMonth('${m.key}')" title="Clic para simular este mes en Proyecciones">
                <div class="gm-top">
                    <span class="gm-mo">${escapeText(m.label)}</span>
                    <span class="gm-cnt">${m.count} ${m.count === 1 ? 'obra' : 'obras'}</span>
                </div>
                <div class="gm-util ${m.utilidad >= 0 ? 'pos' : 'neg'}">${m.utilidad >= 0 ? '+' : ''}$${m.utilidad.toLocaleString('es-MX', { maximumFractionDigits: 0 })}</div>
                <div class="gm-bar"><i class="${m.utilidad >= 0 ? 'pos' : 'neg'}" style="width:${barPct}%"></i></div>
                <div class="gm-sub">Venta c/IVA ${compactMoney(m.ventaIva)} · Margen ${margin}%</div>
            </div>
        `;
    }).join('') + `
        <div class="gm-card gm-cta" role="button" tabindex="0" onclick="switchMainView('proyecciones')">
            <div class="gm-cta-title">Simulador de cuadrillas →</div>
            <div class="gm-sub">Proyecta gasto semanal y mensual vs. proveedor</div>
        </div>
    `;
}

function focusProyeccionMonth(monthKey) {
    if (typeof can === 'function' && !can('finance.view')) return permissionDenied();
    switchMainView('proyecciones');
    const sel = document.getElementById('sim-rev-source');
    if (sel && [...sel.options].some(o => o.value === 'MONTH:' + monthKey)) {
        sel.value = 'MONTH:' + monthKey;
        updateCrewSimulator();
    }
}

let crewSimLoaded = false;
function loadCrewSimPrefs() {
    if (crewSimLoaded) return;
    crewSimLoaded = true;
    try {
        const saved = JSON.parse(localStorage.getItem('bbva_crew_sim_v2') || 'null');
        if (!saved || typeof saved !== 'object') return;
        const map = {
            'sim-crews': saved.crews,
            'sim-days': saved.days,
            'sim-month-weeks': saved.monthWeeks,
            'sim-tech-qty': saved.techQty,
            'sim-tech-pay': saved.techPay,
            'sim-help-qty': saved.helpQty,
            'sim-help-pay': saved.helpPay,
            'sim-sup-qty': saved.supQty,
            'sim-sup-pay': saved.supPay,
            'sim-extra-week': saved.extraWeek,
            'sim-mat-pct': saved.matPct,
            'sim-custom-rev': saved.customRev
        };
        for (const [id, val] of Object.entries(map)) {
            const el = document.getElementById(id);
            if (el && val !== undefined && val !== null) el.value = String(val);
        }
        const supChk = document.getElementById('sim-sup-on');
        if (supChk && typeof saved.supOn === 'boolean') supChk.checked = saved.supOn;
    } catch {}
}

function saveCrewSimPrefs(prefs) {
    try { localStorage.setItem('bbva_crew_sim_v2', JSON.stringify(prefs)); } catch {}
}

function resetCrewSimulator() {
    const defaults = {
        'sim-crews': '1',
        'sim-days': '6',
        'sim-month-weeks': '4',
        'sim-tech-qty': '1',
        'sim-tech-pay': '4500',
        'sim-help-qty': '1',
        'sim-help-pay': '3500',
        'sim-sup-qty': '1',
        'sim-sup-pay': '4500',
        'sim-extra-week': '1500',
        'sim-mat-pct': '20',
        'sim-rev-source': 'AVG',
        'sim-custom-rev': '120000'
    };
    for (const [id, val] of Object.entries(defaults)) {
        const el = document.getElementById(id);
        if (el) el.value = val;
    }
    const supChk = document.getElementById('sim-sup-on');
    if (supChk) supChk.checked = false;
    try { localStorage.removeItem('bbva_crew_sim_v2'); } catch {}
    updateCrewSimulator();
}

function readCrewSimMetrics(prodData) {
    const scope = getProyScopeFilter();
    const prod = prodData || computeMonthlyProduction(scope);

    const crews = Math.max(1, parseInt(document.getElementById('sim-crews')?.value) || 1);
    const daysWeek = Math.max(1, Math.min(7, parseInt(document.getElementById('sim-days')?.value) || 6));
    const monthWeeksRaw = parseFloat(document.getElementById('sim-month-weeks')?.value) || 4;
    const is4Weeks = Math.abs(monthWeeksRaw - 4) < 0.05;
    const monthFactor = is4Weeks ? 4 : 4.3333;

    const techQty = Math.max(0, parseInt(document.getElementById('sim-tech-qty')?.value) || 0);
    const techPay = Math.max(0, parseFloat(document.getElementById('sim-tech-pay')?.value) || 0);
    const helpQty = Math.max(0, parseInt(document.getElementById('sim-help-qty')?.value) || 0);
    const helpPay = Math.max(0, parseFloat(document.getElementById('sim-help-pay')?.value) || 0);

    const supOn = !!document.getElementById('sim-sup-on')?.checked;
    const supQty = Math.max(1, parseInt(document.getElementById('sim-sup-qty')?.value) || 1);
    const supPay = Math.max(0, parseFloat(document.getElementById('sim-sup-pay')?.value) || 0);

    const extraPerCrewWeek = Math.max(0, parseFloat(document.getElementById('sim-extra-week')?.value) || 0);
    const matPct = Math.max(0, Math.min(95, parseFloat(document.getElementById('sim-mat-pct')?.value) || 0));
    const revSource = document.getElementById('sim-rev-source')?.value || 'AVG';
    const customRev = Math.max(0, parseFloat(document.getElementById('sim-custom-rev')?.value) || 0);

    const totalTechs = crews * techQty;
    const totalHelpers = crews * helpQty;
    const totalSups = supOn ? supQty : 0;
    const totalPeople = totalTechs + totalHelpers + totalSups;

    const weeklyTechSub = totalTechs * techPay;
    const weeklyHelpSub = totalHelpers * helpPay;
    const weeklySupSub = totalSups * supPay;
    const weeklyPayrollTotal = weeklyTechSub + weeklyHelpSub + weeklySupSub;
    const weeklyExtraTotal = crews * extraPerCrewWeek;
    const weeklyCrewTotal = weeklyPayrollTotal + weeklyExtraTotal;
    const dailyCrewCost = weeklyCrewTotal / daysWeek;

    const monthlyCrew400 = Math.round(weeklyCrewTotal * 4 * 100) / 100;
    const monthlyCrew433 = Math.round(weeklyCrewTotal * 4.3333 * 100) / 100;
    const monthlyFixed = is4Weeks ? monthlyCrew400 : monthlyCrew433;
    const monthlyAlt = is4Weeks ? monthlyCrew433 : monthlyCrew400;

    let targetRevenueIva = prod.avgMonthlyVentaIva;
    let currentProviderExpense = prod.avgMonthlyGasto;
    let sourceLabel = 'el promedio mensual del alcance elegido';

    if (revSource === 'CUSTOM') {
        targetRevenueIva = customRev;
        const realExpenseRatio = prod.totalVentaIva > 0 ? (prod.totalGasto / prod.totalVentaIva) : 0.65;
        currentProviderExpense = Math.round(targetRevenueIva * realExpenseRatio * 100) / 100;
        sourceLabel = 'esa meta mensual con tu proporción actual de proveedor';
    } else if (revSource.startsWith('MONTH:')) {
        const mKey = revSource.slice(6);
        const found = prod.months.find(m => m.key === mKey);
        if (found) {
            targetRevenueIva = found.ventaIva;
            currentProviderExpense = found.gasto;
            sourceLabel = found.label + ' (gasto real con proveedor)';
        }
    }

    const estimatedMaterials = Math.round((targetRevenueIva * (matPct / 100)) * 100) / 100;
    const totalProjectedMonthlyCost = Math.round((monthlyFixed + estimatedMaterials) * 100) / 100;
    const projectedProfit = Math.round((targetRevenueIva - totalProjectedMonthlyCost) * 100) / 100;
    const projectedMargin = targetRevenueIva > 0 ? Math.round((projectedProfit / targetRevenueIva) * 1000) / 10 : 0;

    const contributionRatio = Math.max(0.05, 1 - matPct / 100);
    const breakevenMonthly = Math.round(monthlyFixed / contributionRatio);
    const breakevenWeekly = Math.round(weeklyCrewTotal / contributionRatio);

    const currentProviderProfit = Math.round((targetRevenueIva - currentProviderExpense) * 100) / 100;
    const diffVsProvider = Math.round((projectedProfit - currentProviderProfit) * 100) / 100;

    return {
        scope, prod, crews, daysWeek, is4Weeks, monthFactor,
        techQty, techPay, helpQty, helpPay, supOn, supQty, supPay,
        totalTechs, totalHelpers, totalSups, totalPeople,
        weeklyTechSub, weeklyHelpSub, weeklySupSub,
        weeklyPayrollTotal, extraPerCrewWeek, weeklyExtraTotal, weeklyCrewTotal, dailyCrewCost,
        monthlyCrew400, monthlyCrew433, monthlyFixed, monthlyAlt,
        matPct, revSource, customRev, targetRevenueIva, currentProviderExpense, sourceLabel,
        estimatedMaterials, totalProjectedMonthlyCost, projectedProfit, projectedMargin,
        breakevenMonthly, breakevenWeekly, currentProviderProfit, diffVsProvider
    };
}

function renderProyeccionesView() {
    if (!document.getElementById('view-proyecciones')) return;
    loadCrewSimPrefs();
    syncProyRegionOptions();
    const scope = getProyScopeFilter();
    const prod = computeMonthlyProduction(scope);

    const badge = document.getElementById('proy-active-scope-badge');
    if (badge) badge.textContent = 'Alcance: ' + formatProyScopeLabel(scope);
    const resetBtn = document.getElementById('proy-scope-reset');
    if (resetBtn) resetBtn.classList.toggle('hidden', scope.region === 'ALL' && scope.size === 'ALL');

    document.getElementById('proy-kpi-count').textContent = prod.totalCount;
    document.getElementById('proy-kpi-venta').textContent = '$' + prod.totalVentaIva.toLocaleString('es-MX', { maximumFractionDigits: 0 });
    document.getElementById('proy-kpi-gasto').textContent = '$' + prod.totalGasto.toLocaleString('es-MX', { maximumFractionDigits: 0 });
    const utilKpi = document.getElementById('proy-kpi-util');
    utilKpi.textContent = '$' + prod.totalUtilidad.toLocaleString('es-MX', { maximumFractionDigits: 0 });
    utilKpi.style.color = prod.totalUtilidad >= 0 ? 'var(--green)' : 'var(--red)';
    document.getElementById('proy-kpi-avg').textContent = '$' + prod.avgMonthlyUtil.toLocaleString('es-MX', { maximumFractionDigits: 0 });

    const tbody = document.getElementById('tbody-proyecciones-mes');
    if (!prod.months.length) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--ink-3);padding:24px">No hay asignaciones terminadas en este filtro (${escapeText(formatProyScopeLabel(scope))}).</td></tr>`;
    } else {
        const maxRef = Math.max(1, ...prod.months.map(m => Math.max(m.ventaIva, m.gasto)));
        tbody.innerHTML = prod.months.map(m => {
            const margin = m.ventaIva > 0 ? Math.round((m.utilidad / m.ventaIva) * 1000) / 10 : 0;
            const utilPct = Math.min(100, Math.max(4, Math.round((Math.abs(m.utilidad) / maxRef) * 100)));
            const gastoPct = Math.min(100, Math.max(4, Math.round((m.gasto / maxRef) * 100)));
            return `
                <tr onclick="focusProyeccionMonth('${m.key}')" title="Clic para cargar ${escapeText(m.label)} en el simulador">
                    <td><b>${escapeText(m.label)}</b></td>
                    <td><span class="pill pill-blue">${m.count}</span></td>
                    <td><b>$${m.ventaIva.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b></td>
                    <td style="color:var(--red)">$${m.gasto.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td style="font-weight:700;color:${m.utilidad >= 0 ? 'var(--green)' : 'var(--red)'}">${m.utilidad >= 0 ? '+' : ''}$${m.utilidad.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td><span class="pill ${m.utilidad >= 0 ? 'pill-green' : 'pill-red'}">${margin}%</span></td>
                    <td>
                        <div class="proy-bars" title="Verde: utilidad · Rojo: gasto real">
                            <span class="pb-util ${m.utilidad >= 0 ? 'pos' : 'neg'}" style="width:${utilPct}%"></span>
                            <span class="pb-cost" style="width:${gastoPct}%"></span>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');
    }

    const revSel = document.getElementById('sim-rev-source');
    const prevVal = revSel.value || 'AVG';
    revSel.replaceChildren();
    revSel.add(new Option(`Promedio mensual del alcance ($${prod.avgMonthlyVentaIva.toLocaleString('es-MX', { maximumFractionDigits: 0 })} c/IVA)`, 'AVG'));
    prod.months.forEach(m => {
        revSel.add(new Option(`${m.label} — $${m.ventaIva.toLocaleString('es-MX', { maximumFractionDigits: 0 })} c/IVA (${m.count} obras)`, 'MONTH:' + m.key));
    });
    revSel.add(new Option('Meta manual de venta mensual c/IVA', 'CUSTOM'));
    if ([...revSel.options].some(o => o.value === prevVal)) revSel.value = prevVal;

    updateCrewSimulator(prod);
}

function updateCrewSimulator(prodData) {
    if (!document.getElementById('sim-crews')) return;
    const sim = readCrewSimMetrics(prodData);

    saveCrewSimPrefs({
        crews: sim.crews, days: sim.daysWeek, monthWeeks: sim.is4Weeks ? '4' : '4.3333',
        techQty: sim.techQty, techPay: sim.techPay,
        helpQty: sim.helpQty, helpPay: sim.helpPay,
        supOn: sim.supOn, supQty: sim.supQty, supPay: sim.supPay,
        extraWeek: sim.extraPerCrewWeek, matPct: sim.matPct, customRev: sim.customRev
    });

    document.getElementById('sim-tech-sub').textContent = '$' + Math.round(sim.weeklyTechSub).toLocaleString('es-MX');
    document.getElementById('sim-help-sub').textContent = '$' + Math.round(sim.weeklyHelpSub).toLocaleString('es-MX');
    document.getElementById('sim-sup-sub').textContent = sim.supOn ? ('$' + Math.round(sim.weeklySupSub).toLocaleString('es-MX')) : '$0';
    const supRow = document.getElementById('sim-sup-row');
    if (supRow) supRow.classList.toggle('is-off', !sim.supOn);

    document.getElementById('sim-total-people').textContent = `${sim.totalPeople} pers.`;
    document.getElementById('sim-custom-rev-wrap').classList.toggle('hidden', sim.revSource !== 'CUSTOM');

    document.getElementById('sim-out-weekly').textContent = '$' + Math.round(sim.weeklyCrewTotal).toLocaleString('es-MX') + ' / sem';
    document.getElementById('sim-out-weekly-sub').textContent = `Nómina $${Math.round(sim.weeklyPayrollTotal).toLocaleString('es-MX')} + Operación $${Math.round(sim.weeklyExtraTotal).toLocaleString('es-MX')} ($${Math.round(sim.dailyCrewCost).toLocaleString('es-MX')}/día)`;

    document.getElementById('sim-out-monthly-label').textContent = sim.is4Weeks ? 'Costo fijo mensual (4 sem)' : 'Costo fijo mensual (4.33 sem)';
    document.getElementById('sim-out-monthly-crew').textContent = '$' + Math.round(sim.monthlyFixed).toLocaleString('es-MX') + ' / mes';
    document.getElementById('sim-out-monthly-alt').textContent = sim.is4Weeks
        ? `Mes calendario (4.33 sem): $${Math.round(sim.monthlyAlt).toLocaleString('es-MX')}`
        : `4 semanas exactas: $${Math.round(sim.monthlyAlt).toLocaleString('es-MX')}`;

    document.getElementById('sim-out-monthly-total').textContent = '$' + Math.round(sim.totalProjectedMonthlyCost).toLocaleString('es-MX') + ' / mes';
    document.getElementById('sim-out-mat-sub').textContent = `Materiales (${sim.matPct}%): $${Math.round(sim.estimatedMaterials).toLocaleString('es-MX')}`;

    const profitEl = document.getElementById('sim-out-profit');
    profitEl.textContent = (sim.projectedProfit >= 0 ? '+' : '') + '$' + Math.round(sim.projectedProfit).toLocaleString('es-MX') + ' / mes';
    profitEl.style.color = sim.projectedProfit >= 0 ? 'var(--green)' : 'var(--red)';
    document.getElementById('sim-out-margin').textContent = `Sobre venta c/IVA de $${Math.round(sim.targetRevenueIva).toLocaleString('es-MX')} · Margen ${sim.projectedMargin}%`;

    const rolesSummary = [
        sim.totalTechs ? `${sim.totalTechs} técnico(s)` : '',
        sim.totalHelpers ? `${sim.totalHelpers} ayudante(s)` : '',
        sim.supOn ? `${sim.totalSups} supervisor(es)` : 'sin supervisor'
    ].filter(Boolean).join(', ');

    document.getElementById('sim-out-breakeven').innerHTML = `<b>Punto de equilibrio (${escapeText(rolesSummary)}):</b> Para cubrir el costo fijo mensual de <b>$${Math.round(sim.monthlyFixed).toLocaleString('es-MX')}</b> + ${sim.matPct}% de materiales sin perder dinero, necesitas terminar al menos <b>$${sim.breakevenMonthly.toLocaleString('es-MX')} c/IVA al mes</b> (aprox. <b>$${sim.breakevenWeekly.toLocaleString('es-MX')} c/IVA por semana</b>).`;

    const compareEl = document.getElementById('sim-out-compare');
    if (sim.targetRevenueIva <= 0) {
        compareEl.innerHTML = `<b>Comparativa:</b> Selecciona un estado/tamaño con obras terminadas o usa una meta manual para comparar contra proveedor externo.`;
    } else if (sim.diffVsProvider >= 0) {
        compareEl.innerHTML = `<b>Veredicto vs. Proveedor:</b> Frente a ${escapeText(sim.sourceLabel)} (utilidad real de <b>$${Math.round(sim.currentProviderProfit).toLocaleString('es-MX')}</b>), operar con tu cuadrilla propia te deja <b style="color:var(--green)">+$${Math.round(sim.diffVsProvider).toLocaleString('es-MX')} adicionales al mes</b>.`;
    } else {
        compareEl.innerHTML = `<b>Veredicto vs. Proveedor:</b> Frente a ${escapeText(sim.sourceLabel)} (utilidad real de <b>$${Math.round(sim.currentProviderProfit).toLocaleString('es-MX')}</b>), el costo fijo de esta estructura queda <b style="color:var(--red)">-$${Math.round(Math.abs(sim.diffVsProvider)).toLocaleString('es-MX')} por debajo</b> salvo que suba el volumen mensual o ajustes roles.`;
    }

    if (typeof renderProyeccionesExtra === 'function') renderProyeccionesExtra(sim.prod, sim);
}

function buildProposalSheetHTML() {
    const sim = readCrewSimMetrics();
    const prod = sim.prod;
    const scopeTxt = formatProyScopeLabel(sim.scope);
    const todayStr = TODAY.toLocaleDateString('es-MX', { day: '2-digit', month: 'long', year: 'numeric' });
    const weeksLabel = sim.is4Weeks ? '4 semanas comerciales' : '4.33 semanas (mes calendario)';

    const validMonths = prod.months.filter(m => m.key !== 'SIN-FECHA');
    let histProvGasto = 0, histCrewCosto = 0, histVenta = 0, monthsWon = 0;

    const monthRowsHtml = validMonths.map(m => {
        const matCost = Math.round(m.ventaIva * (sim.matPct / 100) * 100) / 100;
        const crewCost = Math.round((sim.monthlyFixed + matCost) * 100) / 100;
        const provUtil = m.utilidad;
        const crewUtil = Math.round((m.ventaIva - crewCost) * 100) / 100;
        const diff = Math.round((crewUtil - provUtil) * 100) / 100;
        histVenta += m.ventaIva;
        histProvGasto += m.gasto;
        histCrewCosto += crewCost;
        if (diff >= 0) monthsWon++;
        return `
            <tr>
                <td><b>${escapeText(m.label)}</b></td>
                <td>${m.count}</td>
                <td>$${Math.round(m.ventaIva).toLocaleString('es-MX')}</td>
                <td>$${Math.round(m.gasto).toLocaleString('es-MX')}</td>
                <td>${provUtil >= 0 ? '+' : '-'}$${Math.round(Math.abs(provUtil)).toLocaleString('es-MX')}</td>
                <td>$${Math.round(crewCost).toLocaleString('es-MX')}</td>
                <td style="font-weight:700">${crewUtil >= 0 ? '+' : '-'}$${Math.round(Math.abs(crewUtil)).toLocaleString('es-MX')}</td>
                <td style="font-weight:800;color:${diff >= 0 ? '#127A4D' : '#BE2E2E'}">${diff >= 0 ? '+' : '-'}$${Math.round(Math.abs(diff)).toLocaleString('es-MX')}</td>
            </tr>
        `;
    }).join('');

    const histProvUtil = histVenta - histProvGasto;
    const histCrewUtil = histVenta - histCrewCosto;
    const histDiffTotal = histCrewUtil - histProvUtil;

    return `
        <div class="prop-header">
            <div>
                <div class="prop-kicker">ITS MAID · Control de Asignaciones · BBVA</div>
                <h2>Propuesta Ejecutiva: Contratación de Cuadrilla Propia vs. Proveedor Externo</h2>
                <p>Alcance evaluado: <b>${escapeText(scopeTxt)}</b> · Fecha de emisión: <b>${escapeText(todayStr)}</b></p>
            </div>
            <div class="prop-badge-box">
                <span>Costo Fijo Mensual (${sim.is4Weeks ? '4 sem' : '4.33 sem'})</span>
                <strong>$${Math.round(sim.monthlyFixed).toLocaleString('es-MX')} MXN</strong>
                <small>$${Math.round(sim.weeklyCrewTotal).toLocaleString('es-MX')} / semana · ${sim.totalPeople} persona(s)</small>
            </div>
        </div>

        <div class="prop-kpis">
            <div class="prop-kpi">
                <span>Punto de equilibrio mensual</span>
                <b>$${sim.breakevenMonthly.toLocaleString('es-MX')} c/IVA</b>
                <small>~$${sim.breakevenWeekly.toLocaleString('es-MX')} c/IVA por semana (incl. ${sim.matPct}% mat.)</small>
            </div>
            <div class="prop-kpi">
                <span>Utilidad prom. actual (Proveedor)</span>
                <b>${sim.currentProviderProfit >= 0 ? '+' : '-'}$${Math.round(Math.abs(sim.currentProviderProfit)).toLocaleString('es-MX')} / mes</b>
                <small>Sobre ${escapeText(sim.sourceLabel)}</small>
            </div>
            <div class="prop-kpi">
                <span>Utilidad proyectada (Cuadrilla)</span>
                <b style="color:${sim.projectedProfit >= 0 ? '#127A4D' : '#BE2E2E'}">${sim.projectedProfit >= 0 ? '+' : '-'}$${Math.round(Math.abs(sim.projectedProfit)).toLocaleString('es-MX')} / mes</b>
                <small>Margen estimado: ${sim.projectedMargin}% c/IVA</small>
            </div>
            <div class="prop-kpi ${sim.diffVsProvider >= 0 ? 'pos' : 'neg'}">
                <span>Diferencia mensual estimada</span>
                <b>${sim.diffVsProvider >= 0 ? '+' : '-'}$${Math.round(Math.abs(sim.diffVsProvider)).toLocaleString('es-MX')} / mes</b>
                <small>${sim.diffVsProvider >= 0 ? 'Ahorro / mayor utilidad con cuadrilla' : 'Sobrecosto fijo frente al volumen actual'}</small>
            </div>
        </div>

        <div class="prop-two-cols">
            <div class="prop-sec">
                <h4>1. Estructura Propuesta del Equipo (${sim.crews} ${sim.crews === 1 ? 'cuadrilla' : 'cuadrillas'} · ${sim.daysWeek} días/sem)</h4>
                <table class="prop-tbl">
                    <thead>
                        <tr><th>Concepto / Rol</th><th>Cant.</th><th>Costo Semanal</th><th>Costo Mensual (${sim.is4Weeks ? '4 sem' : '4.33 sem'})</th></tr>
                    </thead>
                    <tbody>
                        <tr>
                            <td><b>Técnico todólogo</b> ($${Math.round(sim.techPay).toLocaleString('es-MX')}/sem c/u)</td>
                            <td>${sim.totalTechs}</td>
                            <td>$${Math.round(sim.weeklyTechSub).toLocaleString('es-MX')}</td>
                            <td>$${Math.round(sim.weeklyTechSub * sim.monthFactor).toLocaleString('es-MX')}</td>
                        </tr>
                        <tr>
                            <td><b>Ayudante general</b> ($${Math.round(sim.helpPay).toLocaleString('es-MX')}/sem c/u)</td>
                            <td>${sim.totalHelpers}</td>
                            <td>$${Math.round(sim.weeklyHelpSub).toLocaleString('es-MX')}</td>
                            <td>$${Math.round(sim.weeklyHelpSub * sim.monthFactor).toLocaleString('es-MX')}</td>
                        </tr>
                        <tr>
                            <td><b>Supervisor local</b> (${sim.supOn ? '$' + Math.round(sim.supPay).toLocaleString('es-MX') + '/sem' : 'No incluido en esta etapa'})</td>
                            <td>${sim.totalSups}</td>
                            <td>$${Math.round(sim.weeklySupSub).toLocaleString('es-MX')}</td>
                            <td>$${Math.round(sim.weeklySupSub * sim.monthFactor).toLocaleString('es-MX')}</td>
                        </tr>
                        <tr>
                            <td><b>Gasolina, traslados y herramienta</b></td>
                            <td>${sim.crews} cuad.</td>
                            <td>$${Math.round(sim.weeklyExtraTotal).toLocaleString('es-MX')}</td>
                            <td>$${Math.round(sim.weeklyExtraTotal * sim.monthFactor).toLocaleString('es-MX')}</td>
                        </tr>
                    </tbody>
                    <tfoot>
                        <tr>
                            <td><b>TOTAL COSTO FIJO OPERATIVO</b></td>
                            <td><b>${sim.totalPeople} pers.</b></td>
                            <td><b>$${Math.round(sim.weeklyCrewTotal).toLocaleString('es-MX')} / sem</b></td>
                            <td><b>$${Math.round(sim.monthlyFixed).toLocaleString('es-MX')} / mes</b></td>
                        </tr>
                    </tfoot>
                </table>
                <p class="prop-note">Base mensual calculada a ${weeksLabel} (referencia alternativa: $${Math.round(sim.monthlyAlt).toLocaleString('es-MX')} MXN en ${sim.is4Weeks ? '4.33 semanas' : '4 semanas'}). Materiales directos estimados aparte al <b>${sim.matPct}%</b> sobre la Venta con IVA.</p>
            </div>

            <div class="prop-sec">
                <h4>2. Justificación Operativa y Financiera</h4>
                <ul class="prop-bullets">
                    <li><b>Control de visitas y tiempos muertos:</b> Con personal propio ($${Math.round(sim.dailyCrewCost).toLocaleString('es-MX')}/día por equipo completo), las visitas administrativas, levantamientos, esperas en sucursal y afinaciones de detalles se absorben dentro de la misma jornada sin cargos extraordinarios por vuelta.</li>
                    <li><b>Eliminación de sobrecostos de subcontratación:</b> Evita facturas infladas de proveedores en adecuaciones rápidas o trabajos de 1 a 3 días donde la mano de obra real y materiales representan una fracción del cobro externo.</li>
                    <li><b>Resultado en historial real (${validMonths.length} meses con obra terminada):</b> En este alcance, la cuadrilla habría resultado más rentable en <b>${monthsWon} de ${validMonths.length} meses</b>, con un balance acumulado de <b style="color:${histDiffTotal >= 0 ? '#127A4D' : '#BE2E2E'}">${histDiffTotal >= 0 ? '+' : '-'}$${Math.round(Math.abs(histDiffTotal)).toLocaleString('es-MX')} MXN</b> frente al esquema con proveedor.</li>
                </ul>
            </div>
        </div>

        <div class="prop-sec">
            <h4>3. Comparativa Histórica Mes a Mes (Datos Reales Terminados · ${escapeText(scopeTxt)})</h4>
            ${validMonths.length ? `
            <table class="prop-tbl">
                <thead>
                    <tr>
                        <th>Mes</th>
                        <th>Obras</th>
                        <th>Venta c/IVA</th>
                        <th>Gasto Proveedor</th>
                        <th>Utilidad Proveedor</th>
                        <th>Costo Cuadrilla + ${sim.matPct}% Mat.</th>
                        <th>Utilidad Cuadrilla</th>
                        <th>Diferencia</th>
                    </tr>
                </thead>
                <tbody>${monthRowsHtml}</tbody>
                <tfoot>
                    <tr>
                        <td><b>ACUMULADO (${validMonths.length} meses)</b></td>
                        <td><b>${prod.totalCount}</b></td>
                        <td><b>$${Math.round(histVenta).toLocaleString('es-MX')}</b></td>
                        <td><b>$${Math.round(histProvGasto).toLocaleString('es-MX')}</b></td>
                        <td><b>${histProvUtil >= 0 ? '+' : '-'}$${Math.round(Math.abs(histProvUtil)).toLocaleString('es-MX')}</b></td>
                        <td><b>$${Math.round(histCrewCosto).toLocaleString('es-MX')}</b></td>
                        <td><b>${histCrewUtil >= 0 ? '+' : '-'}$${Math.round(Math.abs(histCrewUtil)).toLocaleString('es-MX')}</b></td>
                        <td style="color:${histDiffTotal >= 0 ? '#127A4D' : '#BE2E2E'}"><b>${histDiffTotal >= 0 ? '+' : '-'}$${Math.round(Math.abs(histDiffTotal)).toLocaleString('es-MX')}</b></td>
                    </tr>
                </tfoot>
            </table>` : `<p class="prop-note">No hay meses con obras terminadas en el filtro seleccionado para mostrar el comparativo histórico.</p>`}
        </div>

        ${(() => {
            const srv = typeof getSelectedServicesProposalData === 'function' ? getSelectedServicesProposalData(sim) : null;
            if (!srv || !srv.selectedRows || !srv.selectedRows.length) return '';
            const srvRows = srv.selectedRows.map(r => `
                <tr>
                    <td><b>${escapeText(r.sucursal)}</b> <small>(CR ${escapeText(r.cr)})</small></td>
                    <td>$${Math.round(r.ventaIva).toLocaleString('es-MX')}</td>
                    <td>$${Math.round(r.provGasto).toLocaleString('es-MX')}</td>
                    <td>${r.days} d ($${Math.round(r.labor).toLocaleString('es-MX')})</td>
                    <td>$${Math.round(r.mat + r.extra).toLocaleString('es-MX')}</td>
                    <td><b>$${Math.round(r.crewCost).toLocaleString('es-MX')}</b></td>
                    <td style="font-weight:800;color:${r.saving >= 0 ? '#127A4D' : '#BE2E2E'}">${r.saving >= 0 ? '+' : '-'}$${Math.round(Math.abs(r.saving)).toLocaleString('es-MX')}</td>
                </tr>
            `).join('');
            return `
            <div class="prop-sec" style="margin-top:16px">
                <h4>4. Casos Puntuales Evaluados por Servicio Individual (Mano de Obra por Días + Material Aproximado)</h4>
                <table class="prop-tbl">
                    <thead>
                        <tr>
                            <th>Servicio / Sucursal</th>
                            <th>Venta c/IVA</th>
                            <th>Gasto Proveedor</th>
                            <th>Días Cuadrilla</th>
                            <th>Material + Extra Aprox.</th>
                            <th>Costo Total Cuadrilla</th>
                            <th>Ahorro en Ticket</th>
                        </tr>
                    </thead>
                    <tbody>${srvRows}</tbody>
                    <tfoot>
                        <tr>
                            <td><b>TOTAL (${srv.selCount} servicios seleccionados)</b></td>
                            <td><b>$${Math.round(srv.totVenta).toLocaleString('es-MX')}</b></td>
                            <td><b>$${Math.round(srv.totProvGasto).toLocaleString('es-MX')}</b></td>
                            <td><b>${srv.totDays} d ($${Math.round(srv.totCrewLabor).toLocaleString('es-MX')})</b></td>
                            <td><b>$${Math.round(srv.totMat + srv.totExtra).toLocaleString('es-MX')}</b></td>
                            <td><b>$${Math.round(srv.totCrewCost).toLocaleString('es-MX')}</b></td>
                            <td style="color:${srv.totSaving >= 0 ? '#127A4D' : '#BE2E2E'}"><b>${srv.totSaving >= 0 ? '+' : '-'}$${Math.round(Math.abs(srv.totSaving)).toLocaleString('es-MX')}</b></td>
                        </tr>
                    </tfoot>
                </table>
            </div>`;
        })()}
    `;
}

function openProposalModal() {
    if (typeof can === 'function' && !can('finance.view')) return permissionDenied();
    const sheet = document.getElementById('proposal-sheet');
    const modal = document.getElementById('proposalModal');
    if (!sheet || !modal) return;
    sheet.innerHTML = buildProposalSheetHTML();
    modal.classList.add('open');
}

function closeProposalModal() {
    document.getElementById('proposalModal')?.classList.remove('open');
}

function printProposalSheet() {
    const sheet = document.getElementById('proposal-sheet');
    if (sheet && !sheet.innerHTML.trim()) sheet.innerHTML = buildProposalSheetHTML();
    window.print();
}

function statusClass(st) {
    const map = {
        'Por certificar': 's-cert',
        'Esperando VoBo': 's-wait',
        'Por programar': 's-prog',
        'En obra': 's-work',
        'En cierre': 's-close',
        'Por cobrar': 's-cobro',
        'Pagada': 's-done',
        'En pausa': 's-pause',
        'Cancelada': 's-cancel',
        'Desestimada': 's-cancel'
    };
    return map[st] || 's-pause';
}

function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

function renderAll() {
    renderTabs();
    const prod = computeMonthlyProduction();
    const monthByKey = new Map(prod.months.map(m => [m.key, m]));
    renderGanttMonthlyStrip(prod);
    const list = getFilteredUdas();
    computeRange(list);
    const totalDays = Math.ceil((GANTT_END - GANTT_START) / 86400000);
    const totalWidth = totalDays * dayWidth;

    // 1. Cabecera del Gantt (meses y días)
    const headerInner = document.getElementById('gantt-header-inner');
    headerInner.style.width = `${totalWidth}px`;
    let monthsHtml = '';
    let daysHtml = '';
    let curDate = new Date(GANTT_START);

    for (let i = 0; i < totalDays; i++) {
        const left = i * dayWidth;
        const dayNum = curDate.getDate();
        const isFirstOfMonth = dayNum === 1 || i === 0;
        const isMonday = curDate.getDay() === 1;
        const isToday = curDate.getTime() === TODAY.getTime();

        const daysLeftInMonth = new Date(curDate.getFullYear(), curDate.getMonth() + 1, 0).getDate() - dayNum + 1;
        if (isFirstOfMonth && (dayNum === 1 || daysLeftInMonth * dayWidth >= 70)) {
            const monthLabel = capitalize(curDate.toLocaleDateString('es-MX', { month: 'short', year: 'numeric' }).replace(/\./g, ''));
            const ymKey = `${curDate.getFullYear()}-${String(curDate.getMonth() + 1).padStart(2, '0')}`;
            const mInfo = monthByKey.get(ymKey);
            let utilBadge = '';
            if (mInfo && mInfo.count > 0 && daysLeftInMonth * dayWidth >= 125) {
                const tip = `${monthLabel} · ${mInfo.count} terminada(s) · Venta c/IVA: $${mInfo.ventaIva.toLocaleString('es-MX',{maximumFractionDigits:0})} · Gasto: $${mInfo.gasto.toLocaleString('es-MX',{maximumFractionDigits:0})} · Utilidad c/IVA: $${mInfo.utilidad.toLocaleString('es-MX',{maximumFractionDigits:0})}`;
                utilBadge = `<span class="mo-util ${mInfo.utilidad >= 0 ? 'pos' : 'neg'}" title="${escapeText(tip)}">${mInfo.utilidad >= 0 ? '+' : ''}${compactMoney(mInfo.utilidad)}</span>`;
            }
            monthsHtml += `<div class="mo" style="left:${left}px">${monthLabel}${utilBadge}</div>`;
        }
        if (dayWidth >= 40 || (isMonday && dayWidth >= 11) || isToday) {
            daysHtml += `<div class="dy${isMonday ? ' mon' : ''}${isToday ? ' today' : ''}" style="left:${left}px; width:${dayWidth}px" ${isToday ? 'title="Hoy"' : ''}><span>${dayNum}</span></div>`;
        }
        curDate.setDate(curDate.getDate() + 1);
    }
    headerInner.innerHTML = monthsHtml + daysHtml;

    // 2. Filas izquierdas y barras derechas
    const leftContainer = document.getElementById('left-list');
    const rightContainer = document.getElementById('gantt-body-inner');
    rightContainer.style.width = `${totalWidth}px`;

    // Cuadrícula semanal: fines de semana sombreados + línea en cada lunes
    const dow0 = GANTT_START.getDay();
    const satStart = ((6 - dow0) + 7) % 7;
    const wkS = satStart * dayWidth;
    const wkE = (satStart + 2) * dayWidth;
    const shade = 'rgba(11,31,58,.03)';
    const rule = 'rgba(11,31,58,.08)';
    rightContainer.style.backgroundImage = dayWidth < 9 ? 'none' :
        `linear-gradient(to right, transparent 0, transparent ${wkS}px, ${shade} ${wkS}px, ${shade} ${wkE}px, ${rule} ${wkE}px, ${rule} ${wkE + 1}px, transparent ${wkE + 1}px)`;
    rightContainer.style.backgroundSize = `${7 * dayWidth}px 100%`;

    let leftHtml = '';
    let rightHtml = '';

    const todayOffset = Math.floor((TODAY - GANTT_START) / 86400000) * dayWidth + dayWidth / 2;
    rightHtml += `<div class="today-line" style="left:${todayOffset}px"></div>`;

    if (list.length === 0) {
        leftHtml = `<div class="empty">Ninguna asignación coincide con los filtros.</div>`;
    }

    list.forEach(u => {
        const isExp = !!expandedRows[u.uda];
        const info = computePhases(u);
        const expProg = (typeof window.getExpedienteProgressForUda === 'function')
            ? window.getExpedienteProgressForUda(u)
            : { states: [u.vobo, u.accesos, u.cert, u.caratula, u.actaIni, u.actaEnt, u.ppt].map(f => f ? 'on' : ''), count: [u.vobo, u.accesos, u.cert, u.caratula, u.actaIni, u.actaEnt, u.ppt].filter(Boolean).length, total: 7 };
        const docStates = expProg.states;
        const docsCount = expProg.count;
        const docsTotal = expProg.total;
        const isDim = ESTATUS_CANCEL.includes(u.estatus);
        const uiPhases = info.phases.filter(p => !String(p.cls || '').startsWith('p-pay'));
        const stLabel = displayStatus(u.estatus);

        const shortNote = compactStatusNote(u, info);
        const stateStr = DocTools.stateName(u.region) || '';
        const encFirst = u.encargado ? u.encargado.trim().split(/\s+/)[0] : '';
        const metaSub = [stateStr, encFirst].filter(Boolean).join(' · ');
        const badgeHtml = compactCertBadge(u);

        leftHtml += `
            <div class="grp${isDim ? ' dim' : ''}">
                <div class="row${udas[selectedUdaIndex]?.uda===u.uda?' is-selected':''}" data-uda="${escapeText(u.uda)}" role="button" tabindex="0" onclick="openDrawer(${u._idx})" title="${escapeText(u.sucursal)} · ${escapeText(u.uda)}">
                    <button class="tog" onclick="event.stopPropagation(); toggleExpand('${u.uda}')" aria-label="Desplegar fases">
                        <i class="fa-solid ${isExp ? 'fa-chevron-down' : 'fa-chevron-right'}"></i>
                    </button>
                    <div class="name">
                        <div class="t">${escapeText(u.sucursal)}</div>
                        <div class="u-line">${metaSub ? `<span class="u">${escapeText(metaSub)}</span>` : ''}${badgeHtml}</div>
                    </div>
                    <div class="st ${statusClass(u.estatus)}" title="${escapeText(stLabel)}${info.note ? ' · ' + info.note : ''}">
                        <div class="l"><i></i><span>${escapeText(stLabel)}</span></div>
                        ${shortNote ? `<div class="note ${info.tone}">${escapeText(shortNote)}</div>` : ''}
                    </div>
                    <div class="docs" title="Documentos cumplidos: ${docsCount}/${docsTotal}">
                        <div class="ticks">${docStates.map(s => `<i class="${s}"></i>`).join('')}</div>
                    </div>
                </div>
                ${isExp ? uiPhases.map(p => `
                    <div class="sub${p.pending ? ' pend' : ''}">
                        <div class="n"><b class="${p.cls}"></b><span title="${p.name}">${p.name}</span></div>
                        <em>${p.status}</em>
                    </div>
                `).join('') + `<div class="mob-card-tl" onclick="openDrawer(${u._idx})">${buildUdaTimelineMarkup(u).html}</div>` : ''}
            </div>
        `;

        const rawStart = Math.floor((info.overallStart - GANTT_START) / 86400000) * dayWidth;
        const durationDays = Math.max(3, Math.ceil((info.overallEnd - info.overallStart) / 86400000));
        const rawEnd = rawStart + durationDays * dayWidth;
        const startPx = Math.max(0, rawStart);
        const widthPx = Math.min(totalWidth, rawEnd) - startPx;
        const clip = (rawStart < 0 ? ' cl-l' : '') + (rawEnd > totalWidth ? ' cl-r' : '');
        const dateTxt = `${formatShort(u.fAsig)} – ${fmtD(info.overallEnd)}`;

        let mainBar = 'm-work';
        if (ESTATUS_DONE.includes(u.estatus)) mainBar = 'm-done';
        else if (isDim) mainBar = 'm-cancel';
        else if (u.estatus === 'En pausa' || u.estatus === 'Pausado') mainBar = 'm-pause';
        else if (info.isLate) mainBar = 'm-late';
        else if (u.estatus === 'Por certificar') mainBar = 'm-cert';

        let barHtml;
        if (widthPx <= 0) {
            // Fuera de la ventana visible: solo una pista en el borde
            barHtml = rawEnd <= 0
                ? `<div class="lbl" style="left:8px"><span class="bd">◀ ${escapeText(u.sucursal)} · terminó ${fmtD(info.overallEnd)}</span></div>`
                : `<div class="lbl" style="right:8px"><span class="bd">${escapeText(u.sucursal)} · inicia ${fmtD(info.overallStart)} ▶</span></div>`;
        } else if (widthPx >= 260) {
            barHtml = `<div class="bar-m ${mainBar}${clip}" onclick="openDrawer(${u._idx})" style="left:${startPx}px; width:${widthPx}px">
                   <span class="bt">${escapeText(u.sucursal)} · ${escapeText(u.desc)}</span><span class="bd">${dateTxt}</span>
               </div>`;
        } else {
            const availR = totalWidth - (startPx + widthPx + 8) - 4;
            const availL = startPx - 12;
            const labelRight = availR >= 240 || availR >= availL;
            const pos = labelRight
                ? `left:${startPx + widthPx + 8}px;max-width:${Math.max(60, availR)}px`
                : `right:${totalWidth - startPx + 8}px;max-width:${Math.max(60, availL)}px`;
            barHtml = `<div class="bar-m ${mainBar}${clip}" onclick="openDrawer(${u._idx})" style="left:${startPx}px; width:${widthPx}px"></div>
               <div class="lbl" style="${pos}"><b>${escapeText(u.sucursal)}</b><span>${escapeText(u.desc)}</span><span class="bd">${dateTxt}</span></div>`;
        }

        rightHtml += `
            <div class="grp${isDim ? ' dim' : ''}">
                <div class="g-row${udas[selectedUdaIndex]?.uda===u.uda?' is-selected':''}" data-uda="${escapeText(u.uda)}">${barHtml}${visitDots(u, 15, 6.5, totalWidth)}</div>
                ${isExp ? uiPhases.map(p => {
                    if (!p.start) return `<div class="g-sub"></div>`;
                    const rS = Math.floor((p.start - GANTT_START) / 86400000) * dayWidth;
                    const rE = rS + Math.max(2, Math.ceil((p.end - p.start) / 86400000)) * dayWidth;
                    const pStart = Math.max(0, rS);
                    const pWidth = Math.min(totalWidth, rE) - pStart;
                    if (pWidth <= 0) return `<div class="g-sub"></div>`;
                    const aR = totalWidth - (pStart + pWidth + 8) - 4;
                    const aL = pStart - 12;
                    const lblRight = aR >= 200 || aR >= aL;
                    const lblPos = lblRight
                        ? `left:${pStart + pWidth + 8}px;max-width:${Math.max(50, aR)}px`
                        : `right:${totalWidth - pStart + 8}px;max-width:${Math.max(50, aL)}px`;
                    return `
                    <div class="g-sub">
                        <div class="bar-p ${p.cls}" onclick="openDrawer(${u._idx})" style="left:${pStart}px; width:${pWidth}px" title="${p.name}"></div>
                        ${p.cls === 'p-wait' ? visitDots(u, 17, 5.5, totalWidth) : ''}
                        <div class="lbl-p" style="${lblPos}">${p.status}</div>
                    </div>`;
                }).join('') : ''}
            </div>
        `;
    });

    leftContainer.innerHTML = leftHtml;
    rightContainer.innerHTML = rightHtml;
}

// ============================================================================
// 5. INTERACCIÓN
// ============================================================================
let isSyncingLeft = false;
let isSyncingRight = false;

function syncScroll(source) {
    const left = document.getElementById('left-list');
    const right = document.getElementById('right-gantt');
    const header = document.getElementById('gantt-header');

    if (source === 'right') {
        header.scrollLeft = right.scrollLeft;
        if (!isSyncingLeft) {
            isSyncingRight = true;
            left.scrollTop = right.scrollTop;
        }
        isSyncingLeft = false;
    } else {
        if (!isSyncingRight) {
            isSyncingLeft = true;
            right.scrollTop = left.scrollTop;
        }
        isSyncingRight = false;
    }
}

function toggleExpand(udaCode) {
    expandedRows[udaCode] = !expandedRows[udaCode];
    renderAll();
}

function expandAllRows(state) {
    udas.forEach(u => expandedRows[u.uda] = state);
    renderAll();
}

// ---- Visitas previas a la obra (puntitos en el Gantt) ----
let drawerVisitas = [];
function escAttr(t) { return String(t || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }

function visitDots(u, cy, r, W) {
    return parseRealVisitas(u).map(v => {
        const d = parseDate(v.f);
        if (!d) return '';
        const x = Math.floor((d - GANTT_START) / 86400000) * dayWidth + dayWidth / 2;
        if (x < 0 || x > W) return '';
        const hTxt = v.h ? (' · ' + escAttr(v.h)) : '';
        return `<div class="vdot" style="left:${x - r}px;top:${cy - r}px;width:${2 * r}px;height:${2 * r}px" title="Visita ${fmtD(d)}${hTxt}${v.n ? ' · ' + escAttr(v.n) : ''}" onclick="event.stopPropagation();openDrawer(${u._idx})"></div>`;
    }).join('');
}

function renderVisitasEditor() {
    const el = document.getElementById('visitas-list');
    if (!drawerVisitas.length) { el.innerHTML = '<p class="note" style="margin:0 0 10px">Aún no hay visitas registradas.</p>'; return; }
    el.innerHTML = drawerVisitas.map((v, i) => `
        <div class="vis-row">
            <input type="date" value="${escAttr(v.f)}" onchange="drawerVisitas[${i}].f=this.value" aria-label="Fecha de la visita">
            <input type="time" value="${escAttr(v.h || '')}" onchange="drawerVisitas[${i}].h=this.value" aria-label="Hora de la visita" title="Hora de la visita (opcional)">
            <input type="text" value="${escAttr(v.n)}" oninput="drawerVisitas[${i}].n=this.value" aria-label="Nota de la visita">
            <button type="button" class="x" onclick="removeVisita(${i})" aria-label="Quitar visita"><i class="fa-solid fa-xmark"></i></button>
        </div>`).join('');
}
function addVisita() { drawerVisitas.push({ f: formatDateISO(TODAY), h: '', n: '' }); renderVisitasEditor(); }
function removeVisita(i) { drawerVisitas.splice(i, 1); renderVisitasEditor(); }

// Rango del calendario: se ajusta a las asignaciones visibles (sin meses vacíos)
function computeRange(list) {
    const rg = document.getElementById('right-gantt');
    const W = Math.max(300, (rg.clientWidth || 900) - 14);
    let s0, e0;
    if (zoomMode === 'win') {
        s0 = addDays(ganttWindowAnchor || TODAY, -30); e0 = addDays(ganttWindowAnchor || TODAY, 60);
    } else {
        const src = list.length ? list : udas;
        s0 = TODAY; e0 = TODAY;
        src.forEach(u => {
            const i = computePhases(u);
            if (i.overallStart < s0) s0 = i.overallStart;
            if (i.overallEnd > e0) e0 = i.overallEnd;
        });
        s0 = addDays(s0, -3); e0 = addDays(e0, 10);
    }
    GANTT_START = s0; GANTT_END = e0;
    const days = Math.max(14, Math.ceil((e0 - s0) / 86400000));
    if (zoomMode === 'fit' || zoomMode === 'win') dayWidth = W / days;
    else dayWidth = zoomMode === 'wide' ? 42 : 28;
    rg.classList.toggle('pan', !(zoomMode === 'fit' || zoomMode === 'win'));
}

function centerCalendarOnUda(code){
    if(document.getElementById('view-gantt').classList.contains('hidden'))return;
    const u=udas.find(row=>row.uda===code);if(!u)return;
    const info=computePhases(u),mid=new Date((info.overallStart.getTime()+info.overallEnd.getTime())/2);
    if(zoomMode==='win'){ganttWindowAnchor=mid;renderAll();}
    const right=document.getElementById('right-gantt'),left=document.getElementById('left-list'),drawer=document.getElementById('drawer');
    const rect=right.getBoundingClientRect(),visibleEnd=drawer.classList.contains('open')?Math.min(rect.right,window.innerWidth-drawer.offsetWidth):rect.right;
    const available=visibleEnd-rect.left,visibleWidth=available>=80?available:right.clientWidth;
    // Match the bar's day rounding (including DST and its minimum width).
    const midpoint=(Math.floor((info.overallStart-GANTT_START)/86400000)+Math.max(3,Math.ceil((info.overallEnd-info.overallStart)/86400000))/2)*dayWidth;
    right.scrollLeft=Math.max(0,Math.min(right.scrollWidth-right.clientWidth,midpoint-visibleWidth/2));
    let selected;
    for(const row of document.querySelectorAll('#left-list .row[data-uda],#gantt-body-inner .g-row[data-uda]')){const match=row.dataset.uda===code;row.classList.toggle('is-selected',match);if(match&&row.closest('#left-list'))selected=row;}
    if(selected){const rowTop=selected.getBoundingClientRect().top-left.getBoundingClientRect().top+left.scrollTop;right.scrollTop=Math.max(0,rowTop-(left.clientHeight-selected.offsetHeight)/2);}
    syncScroll('right');
}

function scrollToToday() {
    if(ganttWindowAnchor){ganttWindowAnchor=null;if(zoomMode==='win')renderAll();}
    const rg = document.getElementById('right-gantt');
    if (zoomMode === 'fit' || zoomMode === 'win') { rg.scrollLeft = 0; return; }
    const todayPx = Math.floor((TODAY - GANTT_START) / 86400000) * dayWidth;
    rg.scrollLeft = Math.max(0, todayPx - rg.clientWidth * 0.6);
}

function setZoom(m) {
    ganttWindowAnchor=null;zoomMode = m;
    ['Fit:fit', 'Win:win', 'Normal:normal', 'Wide:wide'].forEach(x => {
        const [id, key] = x.split(':');
        document.getElementById('zoom' + id).classList.toggle('on', key === m);
    });
    renderAll();
    scrollToToday();
}

window.addEventListener('resize', () => {
    if ((zoomMode === 'fit' || zoomMode === 'win') && !document.getElementById('view-gantt').classList.contains('hidden')) renderAll();
});

// Arrastrar para desplazarse (zoom Normal / Detalle)
(function () {
    const rg = document.getElementById('right-gantt');
    let down = false, moved = false, sx = 0, sl = 0;
    rg.addEventListener('mousedown', e => { down = true; moved = false; sx = e.clientX; sl = rg.scrollLeft; });
    window.addEventListener('mousemove', e => {
        if (!down) return;
        const dx = e.clientX - sx;
        if (Math.abs(dx) > 4) { moved = true; rg.classList.add('panning'); }
        if (moved) rg.scrollLeft = sl - dx;
    });
    window.addEventListener('mouseup', () => { down = false; rg.classList.remove('panning'); });
    rg.addEventListener('click', e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
})();

function updateGlobalSLAs() {
    const c = parseInt(document.getElementById('globalSlaCert').value) || 7;
    const e = parseInt(document.getElementById('globalSlaExec').value) || 15;
    const p = parseInt(document.getElementById('globalSlaPay').value) || 120;
    if (c < 1 || c > 60 || e < 1 || e > 90 || p < 1 || p > 365) return alert('Revisa los plazos: certificación 1–60 días, obra 1–90 y pago 1–365.');
    udas.forEach(u => {
        if(u.slaCert!==0)u.slaCert = c;
        if(u.slaExec!==0)u.slaExec = e;
        if(u.slaPay!==0)u.slaPay = p;
    });
    saveData();
    renderAll();
}

function toggleAlcances() {
    const on = document.getElementById('edit-alcances').checked;
    document.getElementById('wrap-cot').classList.toggle('hidden', !on);
}


// ---- Panel lateral acoplado de Línea de Tiempo Cronológica (siempre visible en PC por defecto) ----
let drawerTimelineCollapsed = false;

let mobTimelineOpen = true;

function syncDrawerTimelineLayout() {
    const drawer = document.getElementById('drawer');
    const panel = document.getElementById('uda-timeline-panel');
    const mobBox = document.getElementById('mob-uda-timeline');
    const btn = document.getElementById('btn-drawer-timeline');
    if (!drawer || !panel) return;
    const isPhotoViewerOpen = drawer.classList.contains('has-photo-viewer');
    const isDesktop = window.innerWidth > 960;
    const shouldShowSide = selectedUdaIndex !== null && !isPhotoViewerOpen && isDesktop && !drawerTimelineCollapsed;
    panel.classList.toggle('hidden', !shouldShowSide);
    drawer.classList.toggle('has-timeline', shouldShowSide);

    if (mobBox) {
        const showMobStrip = selectedUdaIndex !== null && !isDesktop;
        mobBox.classList.toggle('hidden', !showMobStrip);
        mobBox.classList.toggle('is-open', mobTimelineOpen);
    }
    if (btn) btn.setAttribute('aria-pressed', String(isDesktop ? shouldShowSide : mobTimelineOpen));
}

function toggleDrawerTimeline(fromHeaderBtn) {
    if (window.innerWidth > 960) {
        drawerTimelineCollapsed = !drawerTimelineCollapsed;
    } else {
        const fechasPane = document.getElementById('tab-fechas');
        const onOtherTab = fechasPane && fechasPane.classList.contains('hidden');
        if (fromHeaderBtn && onOtherTab) {
            switchDrawerTab('tab-fechas');
            mobTimelineOpen = true;
        } else {
            mobTimelineOpen = !mobTimelineOpen;
        }
        syncDrawerTimelineLayout();
        const mobBox = document.getElementById('mob-uda-timeline');
        if (mobBox && mobTimelineOpen) {
            requestAnimationFrame(() => mobBox.scrollIntoView({ behavior: 'smooth', block: 'start' }));
        }
        return;
    }
    syncDrawerTimelineLayout();
}

function buildUdaTimelineMarkup(u, overrideComment) {
    if (!u) return { html: '<div class="uda-tl-empty">Sin fechas registradas aún.</div>', milestoneCount: 0, hasBitacora: false };
    const sMeta = getUdaScheduleMeta(u);
    const realVis = parseRealVisitas(u);
    const items = [];
    const todayISO = formatDateISO(TODAY);

    const fmtT = hhmm => {
        if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return '';
        return `${hhmm} hrs`;
    };

    if (u.fAsig) items.push({ date: u.fAsig, sort: u.fAsig + ' 00:00', label: 'Llegada del correo', sub: '', tone: 'done' });

    if (sMeta.certReagenda && !u.fCert) {
        items.push({
            date: u.fCertProg || todayISO,
            sort: (u.fCertProg || todayISO) + ' 08:00',
            label: 'Esperando reagendación',
            sub: sMeta.certMotivo || 'Certificación por reagendar',
            tone: 'warn',
            dateText: 'Por reagendar'
        });
    } else if (u.fCertProg) {
        const certDone = !!u.fVisitaCert || !!u.fCert;
        const late = !certDone && u.fCertProg < todayISO;
        items.push({
            date: u.fCertProg,
            sort: u.fCertProg + ' ' + (sMeta.hCertProg || '09:00'),
            label: 'Certificación programada',
            sub: fmtT(sMeta.hCertProg),
            tone: certDone ? 'done' : (late ? 'late' : 'active')
        });
    }

    if (u.fVisitaCert) items.push({ date: u.fVisitaCert, sort: u.fVisitaCert + ' 10:00', label: 'Visita realizada', sub: '', tone: 'done' });
    if (u.fCert) items.push({ date: u.fCert, sort: u.fCert + ' 12:00', label: 'Certificación enviada', sub: '', tone: 'done' });
    if (u.alcancesPend) {
        items.push({
            date: u.fCot || '',
            sort: (u.fCot || '9999-12-01') + ' 13:00',
            label: u.fCot ? 'Cotización enviada' : 'Faltan alcances para cotizar',
            sub: '',
            tone: u.fCot ? 'done' : 'warn',
            dateText: u.fCot ? formatShort(u.fCot) : 'Pendiente'
        });
    }

    realVis.forEach(v => {
        items.push({
            date: v.f,
            sort: v.f + ' ' + (v.h || '11:00'),
            label: v.n || 'Visita a sucursal',
            sub: fmtT(v.h),
            tone: v.f <= todayISO ? 'done' : 'active'
        });
    });

    if (u.fIni) {
        items.push({
            date: u.fIni,
            sort: u.fIni + ' ' + (sMeta.hIni || '08:00'),
            label: 'Inicio de obra',
            sub: fmtT(sMeta.hIni),
            tone: u.fIni <= todayISO ? 'done' : 'active'
        });
    }

    if (u.fLim && !u.fFin) {
        items.push({
            date: u.fLim,
            sort: u.fLim + ' 18:00',
            label: 'Límite compromiso',
            sub: '',
            tone: u.fLim < todayISO ? 'late' : 'warn'
        });
    }

    if (u.fFin) items.push({ date: u.fFin, sort: u.fFin + ' 17:00', label: 'Obra terminada', sub: '', tone: 'done' });
    if (sMeta.cierreEnviado) items.push({ date: u.fFin || '', sort: (u.fFin || '9999-12-15') + ' 17:30', label: 'Cierre enviado', sub: '', tone: 'done', dateText: 'Enviado' });

    items.sort((a, b) => a.sort.localeCompare(b.sort));
    const milestoneCount = items.length;

    // Bitácora y pendientes siempre al final de la línea de tiempo (sin fecha)
    const rawNote = overrideComment !== undefined ? String(overrideComment || '') : String(u.comentarios || '');
    const cleanNote = rawNote.trim();
    const hasBitacora = !!cleanNote && cleanNote.toUpperCase() !== 'NUEVA ASIGNACIÓN REGISTRADA';
    if (hasBitacora) {
        items.push({
            isBitacora: true,
            tone: 'note',
            label: 'Bitácora y pendientes',
            sub: cleanNote
        });
    }

    if (!items.length) {
        return { html: '<div class="uda-tl-empty">Sin fechas ni notas registradas aún.</div>', milestoneCount: 0, hasBitacora: false };
    }

    const html = items.map(it => it.isBitacora ? `
        <div class="uda-tl-row tone-note is-bitacora">
            <span class="uda-tl-dot" aria-hidden="true"></span>
            <div class="uda-tl-info uda-tl-bitacora-box">
                <strong>${escapeText(it.label)}</strong>
                <p class="uda-tl-note-txt">${escapeText(it.sub)}</p>
            </div>
        </div>
    ` : `
        <div class="uda-tl-row tone-${it.tone}">
            <span class="uda-tl-dot" aria-hidden="true"></span>
            <div class="uda-tl-info">
                <strong>${escapeText(it.label)}</strong>
                ${it.sub ? `<small>${escapeText(it.sub)}</small>` : ''}
            </div>
            <span class="uda-tl-date">${escapeText(it.dateText || formatShort(it.date))}</span>
        </div>
    `).join('');

    return { html, milestoneCount, hasBitacora };
}

function renderDrawerTimeline(u, overrideComment) {
    const listEl = document.getElementById('uda-tl-list');
    const titleEl = document.getElementById('uda-tl-title');
    if (!listEl || !u) return;
    if (titleEl) titleEl.textContent = u.sucursal || u.uda;

    const { html, milestoneCount, hasBitacora } = buildUdaTimelineMarkup(u, overrideComment);
    const mobListEl = document.getElementById('mob-uda-tl-list');
    const mobCntEl = document.getElementById('mob-uda-tl-count');
    if (mobCntEl) {
        const parts = [];
        if (milestoneCount) parts.push(`${milestoneCount} ${milestoneCount === 1 ? 'hito' : 'hitos'}`);
        if (hasBitacora) parts.push('bitácora');
        mobCntEl.textContent = parts.length ? parts.join(' · ') : 'Sin hitos';
    }

    listEl.innerHTML = html;
    if (mobListEl) mobListEl.innerHTML = html;
}

function refreshDrawerTimelineBitacora() {
    if (selectedUdaIndex === null || !udas[selectedUdaIndex]) return;
    const liveVal = document.getElementById('edit-comentarios')?.value || '';
    renderDrawerTimeline(udas[selectedUdaIndex], liveVal);
}
window.refreshDrawerTimelineBitacora = refreshDrawerTimelineBitacora;
window.toggleDrawerTimeline = toggleDrawerTimeline;
window.renderDrawerTimeline = renderDrawerTimeline;
window.syncDrawerTimelineLayout = syncDrawerTimelineLayout;
window.setCompletadasFilter = setCompletadasFilter;
window.setCompletadasMode = setCompletadasMode;
window.setCanceladasMode = setCanceladasMode;
function filterGuiaSections(secKey, btnEl) {
    document.querySelectorAll('#view-guia .guia-pill').forEach(b => b.classList.toggle('on', b === btnEl));
    document.querySelectorAll('#view-guia .guia-sec[data-guia-group]').forEach(sec => {
        const grp = sec.getAttribute('data-guia-group');
        sec.classList.toggle('hidden', secKey !== 'ALL' && grp !== secKey);
    });
}
window.filterGuiaSections = filterGuiaSections;


function openDrawer(idx) {
    selectedUdaIndex = idx;
    const u = udas[idx];
    prepareWorkDocuments(u);
    document.getElementById('drawer-uda').textContent = u.uda;
    document.getElementById('drawer-cr').textContent = `CR ${u.cr}${u.os ? ' · OS ' + u.os : ''} · ${DocTools.stateName(u.region)}`;
    const editSucEl = document.getElementById('edit-sucursal');
    if (editSucEl) editSucEl.value = u.sucursal || '';
    document.getElementById('edit-cr').value = u.cr || '';
    const editOsEl = document.getElementById('edit-os');
    if (editOsEl) editOsEl.value = u.os || '';
    const editDirEl = document.getElementById('edit-direccion');
    if (editDirEl) editDirEl.value = u.direccion || '';
    document.getElementById('drawer-sucursal').textContent = u.sucursal;
    document.getElementById('drawer-desc').textContent = u.desc;
    document.getElementById('edit-desc').value = u.desc || '';

    document.getElementById('edit-estatus').value = (u.estatus === 'Pagada' || u.estatus === 'Completado' || u.estatus === 'Completada') ? 'Por cobrar' : u.estatus;
    showEstatusHint();
    document.getElementById('edit-encargado').value = u.encargado || '';
    fillEncargados();
    const supSel = document.getElementById('mail-supervisor');
    if (u.encargado) {
        if (![...supSel.options].some(o => o.value === u.encargado)) supSel.add(new Option(u.encargado, u.encargado));
        supSel.value = u.encargado;
    }
    document.getElementById('edit-tipo').value = u.tipo || 'General';
    document.getElementById('edit-fichero').value = u.fichero || 'Correctivo';
    document.getElementById('edit-sla-cert').value = u.slaCert || 7;
    document.getElementById('edit-sla-cert-indefinite').checked = u.slaCert === 0;
    document.getElementById('edit-sla-exec').value = u.slaExec || 15;
    document.getElementById('edit-sla-exec-indefinite').checked = u.slaExec === 0;
    document.getElementById('edit-sla-close').value = u.slaClose || 7;
    document.getElementById('edit-sla-close-indefinite').checked = u.slaClose === 0;
    document.getElementById('edit-sla-pay').value = u.slaPay || 120;
    document.getElementById('edit-sla-pay-indefinite').checked = u.slaPay === 0;

    const sMeta = getUdaScheduleMeta(u);
    document.getElementById('edit-f-asig').value = u.fAsig || '';
    document.getElementById('edit-f-cert-prog').value = u.fCertProg || '';
    const hCertEl = document.getElementById('edit-h-cert-prog'); if (hCertEl) hCertEl.value = sMeta.hCertProg || '';
    document.getElementById('edit-f-visita-cert').value = u.fVisitaCert || '';
    document.getElementById('edit-f-cert').value = u.fCert || '';
    const reagChk = document.getElementById('edit-cert-reagenda'); if (reagChk) reagChk.checked = !!sMeta.certReagenda;
    const reagMot = document.getElementById('edit-cert-reagenda-motivo'); if (reagMot) reagMot.value = sMeta.certMotivo || '';
    toggleCertReagenda();
    document.getElementById('edit-alcances').checked = !!u.alcancesPend;
    document.getElementById('edit-f-cot').value = u.fCot || '';
    drawerVisitas = parseRealVisitas(u);
    renderVisitasEditor();
    document.getElementById('edit-f-ini').value = u.fIni || '';
    const hIniEl = document.getElementById('edit-h-ini'); if (hIniEl) hIniEl.value = sMeta.hIni || '';
    document.getElementById('edit-f-lim').value = u.fLim || '';
    document.getElementById('edit-f-fin').value = u.fFin || '';
    const cierreEnvEl = document.getElementById('edit-cierre-enviado'); if (cierreEnvEl) cierreEnvEl.checked = !!(sMeta.cierreEnviado || ['Por cobrar', 'Pagada', 'Completado', 'Completada'].includes(u.estatus));
    const fFactEl = document.getElementById('edit-f-fact');
    if (fFactEl) fFactEl.value = u.fFact || '';
    const fPagoEl = document.getElementById('edit-f-pago');
    if (fPagoEl) fPagoEl.value = u.fPago || '';
    const folioEl = document.getElementById('edit-folio');
    if (folioEl) folioEl.value = u.folio || '';
    toggleAlcances();

    document.getElementById('chk-vobo').checked = !!u.vobo;
    document.getElementById('chk-accesos').checked = !!u.accesos;
    document.getElementById('chk-cert').checked = !!u.cert;
    document.getElementById('chk-caratula').checked = !!u.caratula;
    document.getElementById('chk-actaini').checked = !!u.actaIni;
    document.getElementById('chk-actaent').checked = !!u.actaEnt;
    document.getElementById('chk-ppt').checked = !!u.ppt;

    document.getElementById('edit-prov').value = u.prov || '';
    document.getElementById('edit-costo').value = u.costo || 0;
    document.getElementById('edit-venta').value = u.venta || 0;updateVatPreview();
    document.getElementById('edit-monto-aprobado').checked = !!u.montoAprobado;
    document.getElementById('edit-comentarios').value = u.comentarios || '';

    renderDrawerGastos(u.uda, u.venta || 0);
    if (typeof updateDrawerHeaderStatus === 'function') updateDrawerHeaderStatus();
    if (typeof updateDrawerChecklistMeter === 'function') updateDrawerChecklistMeter();
    if (typeof syncDrawerMapsBtn === 'function') syncDrawerMapsBtn(u);
    if (typeof initEvidenciasForDrawer === 'function') initEvidenciasForDrawer(u);
    if (window.ExpedienteDrive && typeof window.ExpedienteDrive.initForDrawer === 'function') window.ExpedienteDrive.initForDrawer(u);
    if (typeof initFotosIaForDrawer === 'function') initFotosIaForDrawer(u);
    switchDrawerTab('tab-fechas');
    recalcDatesInDrawer();
    generateEmailPreview();
    renderDrawerTimeline(u);
    document.getElementById('drawer').classList.add('open');
    document.getElementById('scrim').classList.add('on');
    syncDrawerTimelineLayout();
    requestAnimationFrame(()=>{if(udas[selectedUdaIndex]?.uda===u.uda)centerCalendarOnUda(u.uda);});
}

window.syncDrawerBaselineCheckboxes = function () {
    if (typeof drawerBaseline === 'object' && drawerBaseline && Array.isArray(drawerBaseline.fields) && typeof readDrawerState === 'function') {
        const cur = readDrawerState();
        const chkIds = new Set(['chk-vobo', 'chk-accesos', 'chk-cert', 'chk-caratula', 'chk-actaini', 'chk-actaent', 'chk-ppt']);
        const curMap = new Map(cur.fields);
        drawerBaseline.fields = drawerBaseline.fields.map(([id, val]) => (
            chkIds.has(id) && curMap.has(id) ? [id, curMap.get(id)] : [id, val]
        ));
        if (typeof updateDrawerStatus === 'function') updateDrawerStatus();
    }
};

function closeDrawer() {
    if (typeof closeFiaPhotoViewer === 'function') closeFiaPhotoViewer();
    for(const row of document.querySelectorAll('.is-selected[data-uda]'))row.classList.remove('is-selected');
    document.getElementById('drawer').classList.remove('open', 'has-timeline');
    document.getElementById('uda-timeline-panel')?.classList.add('hidden');
    document.getElementById('scrim').classList.remove('on');
    selectedUdaIndex = null;
}

function switchDrawerTab(tabId) {
    const isProv = !!(typeof currentAccount !== 'undefined' && currentAccount && currentAccount.isProvider);
    if (isProv && tabId !== 'tab-fechas' && tabId !== 'tab-evidencias') tabId = 'tab-evidencias';
    ['tab-fechas', 'tab-evidencias', 'tab-gastos-uda', 'tab-fotos-ia', 'tab-correos', 'tab-protocolo'].forEach(id => {
        const pane = document.getElementById(id);
        const btn = document.getElementById('btn-' + id);
        if (pane) pane.classList.toggle('hidden', id !== tabId);
        if (btn) btn.classList.toggle('on', id === tabId);
    });
    if (tabId === 'tab-evidencias' && typeof loadEvidenciasForCurrentUda === 'function') {
        loadEvidenciasForCurrentUda(true);
    }
    if (tabId !== 'tab-fotos-ia' && typeof closeFiaPhotoViewer === 'function') closeFiaPhotoViewer();
    const drawer = document.getElementById('drawer');
    if (drawer) {
        drawer.classList.toggle('drawer-wide', tabId === 'tab-fotos-ia');
        drawer.classList.toggle('drawer-gastos', tabId === 'tab-gastos-uda');
    }
}

function applyPresetType() {
    const tipo = document.getElementById('edit-tipo').value;
    if (tipo === 'Impermeabilizacion') {
        document.getElementById('edit-sla-exec').value = 15;
    } else if (tipo === 'Interceramic') {
        document.getElementById('edit-sla-exec').value = 21;
    }
    recalcDatesInDrawer();
}

function recalcDatesInDrawer(updateCommitment=false) {
    const fAsig = parseDate(document.getElementById('edit-f-asig').value);
    const slaCert = readDrawerDeadline('cert');
    const slaExec = readDrawerDeadline('exec');

    if(!slaCert){document.getElementById('hint-cert-limit').textContent='Certificación sin plazo definido.';} else if (fAsig) {
        const limCert = addDays(fAsig, slaCert);
        document.getElementById('hint-cert-limit').textContent = `Límite para enviarla (${slaCert} d): ${fmtD(limCert)}`;
    } else {
        document.getElementById('hint-cert-limit').textContent = '';
    }

    const fIni = parseDate(document.getElementById('edit-f-ini').value);
    if(updateCommitment&&!slaExec)document.getElementById('edit-f-lim').value='';
    if (fIni && slaExec && (updateCommitment || !document.getElementById('edit-f-lim').value)) {
        document.getElementById('edit-f-lim').value = formatDateISO(addDays(fIni, slaExec));
    }
}

async function saveDrawerChanges() {
    if (selectedUdaIndex === null || drawerSaving) return;
    if(saving){updateDrawerStatus('Hay un guardado en curso. Espera a que termine.');return;}
    if(!validateDrawerInputs())return;
    if(!drawerHasChanges()&&!dirty&&!pendingWrite){updateDrawerStatus('No hay cambios para guardar.');return;}
    const u = Core.clone(udas[selectedUdaIndex]);

    const sucInput = document.getElementById('edit-sucursal');
    if (sucInput && sucInput.value.trim()) u.sucursal = sucInput.value.trim();
    u.cr = document.getElementById('edit-cr').value.trim();
    const osInput = document.getElementById('edit-os');
    if (osInput) { const osVal = osInput.value.trim(); if (osVal || 'os' in u) u.os = osVal; }
    const dirInput = document.getElementById('edit-direccion');
    if (dirInput) { const dirVal = dirInput.value.trim(); if (dirVal || 'direccion' in u) u.direccion = dirVal; }
    u.desc = document.getElementById('edit-desc').value.trim();
    const rawSelEst = document.getElementById('edit-estatus').value;
    u.estatus = (udas[selectedUdaIndex]?.estatus === 'Pagada' && rawSelEst === 'Por cobrar') ? 'Pagada' : rawSelEst;
    u.encargado = document.getElementById('edit-encargado').value.trim();
    u.tipo = document.getElementById('edit-tipo').value;
    u.fichero = document.getElementById('edit-fichero').value;
    u.slaCert = readDrawerDeadline('cert');
    u.slaExec = readDrawerDeadline('exec');
    u.slaClose = readDrawerDeadline('close');
    u.slaPay = readDrawerDeadline('pay');

    delete u.hCertProg;
    delete u.hIni;
    const prevMeta = typeof getUdaScheduleMeta === 'function'
        ? getUdaScheduleMeta(udas[selectedUdaIndex])
        : { hCertProg: '', hIni: '', certReagenda: false, certMotivo: '', cierreEnviado: false };
    const canEditVisitas = can('visits.edit');
    const canEditDeadlines = can('deadlines.edit');
    const canEditDocs = can('documents.edit');
    const canEditMeta = canEditVisitas || canEditDeadlines || canEditDocs;
    u.fAsig = document.getElementById('edit-f-asig').value;
    u.fCertProg = document.getElementById('edit-f-cert-prog').value;
    u.fVisitaCert = document.getElementById('edit-f-visita-cert').value;
    u.fCert = document.getElementById('edit-f-cert').value;
    u.alcancesPend = document.getElementById('edit-alcances').checked;
    u.fCot = document.getElementById('edit-f-cot').value;
    u.fIni = document.getElementById('edit-f-ini').value;
    const cierreEnvOn = !!document.getElementById('edit-cierre-enviado')?.checked && ['Por cobrar', 'Pagada', 'Completado', 'Completada'].includes(u.estatus);
    const reagChecked = !!document.getElementById('edit-cert-reagenda')?.checked;
    const nextMeta = canEditMeta ? {
        hCertProg: (canEditDeadlines || canEditVisitas) ? (document.getElementById('edit-h-cert-prog')?.value || '') : prevMeta.hCertProg,
        hIni: (canEditDeadlines || canEditVisitas) ? (document.getElementById('edit-h-ini')?.value || '') : prevMeta.hIni,
        certReagenda: (canEditDeadlines || canEditVisitas) ? reagChecked : prevMeta.certReagenda,
        certMotivo: (canEditDeadlines || canEditVisitas)
            ? (reagChecked ? (document.getElementById('edit-cert-reagenda-motivo')?.value || '') : '')
            : prevMeta.certMotivo,
        cierreEnviado: (canEditDocs || canEditVisitas) ? cierreEnvOn : prevMeta.cierreEnviado
    } : prevMeta;
    if (canEditMeta && typeof packVisitasForStorage === 'function') {
        const baseVisitas = canEditVisitas
            ? drawerVisitas
            : (typeof parseRealVisitas === 'function' ? parseRealVisitas(udas[selectedUdaIndex]) : []);
        u.visitas = packVisitasForStorage(baseVisitas, nextMeta);
    }
    u.fLim = document.getElementById('edit-f-lim').value;
    u.fFin = document.getElementById('edit-f-fin').value;
    const fFactIn = document.getElementById('edit-f-fact');
    if (fFactIn) u.fFact = fFactIn.value;
    const fPagoIn = document.getElementById('edit-f-pago');
    if (fPagoIn) u.fPago = fPagoIn.value;
    const folioIn = document.getElementById('edit-folio');
    if (folioIn) u.folio = folioIn.value;

    u.vobo = document.getElementById('chk-vobo').checked;
    u.accesos = document.getElementById('chk-accesos').checked;
    u.cert = document.getElementById('chk-cert').checked;
    u.caratula = document.getElementById('chk-caratula').checked;
    u.actaIni = document.getElementById('chk-actaini').checked;
    u.actaEnt = document.getElementById('chk-actaent').checked;
    u.ppt = document.getElementById('chk-ppt').checked;

    u.prov = document.getElementById('edit-prov').value;
    u.costo = Math.round((parseFloat(document.getElementById('edit-costo').value) || 0) * 100) / 100;
    if((can('links.add')||can('links.delete'))&&!Core.equal(u.documentos||[],drawerDocuments))u.documentos=Core.clone(drawerDocuments);
    u.venta = Math.round((parseFloat(document.getElementById('edit-venta').value) || 0) * 100) / 100;
    if(can('finance.edit'))u.montoAprobado = document.getElementById('edit-monto-aprobado').checked;
    u.comentarios = document.getElementById('edit-comentarios').value;

    if (typeof Access !== 'undefined' && currentAccount?.role !== 'admin') {
        const original = udas[selectedUdaIndex];
        for (const key of Object.keys(u)) {
            if (key === 'visitas' && canEditMeta) continue;
            if (!Access.canWriteField(currentAccount,key,{excel:excelSalePending})) {
                if (key in original) u[key] = structuredClone(original[key]); else delete u[key];
            }
        }
    }
    const validationError = Core.validateRecord('udas', u);
    if (validationError) return showDrawerError(validationError);
    if(Core.equal(udas[selectedUdaIndex],u)&&!dirty&&!pendingWrite){if(typeof readDrawerState==='function')drawerBaseline=readDrawerState();updateDrawerStatus('Cambios guardados.');return;}
    udas[selectedUdaIndex] = u;
    setDrawerSaving(true);
    try{
        const success=await saveData();
        if(success){const saved=udas[selectedUdaIndex];const cBox=document.getElementById('edit-cierre-enviado');if(cBox)cBox.checked=!!((typeof getUdaScheduleMeta==='function'?getUdaScheduleMeta(saved).cierreEnviado:false)||['Por cobrar','Pagada','Completado','Completada'].includes(saved.estatus));if(typeof updateDrawerHeaderStatus==='function')updateDrawerHeaderStatus();if(typeof renderDrawerTimeline==='function')renderDrawerTimeline(saved);const drSuc=document.getElementById('drawer-sucursal');if(drSuc)drSuc.textContent=saved.sucursal;document.getElementById('drawer-cr').textContent=`CR ${saved.cr}${saved.os ? ' · OS ' + saved.os : ''} · ${DocTools.stateName(saved.region)}`;document.getElementById('drawer-desc').textContent=saved.desc;if(typeof renderDrawerGastos==='function')renderDrawerGastos(saved.uda,saved.venta||0);excelSalePending=false;renderWorkDocuments();drawerBaseline=readDrawerState();if(formDraft?.scope==='drawer')formDraft=null;persistDraft();updateDrawerStatus('Cambios guardados en el servidor.');}
        else showDrawerError(document.getElementById('sync-status').textContent);
    }catch(error){showDrawerError(error.message);}
    finally{setDrawerSaving(false);}
}

function openNewUdaModal() {
    ['new-code', 'new-cr', 'new-os', 'new-suc', 'new-direccion', 'new-desc'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    document.getElementById('new-fasig').value = formatDateISO(TODAY);
    for(const stage of ['cert','exec','close','pay'])document.getElementById('new-sla-'+stage+'-indefinite').checked=false;
    applyNewUdaDeadlinePermissions();
    document.getElementById('newModal').classList.add('open');
    document.getElementById('new-code').focus();
}

function closeNewUdaModal() {
    document.getElementById('newModal').classList.remove('open');
}

function createUda() {
    if(!document.getElementById('newModal').classList.contains('open'))return;
    const code = document.getElementById('new-code').value.trim();
    if (!code) { document.getElementById('new-code').focus(); return; }
    if (udas.some(x => x.uda === code)) { alert('Ya existe una UDA con ese código.'); return; }
    const crInput = document.getElementById('new-cr'), cr = crInput.value.trim();
    if (!cr) { crInput.value='';crInput.focus();crInput.reportValidity();return; }
    const suc = document.getElementById('new-suc').value.trim() || 'SUCURSAL BBVA';
    const desc = document.getElementById('new-desc').value.trim() || 'OBRA MENOR';
    const osVal = (document.getElementById('new-os')?.value || '').trim();
    const dirVal = (document.getElementById('new-direccion')?.value || '').trim();

    const newUda = normalizeUda({
        uda: code,
        sucursal: suc.toUpperCase(),
        cr: cr,
        ...(osVal ? { os: osVal } : {}),
        ...(dirVal ? { direccion: dirVal } : {}),
        estatus: 'Por certificar',
        cobro: 'En proceso',
        desc: desc,
        region: document.getElementById('new-region').value,
        prov: 'ITS MAID',
        costo: 0,
        venta: 0,
        fAsig: document.getElementById('new-fasig').value || formatDateISO(TODAY),
        fCert: '', fIni: '', fLim: '', fFin: '',
        accesos: false, cert: false, caratula: false, actaIni: false, actaEnt: false, ppt: false, vobo: false,
        slaCert: document.getElementById('new-sla-cert-indefinite').checked ? 0 : parseInt(document.getElementById('globalSlaCert').value) || 7,
        slaExec: document.getElementById('new-sla-exec-indefinite').checked ? 0 : parseInt(document.getElementById('globalSlaExec').value) || 15,
        slaClose: document.getElementById('new-sla-close-indefinite').checked ? 0 : 7,
        slaPay: document.getElementById('new-sla-pay-indefinite').checked ? 0 : parseInt(document.getElementById('globalSlaPay').value) || 120,
        comentarios: 'NUEVA ASIGNACIÓN REGISTRADA'
    });
    if (typeof can === 'function' && !can('deadlines.edit')) Object.assign(newUda, {slaCert:7,slaExec:15,slaClose:7,slaPay:120});
    const validationError = Core.validateRecord('udas', newUda);
    if (validationError) return alert(validationError);
    udas.unshift(newUda);
    expandedRows[code] = true;
    currentFilter = 'ALL';
    if (typeof selectedFilters !== 'undefined') selectedFilters = new Set(['ALL']);
    document.getElementById('searchInput').value = '';
    saveData();
    if (window.ExpedienteDrive && typeof window.ExpedienteDrive.ensureFolderForUda === 'function') {
        window.ExpedienteDrive.ensureFolderForUda(newUda);
    }
    renderAll();
    closeNewUdaModal();
    openDrawer(0);
}

function deleteCurrentUda() {
    if (selectedUdaIndex === null) return;
    if (!confirm(`¿Eliminar la asignación ${udas[selectedUdaIndex].uda} y sus gastos asociados? Se conservará una versión anterior en el servidor.`)) return;
    drawerBaseline=null;
    const removedCode = udas[selectedUdaIndex].uda;
    gastos = gastos.filter(g => g.uda !== removedCode);
    udas.splice(selectedUdaIndex, 1);
    saveData();
    renderAll();
    closeDrawer();
}

// ============================================================================
// 6. GENERADOR DE CORREOS CON REGLAS OPERATIVAS DE BBVA
// ============================================================================
function generateEmailPreview() {
    if (selectedUdaIndex === null) return;
    const u = udas[selectedUdaIndex];
    const sup = document.getElementById('mail-supervisor').value;
    const tpl = document.getElementById('mail-template').value;

    const areasWrap = document.getElementById('mail-areas-wrap');
    if (areasWrap) areasWrap.classList.toggle('hidden', tpl !== 'ACCESOS');

    const areas = [];
    if (document.getElementById('area-ventanillas').checked) areas.push('Ventanillas');
    if (document.getElementById('area-boveda').checked) areas.push('Bóveda');
    if (document.getElementById('area-online').checked) areas.push('Cuarto Online');
    const areasText = areas.length > 0 ? areas.join(', ') : 'áreas operativas de sucursal';
    const fueraHorario = document.getElementById('area-fuerahorario').checked;

    document.getElementById('preview-to').textContent = `@${sup}`;
    let subj = '';
    let body = '';

    if (tpl === 'ACCESOS') {
        subj = `Solicitud de accesos - ${u.uda} - ${escapeText(u.sucursal)} CR ${escapeText(u.cr)}`;
        body = `Estimado @${sup},\n\nEnviamos la solicitud de accesos para atender la asignación ${u.uda} en la sucursal ${escapeText(u.sucursal)}, CR ${escapeText(u.cr)}.\n\n• Áreas de ingreso: ${areasText}.\n• Documentación adjunta: Formato de acceso e INEs del personal técnico en PDF.${fueraHorario ? '\n• Horario: Fuera de horario de oficina. Se adjunta Carta Responsiva firmada.' : '\n• Horario: Dentro de horario de oficina.'}\n\nQuedamos atentos a tu autorización por escrito.`;
    } else if (tpl === 'VOBO') {
        subj = `Certificación y cotización - ${u.uda} - ${escapeText(u.sucursal)}`;
        body = `Estimado @${sup},\n\nCompartimos la Certificación con evidencia fotográfica, comentarios técnicos y Cotización correspondientes a la UDA ${u.uda} para la sucursal ${escapeText(u.sucursal)}.\n\nQuedamos atentos a tu visto bueno por escrito respondiendo a este correo para programar el inicio de actividades${u.tipo === 'PIC' ? ', así como el folio de autorización del Comité de Redes' : ''}.`;
    } else if (tpl === 'INTERCERAMIC') {
        subj = `Ampliación de plazo pedido Interceramic - ${u.uda} - ${escapeText(u.sucursal)}`;
        body = `Estimado @${sup},\n\nAdjuntamos el comprobante de pedido de Piso Interceramic${u.folio ? ' folio ' + u.folio : ''} con su fecha compromiso de entrega para la asignación ${u.uda} en ${escapeText(u.sucursal)}, para formalizar la ampliación del plazo de ejecución.\n\nQuedamos atentos a su confirmación.`;
    } else if (tpl === 'ACTA_INICIO') {
        subj = `Acta de inicio de obra - ${u.uda} - ${escapeText(u.sucursal)}`;
        body = `Estimado @${sup},\n\nCompartimos el Acta de Inicio de Obra y la evidencia fotográfica inicial para la asignación ${u.uda} en ${escapeText(u.sucursal)}.\n\nQuedamos atentos a cualquier comentario.`;
    } else {
        subj = `Cierre administrativo - ${u.uda} - ${escapeText(u.sucursal)}`;
        body = `Estimado @${sup},\n\nEntregamos el expediente de Cierre Administrativo de la UDA ${u.uda} para la sucursal ${escapeText(u.sucursal)}:\n\n1. Reporte Fotográfico PPT\n2. Carátula Azul\n3. Acta de Inicio y Acta de Entrega firmadas\n\nQuedamos atentos a su validación y comentarios.`;
    }

    document.getElementById('preview-subject').textContent = subj;
    document.getElementById('preview-body').value = body;
}

function updateDrawerHeaderStatus() {
    const pill = document.getElementById('drawer-status-pill');
    const sel = document.getElementById('edit-estatus');
    if (!pill || !sel) return;
    const val = sel.value || '';
    pill.textContent = displayStatus(val);
    pill.dataset.st = val;
}

function updateDrawerChecklistMeter() {
    const ids = ['chk-vobo', 'chk-accesos', 'chk-cert', 'chk-caratula', 'chk-actaini', 'chk-actaent', 'chk-ppt'];
    let done = 0;
    ids.forEach(id => { const c = document.getElementById(id); if (c && c.checked) done++; });
    const meter = document.getElementById('drawer-exp-meter');
    const bar = document.getElementById('drawer-exp-bar-fill');
    if (meter) {
        meter.textContent = `${done} / ${ids.length}`;
        meter.classList.toggle('is-complete', done === ids.length);
    }
    if (bar) bar.style.width = `${Math.round((done / ids.length) * 100)}%`;
}

function copyEmailSubjectOnly() {
    const subj = document.getElementById('preview-subject').textContent;
    navigator.clipboard.writeText(subj);
    const btn = document.querySelector('[onclick="copyEmailSubjectOnly()"]');
    if (btn) {
        const orig = btn.textContent;
        btn.textContent = '✓ Asunto copiado';
        setTimeout(() => { btn.textContent = orig; }, 1800);
    }
}

function copyEmailToClipboard() {
    const subj = document.getElementById('preview-subject').textContent;
    const body = document.getElementById('preview-body').value;
    navigator.clipboard.writeText(`ASUNTO: ${subj}\n\n${body}`);
    const btn = document.querySelector('.mail-copy-btn');
    if (btn) {
        const orig = btn.innerHTML;
        btn.innerHTML = '<i class="fa-solid fa-check-circle"></i> ¡Correo copiado al portapapeles!';
        btn.classList.add('is-copied');
        setTimeout(() => { btn.innerHTML = orig; btn.classList.remove('is-copied'); }, 2000);
    }
}

// ============================================================================
// 7. AJUSTES, NUBE Y RESPALDO
// ============================================================================




let changePassTargetUser = '';

function openChangePassModal(username) {
    changePassTargetUser = username || getCurrentUser();
    document.getElementById('cp-target-user').textContent = changePassTargetUser;
    document.getElementById('cp-new-pass').value = '';
    document.getElementById('cp-confirm-pass').value = '';
    document.getElementById('changePassModal').classList.add('open');
    setTimeout(() => document.getElementById('cp-new-pass').focus(), 50);
}

function closeChangePassModal() {
    document.getElementById('changePassModal').classList.remove('open');
    changePassTargetUser = '';
}

function togglePassField(fieldId, btn) {
    const input = document.getElementById(fieldId);
    if (!input) return;
    const isPass = input.type === 'password';
    input.type = isPass ? 'text' : 'password';
    btn.textContent = isPass ? 'Ocultar' : 'Mostrar';
}










function closeSettings() { document.getElementById('settingsModal').classList.remove('open'); }











document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
        const modal=[...document.querySelectorAll('.modal.open')].at(-1);
        if(modal){const close={settingsModal:closeSettings,newModal:closeNewUdaModal,gastoModal:closeGastoModal,changePassModal:closeChangePassModal,proposalModal:closeProposalModal,evLightboxModal:typeof closeEvidenciaLightbox==="function"?closeEvidenciaLightbox:null,mantoLevModal:typeof closeMantoLevModal==="function"?closeMantoLevModal:null}[modal.id];close?.();return;}
        closeDrawer();
    }
});




function openGuiaImageZoom(src, caption) {
    const modal = document.getElementById('evLightboxModal');
    const img = document.getElementById('ev-lb-img');
    const cap = document.getElementById('ev-lb-caption');
    const ext = document.getElementById('ev-lb-open-drive');
    if (!modal || !img) return;
    img.src = src;
    if (cap) cap.textContent = caption || '';
    if (ext) ext.classList.add('hidden');
    modal.classList.add('open');
}
window.openGuiaImageZoom = openGuiaImageZoom;

document.addEventListener('click', function (e) {
    const reactBtn = e.target.closest('[data-reactivar-uda]');
    if (reactBtn) {
        e.stopPropagation();
        const rCode = reactBtn.getAttribute('data-reactivar-uda');
        if (rCode) reactivarUda(rCode);
        return;
    }
    const rowEl = e.target.closest('[data-row-uda]');
    if (rowEl && !e.target.closest('button, a, input, select')) {
        const uCode = rowEl.getAttribute('data-row-uda');
        if (uCode) openDrawerByUda(uCode);
    }
});
