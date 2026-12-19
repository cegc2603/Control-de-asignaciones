const EDGE_URL='https://updxvnxjxfedyeeksnbk.supabase.co/functions/v1/bbva-api';

const PHOTO_RESPONSE_SCHEMA = {
 type: 'OBJECT',
 properties: {
  resultados: {
   type: 'ARRAY',
   items: {
    type: 'OBJECT',
    properties: {
     nombre_archivo: { type: 'STRING', description: 'Nombre exacto del archivo evaluado.' },
     es_evidencia_obra: { type: 'BOOLEAN', description: 'True si es foto real de obra/sucursal/trabajos o plano técnico. False si es captura de WhatsApp, documento personal, factura, selfie o algo ajeno a la obra.' },
     fecha_foto: { type: 'STRING', description: "Fecha y hora visible en la marca de agua en formato 'YYYY-MM-DD HH:MM:SS'. Si solo se ve fecha usa 'YYYY-MM-DD 00:00:00'. Si no tiene marca de agua deja ''." },
     tipo_bloque: { type: 'STRING', enum: ['REPORTE', 'CROQUIS'], description: "'CROQUIS' si es plano/layout con ubicaciones; 'REPORTE' si es foto real en sitio." },
     descripcion: { type: 'STRING', description: 'Descripción visual corta (máximo 12 palabras) de qué se ve en la foto.' },
     es_duplicada: { type: 'BOOLEAN', description: 'True si esta foto muestra prácticamente el mismo ángulo y avance que otra foto mejor en este lote.' },
     asignaciones: {
      type: 'ARRAY',
      description: 'Lista de 1 o más conceptos del catálogo que esta foto puede defender visualmente. Lista vacía si no hay catálogo o no aplica a ninguno.',
      items: {
       type: 'OBJECT',
       properties: {
        clave_concepto: { type: 'STRING', description: 'Clave exacta de la pestaña (ej. B1-016, C1-007).' },
        confianza: { type: 'INTEGER', description: 'Porcentaje de seguridad de 0 a 100 de que esta foto sirve como evidencia defendible para esta clave.' },
        motivo: { type: 'STRING', description: 'Razón corta de qué elemento visible en la foto defiende este concepto.' }
       },
       required: ['clave_concepto', 'confianza', 'motivo']
      }
     }
    },
    required: ['nombre_archivo', 'es_evidencia_obra', 'fecha_foto', 'tipo_bloque', 'descripcion', 'es_duplicada', 'asignaciones']
   }
  }
 },
 required: ['resultados']
};

let geminiRoundRobinSeq = 0;

function splitKeyList(raw) {
 return String(raw || '')
  .split(/[\s,;]+/)
  .map(s => s.trim())
  .filter(s => s && s !== 'TU_API_KEY_AQUI' && s.length >= 20);
}

function collectGeminiKeys(req, scope = 'fotos') {
 const out = [];
 const seen = new Set();
 const addAll = raw => {
  for (const k of splitKeyList(raw)) {
   if (!seen.has(k)) { seen.add(k); out.push(k); }
  }
 };

 if (scope === 'manto') {
  addAll(req.headers['x-manto-gemini-key']);
  addAll(process.env.GEMINI_API_KEY_MANTO);
  addAll(process.env.GEMINI_API_KEYS_MANTO);
  for (let i = 1; i <= 8; i++) addAll(process.env[`GEMINI_API_KEY_MANTO_${i}`]);
  if (!out.length) {
   addAll(process.env.GEMINI_API_KEY);
   addAll(process.env.GEMINI_API_KEYS);
   for (let i = 1; i <= 8; i++) addAll(process.env[`GEMINI_API_KEY_${i}`]);
  }
 } else {
  addAll(req.headers['x-gemini-key']);
  addAll(process.env.GEMINI_API_KEY);
  addAll(process.env.GEMINI_API_KEYS);
  for (let i = 1; i <= 8; i++) addAll(process.env[`GEMINI_API_KEY_${i}`]);
 }
 return out;
}

async function callGeminiWithKeyRotation({ keys, batchIndex, url, payload, timeoutMs = 55000 }) {
 const totalKeys = keys.length;
 const baseIdx = Number.isInteger(batchIndex) && batchIndex >= 0
  ? (batchIndex % totalKeys)
  : ((geminiRoundRobinSeq++) % totalKeys);

 let lastStatus = 502;
 let lastData = {};

 for (let attempt = 0; attempt < totalKeys; attempt++) {
  const slotIdx = (baseIdx + attempt) % totalKeys;
  const activeKey = keys[slotIdx];
  const gRes = await fetch(url, {
   method: 'POST',
   headers: { 'Content-Type': 'application/json', 'x-goog-api-key': activeKey },
   body: JSON.stringify(payload),
   signal: AbortSignal.timeout(timeoutMs)
  });

  const gData = await gRes.json().catch(() => ({}));
  if (gRes.ok) {
   return { ok: true, status: 200, data: gData, keySlot: slotIdx + 1, totalKeys };
  }

  lastStatus = gRes.status;
  lastData = gData;

  const canFailover = [429, 500, 502, 503, 504].includes(gRes.status) ||
   (gRes.status === 403 && /quota|rate|limit|overload/i.test(String(gData?.error?.message || '')));

  if (!canFailover || attempt >= totalKeys - 1) {
   break;
  }
 }

 return { ok: false, status: lastStatus, data: lastData, keySlot: (baseIdx % totalKeys) + 1, totalKeys };
}

async function handleClassifyPhotos(req, res, session, authVerified = false) {
 if (!session) return res.status(401).json({ error: 'Inicia sesión para usar Fotos IA.' });

 if (!authVerified) {
  const auth = await verifySessionOnly(session);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
 }

 const body = req.body || {};
 const keys = collectGeminiKeys(req, 'fotos');
 if (!keys.length) {
  return res.status(400).json({
   code: 'MISSING_GEMINI_KEY',
   error: 'Configura GEMINI_API_KEY en Vercel (Settings → Environment Variables) o pégala temporalmente en el panel de Fotos IA.'
  });
 }

 const catalog = (body.catalog && typeof body.catalog === 'object' && !Array.isArray(body.catalog)) ? body.catalog : {};
 const catalogEntries = Object.entries(catalog)
  .sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'es'))
  .slice(0, 250);
 const photos = body.photos;
 if (!Array.isArray(photos) || photos.length < 1 || photos.length > 12) {
  return res.status(400).json({ error: 'Cada lote debe incluir entre 1 y 12 fotos.' });
 }

 let bloqueCatalogo = '';
 if (catalogEntries.length > 0) {
  const textoCatalogo = catalogEntries
   .map(([k, v]) => `- CLAVE '${String(k).slice(0, 80)}': ${String(v).slice(0, 1200)}`)
   .join('\n');
  bloqueCatalogo = `Clasifica cada imagen recibida en TODOS los conceptos de esta lista que la foto pueda defender visualmente:

${textoCatalogo}

1. MULTI-CONCEPTO DEFENDIBLE: Una misma foto PUEDE y DEBE asignarse a 2, 3 o más conceptos si en la imagen se distinguen claramente esos trabajos o elementos (ej. muro pintado donde también se ven contactos, zoclo, plafón o luminarias). NO inventes elementos no visibles.
2. Cuida las diferencias técnicas clave:
  - Estructura metálica PTR, reja de acero o lámina negra soldada -> bóveda/lambrín metálico/herrería.
  - Muro de durock, triplay o tablaroca sin lámina negra ni reja metálica -> muro homologado o tablaroca.
3. Asigna un porcentaje de 'confianza' honesto (0 a 100) POR CADA concepto:
  - 85 a 100: Claro y directo.
  - 60 a 84: Visible y defendible (en segundo plano o toma abierta).
  - Menor a 60: Dudoso o poco visible.`;
 } else {
  bloqueCatalogo = `Analiza las imágenes recibidas para armar un reporte fotográfico de obra.
No hay catálogo de conceptos en esta pasada, así que deja 'asignaciones' como lista vacía [].`;
 }

 const systemPrompt = `Eres un ingeniero residente de obra revisando evidencia fotográfica de remodelación y mantenimiento en sucursales bancarias BBVA.
${bloqueCatalogo}

Reglas obligatorias para TODAS las fotos:
- 'es_evidencia_obra': True si es fotografía real de obra, fachada, instalaciones, trabajos, avance o plano técnico. False si es captura de pantalla de WhatsApp, documento escaneado, hoja impresa, ticket/factura, meme o foto ajena a la obra.
- 'fecha_foto': Lee con precisión la fecha y hora impresa en la marca de agua de la esquina (ej. '3 nov 2026, 6:37:54 p.m.' -> '2026-11-03 18:37:54'; '4 nov 2026 3:59:00 a.m.' -> '2026-11-04 03:59:00'). Si no tiene marca de agua, deja ''.
- 'descripcion': Descripción visual corta (máximo 12 palabras).
- 'tipo_bloque': 'CROQUIS' si es plano/layout con ubicaciones; 'REPORTE' si es foto real en sitio.
- 'es_duplicada': True si dentro de este mismo lote hay otra foto casi idéntica del mismo ángulo y avance (marca la menos clara como duplicada).
- Si 'es_evidencia_obra' es False, deja 'asignaciones' vacía [].
- Devuelve un resultado por cada archivo usando su nombre exacto.`;

 const userParts = [{ text: `Evalúa este lote de ${photos.length} fotografía(s) y devuelve el JSON estructurado:` }];
 for (const p of photos) {
  const name = String(p?.name || '').trim();
  const b64 = String(p?.data || '').replace(/^data:[^;]+;base64,/, '').trim();
  const mime = String(p?.mimeType || 'image/jpeg');
  if (!name || !b64 || b64.length > 2600000) {
   return res.status(400).json({ error: `Imagen inválida o demasiado grande en el lote: ${name || 'sin nombre'}` });
  }
  userParts.push({ text: `Archivo: ${name}` });
  userParts.push({ inlineData: { mimeType: mime, data: b64 } });
 }

 const allowedModels = new Set(['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite']);
 const reqModel = String(body.model || '').trim();
 const model = allowedModels.has(reqModel) ? reqModel : String(process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
 const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
 const batchIndex = Number.isInteger(body.batchIndex) ? body.batchIndex : undefined;

 try {
  const out = await callGeminiWithKeyRotation({
   keys,
   batchIndex,
   url,
   timeoutMs: 55000,
   payload: {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts: userParts }],
    generationConfig: {
     temperature: 0.1,
     responseMimeType: 'application/json',
     responseSchema: PHOTO_RESPONSE_SCHEMA
    }
   }
  });

  if (!out.ok) {
   const rawMsg = out.data?.error?.message || `Error HTTP ${out.status} de Gemini`;
   return res.status(out.status === 429 || out.status === 503 ? out.status : 502).json({
    error: rawMsg,
    retryable: [429, 500, 502, 503, 504].includes(out.status),
    totalKeys: out.totalKeys
   });
  }

  const textOut = out.data?.candidates?.[0]?.content?.parts?.map(x => x.text || '').join('') || '';
  if (!textOut) {
   return res.status(502).json({ error: 'Gemini no devolvió contenido clasificable para este lote.', retryable: true });
  }
  const parsed = JSON.parse(textOut);
  const resultados = Array.isArray(parsed?.resultados) ? parsed.resultados : [];
  return res.status(200).json({ resultados, model, keySlot: out.keySlot, totalKeys: out.totalKeys });
 } catch (err) {
  const isTimeout = ['TimeoutError', 'AbortError'].includes(err?.name);
  return res.status(504).json({
   error: isTimeout ? 'Gemini tardó demasiado en responder este lote.' : 'Error al procesar respuesta de Gemini.',
   retryable: true
  });
 }
}


const MANTO_CLASSIFY_SCHEMA = {
 type: 'OBJECT',
 properties: {
  resultados: {
   type: 'ARRAY',
   items: {
    type: 'OBJECT',
    properties: {
     nombre_archivo: { type: 'STRING', description: 'Nombre exacto del archivo evaluado.' },
     es_evidencia: { type: 'BOOLEAN', description: 'True si es foto real de equipo o trabajo técnico. False si es captura, borrosa, selfie o ajena.' },
     equipo: { type: 'STRING', description: "Nombre claro del equipo (ej. 'Baño María', 'Refrigerador True')." },
     etapa: { type: 'STRING', enum: ['ANTES', 'DESPUES'], description: "'ANTES' (sucio, desarmando, revisión inicial) o 'DESPUES' (limpio, armado, funcionando)." },
     calidad: { type: 'INTEGER', description: 'Calidad visual del 1 al 10 como evidencia.' },
     es_duplicada: { type: 'BOOLEAN', description: 'True si es casi idéntica a otra foto mejor del mismo lote.' },
     nota_tecnica: { type: 'STRING', description: 'Descripción técnica breve (máx 12 palabras).' }
    },
    required: ['nombre_archivo', 'es_evidencia', 'equipo', 'etapa', 'calidad', 'es_duplicada', 'nota_tecnica']
   }
  }
 },
 required: ['resultados']
};

const MANTO_CONSOLIDATE_SCHEMA = {
 type: 'OBJECT',
 properties: {
  equipos: {
   type: 'ARRAY',
   items: {
    type: 'OBJECT',
    properties: {
     equipo: { type: 'STRING', description: 'Nombre del equipo (si hay varios iguales, numerarlos: #1, #2, #3).' },
     fotos_antes: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Lista de nombres de archivo exactos para ANTES.' },
     obs_antes: {
      type: 'ARRAY',
      items: {
       type: 'OBJECT',
       properties: {
        titulo: { type: 'STRING', description: 'Título técnico corto (2 a 4 palabras).' },
        detalle: { type: 'STRING', description: 'Descripción breve y profesional (máximo 12 palabras).' }
       },
       required: ['titulo', 'detalle']
      }
     },
     fotos_despues: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Lista de nombres de archivo exactos para DESPUÉS.' },
     obs_despues: {
      type: 'ARRAY',
      items: {
       type: 'OBJECT',
       properties: {
        titulo: { type: 'STRING', description: 'Título técnico corto (2 a 4 palabras).' },
        detalle: { type: 'STRING', description: 'Descripción breve y profesional (máximo 12 palabras).' }
       },
       required: ['titulo', 'detalle']
      }
     }
    },
    required: ['equipo', 'fotos_antes', 'obs_antes', 'fotos_despues', 'obs_despues']
   }
  }
 },
 required: ['equipos']
};

async function verifySessionOnly(session) {
 if (!session) return { ok: false, status: 401, error: 'Inicia sesión para usar Manto.' };
 try {
  const authRes = await fetch(EDGE_URL, {
   method: 'POST',
   headers: { 'Content-Type': 'application/json' },
   body: JSON.stringify({ action: 'session', payload: {}, session }),
   signal: AbortSignal.timeout(12000)
  });
  const authData = await authRes.json();
  if (!authRes.ok || authData.error || authData.enabled === false) {
   return { ok: false, status: 401, error: 'Tu sesión expiró. Recarga e inicia sesión nuevamente.' };
  }
  return { ok: true };
 } catch {
  return { ok: false, status: 502, error: 'No se pudo verificar tu sesión con el servidor.' };
 }
}

async function handleMantoClassify(req, res, session, authVerified = false) {
 if (!authVerified) {
  const auth = await verifySessionOnly(session);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
 }

 const keys = collectGeminiKeys(req, 'manto');
 if (!keys.length) {
  return res.status(400).json({
   code: 'MISSING_MANTO_KEY',
   error: 'Configura GEMINI_API_KEY_MANTO (o GEMINI_API_KEY) en Vercel o pégala en el campo API Key de Manto.'
  });
 }

 const body = req.body || {};
 const photos = body.photos;
 if (!Array.isArray(photos) || photos.length === 0 || photos.length > 20) {
  return res.status(400).json({ error: 'Envía entre 1 y 20 fotos por lote.' });
 }

 const parts = [{
  text:
   `Eres un ingeniero supervisor clasificando ${photos.length} fotos cronológicas de mantenimiento preventivo.\n` +
   `Para cada foto identifica el equipo, si corresponde a ANTES o DESPUES, su calidad (1-10), ` +
   `si es duplicada dentro del lote y una nota técnica breve. Usa exactamente el 'nombre_archivo'.`
 }];

 for (const ph of photos) {
  const name = String(ph?.name || '').slice(0, 220);
  const mime = /^image\/(jpeg|png|webp)$/i.test(String(ph?.mimeType || '')) ? ph.mimeType : 'image/jpeg';
  const data = String(ph?.data || '').replace(/^data:[^;]+;base64,/, '');
  if (!name || !data || data.length > 3500000) {
   return res.status(400).json({ error: `Imagen inválida o demasiado grande en el lote: ${name || 'sin nombre'}.` });
  }
  parts.push({ text: `Archivo: ${name}` });
  parts.push({ inline_data: { mime_type: mime, data } });
 }

 const allowedModels = new Set(['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro']);
 const reqModel = String(body.model || '').trim();
 const model = allowedModels.has(reqModel) ? reqModel : 'gemini-3.5-flash-lite';
 const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

 try {
  const out = await callGeminiWithKeyRotation({
   keys,
   batchIndex: Number.isInteger(body.batchIndex) ? body.batchIndex : undefined,
   url,
   timeoutMs: 55000,
   payload: {
    contents: [{ role: 'user', parts }],
    generationConfig: {
     temperature: 0.1,
     responseMimeType: 'application/json',
     responseSchema: MANTO_CLASSIFY_SCHEMA
    }
   }
  });

  if (!out.ok) {
   const rawMsg = out.data?.error?.message || `Error HTTP ${out.status} de Gemini`;
   return res.status(out.status === 429 || out.status === 503 ? out.status : 502).json({
    error: rawMsg,
    retryable: [429, 500, 502, 503, 504].includes(out.status)
   });
  }

  const textOut = out.data?.candidates?.[0]?.content?.parts?.map(x => x.text || '').join('') || '';
  if (!textOut) return res.status(502).json({ error: 'Gemini no devolvió respuesta para este lote.', retryable: true });
  const parsed = JSON.parse(textOut);
  return res.status(200).json({ resultados: Array.isArray(parsed?.resultados) ? parsed.resultados : [], model });
 } catch (err) {
  const isTimeout = ['TimeoutError', 'AbortError'].includes(err?.name);
  return res.status(504).json({
   error: isTimeout ? 'Gemini tardó demasiado en responder este lote.' : 'Error al procesar respuesta de Gemini.',
   retryable: true
  });
 }
}

async function handleMantoConsolidate(req, res, session, authVerified = false) {
 if (!authVerified) {
  const auth = await verifySessionOnly(session);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
 }

 const keys = collectGeminiKeys(req, 'manto');
 if (!keys.length) {
  return res.status(400).json({
   code: 'MISSING_MANTO_KEY',
   error: 'Configura GEMINI_API_KEY_MANTO (o GEMINI_API_KEY) en Vercel o pégala en el campo API Key de Manto.'
  });
 }

 const body = req.body || {};
 const resumen = Array.isArray(body.resumen_fotos) ? body.resumen_fotos.slice(0, 400) : [];
 if (!resumen.length) return res.status(400).json({ error: 'No hay fotos válidas para consolidar.' });
 const maxFotos = Math.max(1, Math.min(4, parseInt(body.max_fotos, 10) || 2));

 const prompt =
  `Listado cronológico de fotos clasificadas de mantenimiento preventivo:\n` +
  `${JSON.stringify(resumen)}\n\n` +
  `Agrupa por equipo respetando el orden cronológico (si hay varios iguales, numéralos #1, #2, #3...).\n` +
  `Para cada equipo:\n` +
  `- Elige hasta ${maxFotos} mejores 'nombre_archivo' para fotos_antes y hasta ${maxFotos} para fotos_despues.\n` +
  `- Redacta exactamente 3 observaciones técnicas breves y profesionales para ANTES y 3 para DESPUÉS.`;

 const allowedModels = new Set(['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro']);
 const reqModel = String(body.model || '').trim();
 const model = allowedModels.has(reqModel) ? reqModel : 'gemini-3.5-flash-lite';
 const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

 try {
  const out = await callGeminiWithKeyRotation({
   keys,
   url,
   timeoutMs: 55000,
   payload: {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
     temperature: 0.15,
     responseMimeType: 'application/json',
     responseSchema: MANTO_CONSOLIDATE_SCHEMA
    }
   }
  });

  if (!out.ok) {
   const rawMsg = out.data?.error?.message || `Error HTTP ${out.status} de Gemini`;
   return res.status(out.status === 429 || out.status === 503 ? out.status : 502).json({
    error: rawMsg,
    retryable: [429, 500, 502, 503, 504].includes(out.status)
   });
  }

  const textOut = out.data?.candidates?.[0]?.content?.parts?.map(x => x.text || '').join('') || '';
  if (!textOut) return res.status(502).json({ error: 'Gemini no devolvió equipos consolidados.', retryable: true });
  const parsed = JSON.parse(textOut);
  return res.status(200).json({ equipos: Array.isArray(parsed?.equipos) ? parsed.equipos : [], model });
 } catch (err) {
  const isTimeout = ['TimeoutError', 'AbortError'].includes(err?.name);
  return res.status(504).json({
   error: isTimeout ? 'Gemini tardó demasiado al consolidar equipos.' : 'Error al consolidar equipos con Gemini.',
   retryable: true
  });
 }
}


// ============================================================================
// SEGURIDAD EN SERVIDOR PARA CUENTAS DE PROVEEDOR + PUENTE GOOGLE DRIVE FOTOS
// ============================================================================
const SYS_CONFIG_CODE = '__SYS_CONFIG__';
const MANTO_CAL_CODE = '__MANTO_CAL__';
const INTERNAL_CODES = new Set([SYS_CONFIG_CODE, MANTO_CAL_CODE]);

export function normalizeProviderKey(str) {
 return String(str || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toUpperCase()
  .replace(/\s+/g, ' ')
  .trim();
}

export function udaMatchesProvider(u, providerName) {
 if (!u || INTERNAL_CODES.has(u.uda)) return false;
 const target = normalizeProviderKey(providerName);
 if (!target) return false;
 const raw = normalizeProviderKey(u.prov || '');
 if (!raw) return false;
 if (raw === target) return true;
 const parts = raw.split(/[,;/|]+/).map(s => s.trim()).filter(Boolean);
 if (parts.includes(target)) return true;
 // Coincidencia por palabra/token completo sin importar mayúsculas, minúsculas o acentos
 // Ej: si vinculas "euken", detecta "EUKEN", "Euken", "EUKEN SERVICIOS", "ING. EUKEN", etc.
 const escRe = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
 const wordRe = new RegExp('(?:^|[^A-Z0-9])' + escRe + '(?:$|[^A-Z0-9])');
 return wordRe.test(raw);
}

export function sanitizeUdaForProvider(u) {
 return {
  uda: u.uda,
  sucursal: u.sucursal || '',
  cr: u.cr || '',
  os: u.os || '',
  direccion: u.direccion || '',
  region: u.region || '',
  desc: u.desc || '',
  estatus: u.estatus || 'Por certificar',
  tipo: u.tipo || 'General',
  fichero: '',
  prov: u.prov || '',
  encargado: u.encargado || '',
  fAsig: u.fAsig || '',
  fCertProg: u.fCertProg || '',
  fVisitaCert: u.fVisitaCert || '',
  fCert: u.fCert || '',
  fCot: '',
  fIni: u.fIni || '',
  fLim: u.fLim || '',
  fFin: u.fFin || '',
  fFact: '',
  fPago: '',
  folio: '',
  cobro: '',
  alcancesPend: false,
  slaCert: typeof u.slaCert === 'number' ? u.slaCert : 7,
  slaExec: typeof u.slaExec === 'number' ? u.slaExec : 15,
  slaClose: typeof u.slaClose === 'number' ? u.slaClose : 7,
  slaPay: 120,
  accesos: !!u.accesos,
  cert: !!u.cert,
  caratula: !!u.caratula,
  actaIni: !!u.actaIni,
  actaEnt: !!u.actaEnt,
  ppt: !!u.ppt,
  vobo: !!u.vobo,
  costo: 0,
  venta: 0,
  montoAprobado: false,
  comentarios: '',
  documentos: [],
  visitas: Array.isArray(u.visitas) ? u.visitas : []
 };
}

export function parseSysConfigFromUdas(udasArr) {
 const def = {
  providerUsers: {},
  driveWebhookUrl: String(process.env.DRIVE_UPLOAD_WEBHOOK_URL || '').trim(),
  driveWebhookSecret: String(process.env.DRIVE_UPLOAD_SECRET || '').trim()
 };
 if (!Array.isArray(udasArr)) return { config: def, row: null };
 const row = udasArr.find(u => u && u.uda === SYS_CONFIG_CODE) || null;
 if (!row || !row.comentarios) return { config: def, row };
 try {
  const parsed = JSON.parse(row.comentarios);
  if (parsed && typeof parsed === 'object') {
   if (parsed.providerUsers && typeof parsed.providerUsers === 'object' && !Array.isArray(parsed.providerUsers)) {
    for (const [k, v] of Object.entries(parsed.providerUsers)) {
     const cleanU = String(k || '').toLowerCase().trim();
     const cleanP = String(v || '').trim().slice(0, 160);
     if (/^[a-z0-9_.-]{2,40}$/.test(cleanU) && cleanP) def.providerUsers[cleanU] = cleanP;
    }
   }
   if (typeof parsed.driveWebhookUrl === 'string' && parsed.driveWebhookUrl.trim()) {
    def.driveWebhookUrl = parsed.driveWebhookUrl.trim();
   }
   if (typeof parsed.driveWebhookSecret === 'string' && parsed.driveWebhookSecret.trim()) {
    def.driveWebhookSecret = parsed.driveWebhookSecret.trim();
   }
  }
 } catch {}
 return { config: def, row };
}

function buildSysConfigRow(configObj) {
 const payload = {
  providerUsers: configObj.providerUsers || {},
  driveWebhookUrl: String(configObj.driveWebhookUrl || '').trim(),
  driveWebhookSecret: String(configObj.driveWebhookSecret || '').trim()
 };
 return {
  uda: SYS_CONFIG_CODE,
  sucursal: 'SYSTEM CONFIG',
  cr: 'SYS',
  region: 'Baja California',
  desc: 'Configuracion interna del servidor',
  estatus: 'En pausa',
  tipo: 'General',
  fichero: 'Correctivo',
  prov: '',
  encargado: '',
  fAsig: '2026-01-01',
  fCert: '',
  fCot: '',
  fIni: '',
  fLim: '',
  fFin: '',
  fFact: '',
  fPago: '',
  folio: '',
  alcancesPend: false,
  slaCert: 0,
  slaExec: 0,
  slaClose: 0,
  slaPay: 0,
  accesos: false,
  cert: false,
  caratula: false,
  actaIni: false,
  actaEnt: false,
  ppt: false,
  vobo: false,
  costo: 0,
  venta: 0,
  montoAprobado: false,
  comentarios: JSON.stringify(payload),
  visitas: []
 };
}

const PROVIDER_DB_PERMISSIONS = {
 'gantt.view': true,
 'completed.view': false,
 'cancelled.view': false,
 'expenses.view': false,
 'finance.view': false,
 'history.view': false,
 'assignments.create': false,
 'assignments.edit': false,
 'deadlines.edit': false,
 'documents.edit': false,
 'visits.edit': false,
 'finance.edit': false,
 'expenses.create': false,
 'assignments.delete': false,
 'expenses.delete': false,
 'regions.manage': false,
 'documents.view': false,
 'links.add': false,
 'links.delete': false,
 'excel.read': false,
 'excel.apply': false,
 'data.export': false,
 'data.import': false,
 'history.restore': false
};

const PROVIDER_ALLOWED_ACTIONS = new Set([
 'login',
 'logout',
 'session',
 'state',
 'regions',
 'password',
 'provider-photos-list',
 'provider-photo-upload'
]);

async function callEdge(action, payload, session, timeoutMs = 20000) {
 const r = await fetch(EDGE_URL, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action, payload, session }),
  signal: AbortSignal.timeout(timeoutMs)
 });
 const data = await r.json().catch(() => ({}));
 return { ok: r.ok, status: r.status, data };
}

async function fetchSessionAndSysConfig(session) {
 if (!session) return { ok: false, status: 401, error: 'Inicia sesión para continuar.' };
 const st = await callEdge('state', {}, session, 18000);
 if (st.ok && st.data?.account && st.data?.data) {
  const { config, row } = parseSysConfigFromUdas(st.data.data.udas);
  return { ok: true, account: st.data.account, stateData: st.data.data, version: st.data.version, config, sysRow: row };
 }
 // Fallback if user lacks gantt.view (e.g. custom member with only completed.view)
 const sess = await callEdge('session', {}, session, 12000);
 if (!sess.ok || sess.data?.error || sess.data?.enabled === false) {
  return { ok: false, status: sess.status || 401, error: sess.data?.error || 'Sesión expirada.' };
 }
 return {
  ok: true,
  account: sess.data,
  stateData: null,
  version: 0,
  config: parseSysConfigFromUdas([]).config,
  sysRow: null
 };
}

async function saveSysConfigAsAdmin(session, nextConfig, existingRow) {
 const afterRow = buildSysConfigRow(nextConfig);
 const patchRes = await callEdge('patch', {
  requestId: crypto.randomUUID(),
  changes: [{
   kind: 'udas',
   id: SYS_CONFIG_CODE,
   before: existingRow || null,
   after: afterRow
  }]
 }, session, 20000);
 return patchRes;
}

function enrichAccountInfo(account, config) {
 if (!account || typeof account !== 'object') return account;
 const uname = String(account.username || '').toLowerCase().trim();
 const provName = (account.role !== 'admin' && uname && config?.providerUsers?.[uname]) ? config.providerUsers[uname] : '';
 const out = {
  ...account,
  isProvider: Boolean(provName),
  providerName: provName || '',
  driveConfigured: Boolean(config?.driveWebhookUrl && config?.driveWebhookSecret)
 };
 if (out.isProvider) {
  out.permissions = { ...PROVIDER_DB_PERMISSIONS };
 }
 return out;
}

export function stripAndFilterStateData(rawData, account, config) {
 if (!rawData || !Array.isArray(rawData.udas)) return rawData;
 const cleanUdas = rawData.udas.filter(u => u && !INTERNAL_CODES.has(u.uda));
 const uname = String(account?.username || '').toLowerCase().trim();
 const provName = (account?.role !== 'admin' && uname && config?.providerUsers?.[uname]) ? config.providerUsers[uname] : '';
 if (provName) {
  return {
   udas: cleanUdas.filter(u => udaMatchesProvider(u, provName)).map(sanitizeUdaForProvider),
   gastos: []
  };
 }
 return {
  ...rawData,
  udas: cleanUdas
 };
}

function validGoogleScriptUrl(u) {
 try {
  const parsed = new URL(u);
  return parsed.protocol === 'https:' && (
   parsed.hostname === 'script.google.com' ||
   parsed.hostname.endsWith('.googleusercontent.com')
  );
 } catch {
  return false;
 }
}

async function handleAdminDriveConfig(req, res, session) {
 const ctx = await fetchSessionAndSysConfig(session);
 if (!ctx.ok) return res.status(ctx.status).json({ error: ctx.error });
 if (ctx.account.role !== 'admin') return res.status(403).json({ error: 'Solo el administrador puede configurar Google Drive.' });

 const body = req.body || {};
 const subAction = String(body.subAction || 'get');
 if (subAction === 'get') {
  return res.status(200).json({
   driveConfigured: Boolean(ctx.config.driveWebhookUrl && ctx.config.driveWebhookSecret),
   driveWebhookUrl: ctx.config.driveWebhookUrl || '',
   driveWebhookSecretSet: Boolean(ctx.config.driveWebhookSecret),
   usingEnvFallback: Boolean(!ctx.sysRow && process.env.DRIVE_UPLOAD_WEBHOOK_URL)
  });
 }

 const nextUrl = String(body.driveWebhookUrl ?? ctx.config.driveWebhookUrl ?? '').trim();
 const nextSecret = String(body.driveWebhookSecret || '').trim() || ctx.config.driveWebhookSecret || ('itsmaid_' + crypto.randomUUID().replace(/-/g, '').slice(0, 20));
 if (nextUrl && !validGoogleScriptUrl(nextUrl)) {
  return res.status(400).json({ error: 'Ingresa una URL HTTPS válida de Google Apps Script (https://script.google.com/macros/s/.../exec).' });
 }

 const nextConfig = {
  ...ctx.config,
  driveWebhookUrl: nextUrl,
  driveWebhookSecret: nextUrl ? nextSecret : ''
 };

 const saved = await saveSysConfigAsAdmin(session, nextConfig, ctx.sysRow);
 if (!saved.ok || saved.data?.error) {
  return res.status(saved.status || 400).json({ error: saved.data?.error || 'No se pudo guardar la configuración de Drive.' });
 }

 if (subAction === 'test' && nextUrl) {
  try {
   const pingRes = await fetch(nextUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'follow',
    body: JSON.stringify({
     secret: nextSecret,
     action: 'ping'
    }),
    signal: AbortSignal.timeout(18000)
   });
   const pingData = await pingRes.json().catch(() => ({}));
   if (!pingRes.ok || pingData.ok === false) {
    return res.status(400).json({
     error: pingData.error || `Google Apps Script respondió HTTP ${pingRes.status}. Verifica ROOT_FOLDER_ID y WEBHOOK_SECRET.`
    });
   }
   return res.status(200).json({
    ok: true,
    tested: true,
    folderName: pingData.rootName || 'Carpeta raíz conectada',
    driveConfigured: true,
    driveWebhookUrl: nextUrl,
    driveWebhookSecretSet: true
   });
  } catch {
   return res.status(502).json({ error: 'Se guardó la URL, pero no se pudo conectar con Google Apps Script. Revisa que esté publicado con acceso "Cualquier persona".' });
  }
 }

 return res.status(200).json({
  ok: true,
  driveConfigured: Boolean(nextConfig.driveWebhookUrl && nextConfig.driveWebhookSecret),
  driveWebhookUrl: nextConfig.driveWebhookUrl,
  driveWebhookSecretSet: Boolean(nextConfig.driveWebhookSecret)
 });
}

async function handleProviderPhotos(req, res, session, mode) {
 const ctx = await fetchSessionAndSysConfig(session);
 if (!ctx.ok) return res.status(ctx.status).json({ error: ctx.error });
 const account = enrichAccountInfo(ctx.account, ctx.config);

 const body = req.body || {};
 const udaCode = String(body.uda || '').trim();
 if (!udaCode || INTERNAL_CODES.has(udaCode)) {
  return res.status(400).json({ error: 'Código de asignación inválido.' });
 }

 const allUdas = (ctx.stateData?.udas || []).filter(u => u && u.uda !== SYS_CONFIG_CODE);
 const targetUda = allUdas.find(u => u.uda === udaCode);
 if (!targetUda) {
  return res.status(404).json({ error: 'Asignación no encontrada o no disponible para tu cuenta.' });
 }
 if (account.isProvider && !udaMatchesProvider(targetUda, account.providerName)) {
  return res.status(403).json({ error: 'No tienes asignado este servicio.' });
 }

 const webhookUrl = ctx.config.driveWebhookUrl || String(process.env.GDRIVE_WEBHOOK_URL || '').trim();
 const webhookSecret = ctx.config.driveWebhookSecret || String(process.env.GDRIVE_WEBHOOK_TOKEN || '').trim();
 if (!webhookUrl || !webhookSecret) {
  return res.status(200).json({
   ok: false,
   notConfigured: true,
   files: [],
   error: account.role === 'admin'
    ? 'Configura el puente de Google Drive en Ajustes → Evidencias en Google Drive.'
    : 'El almacenamiento fotográfico aún no está habilitado por el administrador.'
  });
 }

 if (mode === 'list') {
  try {
   const r = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify({
     secret: webhookSecret,
     token: webhookSecret,
     action: 'list',
     uda: targetUda.uda,
     sucursal: targetUda.sucursal || '',
     cr: targetUda.cr || ''
    }),
    signal: AbortSignal.timeout(22000)
   });
   const d = await r.json().catch(() => ({}));
   if (!r.ok || d.ok === false) {
    return res.status(502).json({ error: d.error || 'No se pudo consultar la carpeta en Google Drive.' });
   }
   return res.status(200).json({
    ok: true,
    files: Array.isArray(d.files) ? d.files : [],
    folderName: d.folderName || '',
    // Solo cuentas internas ven el link directo a la carpeta de Google Drive
    folderUrl: account.isProvider ? '' : (d.folderUrl || '')
   });
  } catch {
   return res.status(502).json({ error: 'Error de conexión al consultar Google Drive.' });
  }
 }

 if (mode === 'download') {
  if (account.isProvider) {
   return res.status(403).json({ error: 'Descarga directa no habilitada para cuentas de proveedor.' });
  }
  const fileId = String(body.fileId || '').trim();
  if (!fileId || !/^[a-zA-Z0-9_-]{10,120}$/.test(fileId)) {
   return res.status(400).json({ error: 'Identificador de archivo inválido.' });
  }
  try {
   const r = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify({
     secret: webhookSecret,
     token: webhookSecret,
     action: 'download',
     uda: targetUda.uda,
     fileId
    }),
    signal: AbortSignal.timeout(30000)
   });
   const d = await r.json().catch(() => ({}));
   if (!r.ok || d.ok === false || !d.data) {
    return res.status(502).json({ error: d.error || 'No se pudo descargar la foto desde Google Drive.' });
   }
   return res.status(200).json({
    ok: true,
    id: d.id || fileId,
    name: d.name || 'foto.jpg',
    mimeType: d.mimeType || 'image/jpeg',
    data: d.data
   });
  } catch {
   return res.status(504).json({ error: 'Tiempo agotado al descargar la foto desde Google Drive.' });
  }
 }

 // mode === 'upload'
 const origName = String(body.origName || 'foto').trim().slice(0, 120);
 const dhash = String(body.dhash || '').replace(/[^01]/g, '').slice(0, 128);
 const rawB64 = String(body.data || '').replace(/^data:[^;]+;base64,/, '').trim();
 if (!rawB64 || rawB64.length > 3600000) {
  return res.status(400).json({ error: 'Imagen vacía o demasiado pesada (máximo ~2.5 MB comprimida).' });
 }

 try {
  const r = await fetch(webhookUrl, {
   method: 'POST',
   headers: { 'Content-Type': 'text/plain;charset=utf-8' },
   redirect: 'follow',
   body: JSON.stringify({
    secret: webhookSecret,
    token: webhookSecret,
    action: 'upload',
    uda: targetUda.uda,
    sucursal: targetUda.sucursal || '',
    cr: targetUda.cr || '',
    origName,
    dhash,
    autor: account.isProvider ? `${account.username} (${account.providerName})` : account.username,
    data: rawB64
   }),
   signal: AbortSignal.timeout(35000)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.ok === false) {
   return res.status(502).json({ error: d.error || 'Google Drive rechazó la carga de la fotografía.' });
  }
  return res.status(200).json({
   ok: true,
   duplicate: Boolean(d.duplicate),
   file: d.file || null,
   folderName: d.folderName || '',
   folderUrl: account.isProvider ? '' : (d.folderUrl || '')
  });
 } catch {
  return res.status(504).json({ error: 'Tiempo agotado al subir la foto a Google Drive. Reintenta con mejor señal.' });
 }
}


function parseMantoCalFromUdas(udasArr) {
 if (!Array.isArray(udasArr)) return { items: [], row: null };
 const row = udasArr.find(u => u && u.uda === MANTO_CAL_CODE) || null;
 if (!row || !row.comentarios) return { items: [], row };
 try {
  const parsed = JSON.parse(row.comentarios);
  const items = Array.isArray(parsed?.items) ? parsed.items : (Array.isArray(parsed) ? parsed : []);
  return { items, row };
 } catch {
  return { items: [], row };
 }
}

function buildMantoCalRow(items) {
 return {
  uda: MANTO_CAL_CODE,
  sucursal: 'MANTO CALENDARIO',
  cr: 'MNT',
  region: 'Baja California',
  desc: 'Agenda de levantamientos Manto',
  estatus: 'En pausa',
  tipo: 'General',
  fichero: 'Preventivo',
  prov: '',
  encargado: '',
  fAsig: '2026-01-01',
  fCert: '',
  fCot: '',
  fIni: '',
  fLim: '',
  fFin: '',
  fFact: '',
  fPago: '',
  folio: '',
  alcancesPend: false,
  slaCert: 0,
  slaExec: 0,
  slaClose: 0,
  slaPay: 0,
  accesos: false,
  cert: false,
  caratula: false,
  actaIni: false,
  actaEnt: false,
  ppt: false,
  vobo: false,
  costo: 0,
  venta: 0,
  montoAprobado: false,
  comentarios: JSON.stringify({ items }),
  visitas: []
 };
}

async function handleMantoLevantamientos(req, res, session) {
 const ctx = await fetchSessionAndSysConfig(session);
 if (!ctx.ok) return res.status(ctx.status).json({ error: ctx.error });
 const account = enrichAccountInfo(ctx.account, ctx.config);
 if (account.isProvider) {
  return res.status(403).json({ error: 'Módulo no habilitado para cuentas de proveedor.' });
 }

 const { items, row } = parseMantoCalFromUdas(ctx.stateData?.udas || []);
 const body = req.body || {};
 const subAction = String(body.subAction || 'list');

 if (subAction === 'list') {
  return res.status(200).json({ ok: true, items });
 }

 let nextItems = [...items];
 if (subAction === 'upsert') {
  const raw = body.item || {};
  const cliente = String(raw.cliente || '').trim().slice(0, 180);
  const fecha = String(raw.fecha || '').trim();
  const hora = String(raw.hora || '').trim();
  const direccion = String(raw.direccion || '').trim().slice(0, 600);
  const descripcion = String(raw.descripcion || '').trim().slice(0, 1500);
  if (!cliente) return res.status(400).json({ error: 'Escribe el nombre del cliente.' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return res.status(400).json({ error: 'Selecciona una fecha válida.' });
  if (hora && !/^\d{2}:\d{2}$/.test(hora)) return res.status(400).json({ error: 'Hora inválida.' });

  const id = String(raw.id || '').trim() || ('ml_' + crypto.randomUUID().slice(0, 12));
  const nowIso = new Date().toISOString();
  const entry = {
   id,
   cliente,
   fecha,
   hora,
   direccion,
   descripcion,
   updatedBy: account.username,
   updatedAt: nowIso
  };
  const idx = nextItems.findIndex(x => x && x.id === id);
  if (idx >= 0) nextItems[idx] = { ...nextItems[idx], ...entry };
  else nextItems.push(entry);
 } else if (subAction === 'delete') {
  const delId = String(body.id || '').trim();
  if (!delId) return res.status(400).json({ error: 'Falta el identificador del levantamiento.' });
  nextItems = nextItems.filter(x => x && x.id !== delId);
 } else {
  return res.status(400).json({ error: 'Operación no válida.' });
 }

 nextItems.sort((a, b) => (a.fecha || '').localeCompare(b.fecha || '') || (a.hora || '99:99').localeCompare(b.hora || '99:99'));
 const afterRow = buildMantoCalRow(nextItems);
 const patchRes = await callEdge('patch', {
  requestId: crypto.randomUUID(),
  changes: [{
   kind: 'udas',
   id: MANTO_CAL_CODE,
   before: row || null,
   after: afterRow
  }]
 }, session, 20000);

 if (!patchRes.ok || patchRes.data?.error) {
  return res.status(patchRes.status || 400).json({
   error: patchRes.data?.error || 'No se pudo guardar el levantamiento en el servidor.'
  });
 }
 return res.status(200).json({ ok: true, items: nextItems });
}



async function handleExpedienteDrive(req, res, session) {
 const ctx = await fetchSessionAndSysConfig(session);
 if (!ctx.ok) return res.status(ctx.status).json({ error: ctx.error });
 const account = enrichAccountInfo(ctx.account, ctx.config);
 if (account.isProvider) {
  return res.status(403).json({ error: 'Expediente documental no habilitado para cuentas de proveedor.' });
 }

 const webhookUrl = String(process.env.GDRIVE_WEBHOOK_URL || ctx.config.driveWebhookUrl || '').trim();
 const webhookToken = String(process.env.GDRIVE_WEBHOOK_TOKEN || ctx.config.driveWebhookSecret || '').trim();
 if (!webhookUrl || !webhookToken) {
  return res.status(500).json({ error: 'Faltan GDRIVE_WEBHOOK_URL o GDRIVE_WEBHOOK_TOKEN en Vercel.' });
 }

 const body = req.body || {};
 const subAction = String(body.subAction || 'list').trim().toLowerCase();
 const allUdas = (ctx.stateData?.udas || []).filter(u => u && u.uda !== SYS_CONFIG_CODE);

 if (subAction === 'batch-sync') {
  const reqItems = Array.isArray(body.items) ? body.items.slice(0, 60) : [];
  const cleanItems = reqItems
   .map(x => ({
    uda: String(x && x.uda || '').trim().slice(0, 80),
    sucursal: String(x && x.sucursal || '').trim().slice(0, 120),
    cr: String(x && x.cr || '').trim().slice(0, 40)
   }))
   .filter(x => x.uda && !INTERNAL_CODES.has(x.uda));
  try {
   const r = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify({
     token: webhookToken,
     secret: webhookToken,
     tipo: 'expediente',
     action: 'batch-sync',
     items: cleanItems
    }),
    signal: AbortSignal.timeout(45000)
   });
   const d = await r.json().catch(() => ({}));
   if (!r.ok || d.ok === false) {
    return res.status(502).json({ error: d.error || 'No se pudo sincronizar el lote de expedientes.' });
   }
   return res.status(200).json(d);
  } catch {
   return res.status(502).json({ error: 'Tiempo agotado al sincronizar lote de expedientes.' });
  }
 }

 const udaCode = String(body.uda || '').trim();
 if (!udaCode || INTERNAL_CODES.has(udaCode)) {
  return res.status(400).json({ error: 'Código de asignación inválido.' });
 }

 const targetUda = allUdas.find(u => u.uda === udaCode) || {
  uda: udaCode,
  sucursal: String(body.sucursal || '').trim(),
  cr: String(body.cr || '').trim()
 };

 const payload = {
  token: webhookToken,
  secret: webhookToken,
  tipo: 'expediente',
  action: subAction,
  uda: targetUda.uda,
  sucursal: targetUda.sucursal || '',
  cr: targetUda.cr || ''
 };

 if (subAction === 'upload') {
  const slot = String(body.slot || 'extras').trim().slice(0, 40);
  const kind = String(body.kind || 'file').trim().slice(0, 20);
  const name = String(body.name || 'archivo').trim().slice(0, 140);
  const mimeType = String(body.mimeType || 'application/octet-stream').trim().slice(0, 120);
  const base64 = String(body.base64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!base64 || base64.length > 4800000) {
   return res.status(400).json({ error: 'El archivo está vacío o supera el límite de envío estándar.' });
  }
  payload.slot = slot;
  payload.kind = kind;
  payload.name = name;
  payload.mimeType = mimeType;
  payload.base64 = base64;
  payload.autor = account.username || 'operacion';
 } else if (subAction === 'chunk-upload') {
  const slot = String(body.slot || 'extras').trim().slice(0, 40);
  const kind = String(body.kind || 'file').trim().slice(0, 20);
  const name = String(body.name || 'archivo').trim().slice(0, 140);
  const mimeType = String(body.mimeType || 'application/octet-stream').trim().slice(0, 120);
  const uploadId = String(body.uploadId || '').trim().slice(0, 80);
  const chunkIndex = Math.max(0, parseInt(body.chunkIndex, 10) || 0);
  const totalChunks = Math.max(1, parseInt(body.totalChunks, 10) || 1);
  const base64 = String(body.base64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!uploadId || !base64 || base64.length > 4800000) {
   return res.status(400).json({ error: 'Fragmento inválido o demasiado grande.' });
  }
  payload.slot = slot;
  payload.kind = kind;
  payload.name = name;
  payload.mimeType = mimeType;
  payload.uploadId = uploadId;
  payload.chunkIndex = chunkIndex;
  payload.totalChunks = totalChunks;
  payload.base64 = base64;
  payload.autor = account.username || 'operacion';
 } else if (subAction === 'direct-config') {
  return res.status(200).json({
   ok: true,
   webhookUrl: webhookUrl,
   token: webhookToken,
   autor: account.username || 'operacion'
  });
 } else if (subAction === 'share-preview' || subAction === 'delete') {
  const fileId = String(body.fileId || '').trim();
  if (!fileId || !/^[a-zA-Z0-9_-]{10,120}$/.test(fileId)) {
   return res.status(400).json({ error: 'Identificador de archivo inválido.' });
  }
  payload.fileId = fileId;
 }

 try {
  const r = await fetch(webhookUrl, {
   method: 'POST',
   headers: { 'Content-Type': 'text/plain;charset=utf-8' },
   redirect: 'follow',
   body: JSON.stringify(payload),
   signal: AbortSignal.timeout(35000)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.ok === false) {
   return res.status(502).json({ error: d.error || 'Error al sincronizar el expediente con Google Drive.' });
  }
  return res.status(200).json(d);
 } catch (err) {
  return res.status(504).json({ error: 'Tiempo agotado al conectar con Google Drive. Intenta de nuevo.' });
 }
}

async function handleGastosDriveUpload(req, res, session) {
 const ctx = await fetchSessionAndSysConfig(session);
 if (!ctx.ok) return res.status(ctx.status).json({ error: ctx.error });
 const account = enrichAccountInfo(ctx.account, ctx.config);
 if (account.isProvider) {
  return res.status(403).json({ error: 'Módulo de gastos no habilitado para cuentas de proveedor.' });
 }

 const webhookUrl = String(process.env.GDRIVE_WEBHOOK_URL || '').trim();
 const webhookToken = String(process.env.GDRIVE_WEBHOOK_TOKEN || '').trim();
 if (!webhookUrl || !webhookToken) {
  return res.status(500).json({
   error: 'Faltan GDRIVE_WEBHOOK_URL o GDRIVE_WEBHOOK_TOKEN en Vercel (Environment Variables).'
  });
 }

 const body = req.body || {};
 const asignacion = String(body.asignacion || 'SIN_ASIGNACION').trim().slice(0, 120);
 const gastoNombre = String(body.gastoNombre || body.concepto || 'gasto').trim().slice(0, 120);
 const gastoId = String(body.gastoId || '').trim().slice(0, 80);
 const files = Array.isArray(body.files) ? body.files.slice(0, 10) : [];
 if (!files.length) {
  return res.status(400).json({ error: 'No se recibieron archivos para subir.' });
 }

 const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
 const prepared = files.map(f => {
  const rawMime = String(f.mimeType || '').toLowerCase().trim();
  const name = String(f.name || '').trim().slice(0, 120);
  const isPdf = rawMime === 'application/pdf' || /\.pdf$/i.test(name);
  const mimeType = isPdf ? 'application/pdf' : (allowedTypes.has(rawMime) ? rawMime : 'image/jpeg');
  const base64 = String(f.base64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  return { name, mimeType, base64 };
 }).filter(f => f.base64);

 if (!prepared.length) {
  return res.status(400).json({ error: 'Los archivos enviados están vacíos o no son válidos.' });
 }

 try {
  const r = await fetch(webhookUrl, {
   method: 'POST',
   headers: { 'Content-Type': 'text/plain;charset=utf-8' },
   redirect: 'follow',
   body: JSON.stringify({
    token: webhookToken,
    tipo: 'gasto',
    asignacion,
    gastoId,
    gastoNombre,
    files: prepared
   }),
   signal: AbortSignal.timeout(30000)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.ok === false) {
   return res.status(502).json({ error: d.error || 'Error al subir evidencia a Google Drive.' });
  }
  return res.status(200).json({
   ok: true,
   folderId: d.folderId || '',
   files: Array.isArray(d.files) ? d.files : []
  });
 } catch (err) {
  return res.status(502).json({ error: err?.message || 'Error de conexión con Google Drive.' });
 }
}

export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 res.setHeader('X-Content-Type-Options','nosniff');
 if(req.method!=='POST')return res.status(405).json({error:'Método no permitido.'});
 const origin=req.headers.origin;
 if(origin&&new URL(origin).host!==req.headers.host)return res.status(403).json({error:'Origen no permitido.'});
 const action=new URL(req.url,'https://'+req.headers.host).pathname.split('/').filter(Boolean).at(-1);
 const session=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('__Host-bbva_session='))?.slice('__Host-bbva_session='.length)||'';

 if(action==='admin-drive-config')return handleAdminDriveConfig(req,res,session);
 if(action==='provider-photos-list')return handleProviderPhotos(req,res,session,'list');
 if(action==='provider-photo-upload')return handleProviderPhotos(req,res,session,'upload');
 if(action==='provider-photo-download')return handleProviderPhotos(req,res,session,'download');
 if(action==='manto-levantamientos')return handleMantoLevantamientos(req,res,session);
 if(action==='gastos-drive-upload')return handleGastosDriveUpload(req,res,session);
 if(action==='expediente-drive')return handleExpedienteDrive(req,res,session);

 // Bloquear IA a cuentas de proveedor verificando su perfil primero
 if(['classify-photos','manto-classify','manto-consolidate'].includes(action)){
  const ctx=await fetchSessionAndSysConfig(session);
  if(!ctx.ok)return res.status(ctx.status).json({error:ctx.error});
  const acc=enrichAccountInfo(ctx.account,ctx.config);
  if(acc.isProvider)return res.status(403).json({error:'Módulo no habilitado para cuentas de proveedor.'});
  if(action==='classify-photos')return handleClassifyPhotos(req,res,session,true);
  if(action==='manto-classify')return handleMantoClassify(req,res,session,true);
  if(action==='manto-consolidate')return handleMantoConsolidate(req,res,session,true);
 }

 if(!['login','logout','session','state','save','users','password','user-create','user-delete','patch','history','history-detail','restore','import','export','user-permissions','regions','region-add'].includes(action)){
  return res.status(404).json({error:'Acción no disponible.'});
 }

 try{
  let preCtx=null;
  let outgoingPayload={...(req.body||{})};

  // Verificar candado en servidor antes de reenviar acciones sensibles
  if(action!=='login'&&action!=='logout'){
   preCtx=await fetchSessionAndSysConfig(session);
   if(!preCtx.ok){
    if(preCtx.status===401)res.setHeader('Set-Cookie','__Host-bbva_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0');
    return res.status(preCtx.status).json({error:preCtx.error});
   }
   const callerAcc=enrichAccountInfo(preCtx.account,preCtx.config);
   if(callerAcc.isProvider){
    if(!PROVIDER_ALLOWED_ACTIONS.has(action)){
     return res.status(403).json({error:'Acceso restringido a tus servicios asignados.',account:callerAcc});
    }
    if(action==='password'){
     outgoingPayload.username=callerAcc.username;
    }
   }

   // Evitar que nadie edite o elimine __SYS_CONFIG__ directamente por patch
   if(action==='patch'&&Array.isArray(outgoingPayload.changes)){
    if(outgoingPayload.changes.some(c=>c&&INTERNAL_CODES.has(c.id))){
     return res.status(403).json({error:'Registro interno protegido.'});
    }
   }

   // Preservar registros internos (__SYS_CONFIG__ y __MANTO_CAL__) en importaciones o guardados completos
   if((action==='save'||action==='import')&&outgoingPayload.data&&Array.isArray(outgoingPayload.data.udas)){
    const mantoRow=(preCtx.stateData?.udas||[]).find(u=>u&&u.uda===MANTO_CAL_CODE)||null;
    const withoutInternal=outgoingPayload.data.udas.filter(u=>u&&!INTERNAL_CODES.has(u.uda));
    const keep=[preCtx.sysRow,mantoRow].filter(Boolean);
    outgoingPayload={...outgoingPayload,data:{...outgoingPayload.data,udas:[...withoutInternal,...keep]}};
   }

   // En creación o edición de permisos de usuario: si es Proveedor, forzar permisos mínimos de BD
   if((action==='user-create'||action==='user-permissions')&&callerAcc.role==='admin'){
    const isProv=Boolean(outgoingPayload.isProvider);
    const provLabel=String(outgoingPayload.providerName||'').trim().slice(0,160);
    if(isProv&&!provLabel){
     return res.status(400).json({error:'Escribe el nombre del proveedor asignado para vincular sus servicios.'});
    }
    if(isProv){
     outgoingPayload.permissions={...PROVIDER_DB_PERMISSIONS};
    }
    delete outgoingPayload.isProvider;
    delete outgoingPayload.providerName;
   }
  }

  // Optimización: si la acción es 'state' o 'session' y ya obtuvimos preCtx completo, responder directo sin doble llamada
  if(action==='session'&&preCtx){
   return res.status(200).json(enrichAccountInfo(preCtx.account,preCtx.config));
  }
  if(action==='state'&&preCtx&&preCtx.stateData){
   const enriched=enrichAccountInfo(preCtx.account,preCtx.config);
   return res.status(200).json({
    version:preCtx.version,
    data:stripAndFilterStateData(preCtx.stateData,preCtx.account,preCtx.config),
    account:enriched
   });
  }

  const upstream=await fetch(EDGE_URL,{
   method:'POST',
   headers:{'Content-Type':'application/json'},
   body:JSON.stringify({action,payload:outgoingPayload,session}),
   signal:AbortSignal.timeout(25000)
  });
  const data=await upstream.json();

  if(action==='login'&&upstream.ok&&data.session){
   const newToken=data.session;
   res.setHeader('Set-Cookie',`__Host-bbva_session=${newToken}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800`);
   delete data.session;
   const loginCtx=await fetchSessionAndSysConfig(newToken);
   const enrichedLogin=loginCtx.ok?enrichAccountInfo(data,loginCtx.config):data;
   return res.status(200).json(enrichedLogin);
  }

  if(action==='logout'||upstream.status===401){
   res.setHeader('Set-Cookie','__Host-bbva_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0');
  }
  if(!upstream.ok)return res.status(upstream.status).json(data);

  // Actualizar vínculo de proveedor en __SYS_CONFIG__ cuando admin crea/edita/borra usuarios
  let activeConfig=preCtx?preCtx.config:parseSysConfigFromUdas([]).config;
  let activeSysRow=preCtx?preCtx.sysRow:null;

  if(preCtx&&preCtx.account.role==='admin'&&['user-create','user-permissions','user-delete'].includes(action)){
   const targetU=String((req.body||{}).username||'').toLowerCase().trim();
   if(targetU){
    const nextMap={...(activeConfig.providerUsers||{})};
    if(action==='user-delete'){
     delete nextMap[targetU];
    }else if(Boolean((req.body||{}).isProvider)){
     nextMap[targetU]=String((req.body||{}).providerName||'').trim().slice(0,160);
    }else if('isProvider' in (req.body||{})){
     delete nextMap[targetU];
    }
    if(JSON.stringify(nextMap)!==JSON.stringify(activeConfig.providerUsers||{})){
     const nextCfg={...activeConfig,providerUsers:nextMap};
     const savedSys=await saveSysConfigAsAdmin(session,nextCfg,activeSysRow);
     if(savedSys.ok&&savedSys.data?.data){
      const parsedNew=parseSysConfigFromUdas(savedSys.data.data.udas);
      activeConfig=parsedNew.config;
      activeSysRow=parsedNew.row;
     }
    }
   }
  }

  if(action==='users'&&Array.isArray(data.users)&&preCtx?.account.role==='admin'){
   data.users=data.users.map(u=>{
    const pName=activeConfig.providerUsers?.[u.u]||'';
    return {...u,isProvider:Boolean(pName),providerName:pName};
   });
  }

  if(data.data&&Array.isArray(data.data.udas)){
   const parsedHere=parseSysConfigFromUdas(data.data.udas);
   if(parsedHere.row)activeConfig=parsedHere.config;
   data.data=stripAndFilterStateData(data.data,data.account||preCtx?.account,activeConfig);
  }
  if(action==='export'&&data.data&&Array.isArray(data.data.udas)){
   data.data.udas=data.data.udas.filter(u=>u&&!INTERNAL_CODES.has(u.uda));
  }
  if(action==='history'&&Array.isArray(data.entries)){
   data.entries=data.entries
    .map(e=>({...e,records:(e.records||[]).filter(r=>!INTERNAL_CODES.has(r.id))}))
    .filter(e=>e.records.length>0||e.count===0);
  }
  if(action==='history-detail'&&Array.isArray(data.changes)){
   data.changes=data.changes.filter(c=>!INTERNAL_CODES.has(c.id));
  }
  if(data.account){
   data.account=enrichAccountInfo(data.account,activeConfig);
  }
  return res.status(upstream.status).json(data);
 }catch{
  return res.status(502).json({error:'No se pudo conectar al servidor. Tus cambios siguen en esta pestaña; reintenta guardar.'});
 }
}
