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

async function handleClassifyPhotos(req, res, session) {
 if (!session) return res.status(401).json({ error: 'Inicia sesión para usar Fotos IA.' });

 try {
  const authRes = await fetch(EDGE_URL, {
   method: 'POST',
   headers: { 'Content-Type': 'application/json' },
   body: JSON.stringify({ action: 'session', payload: {}, session }),
   signal: AbortSignal.timeout(12000)
  });
  const authData = await authRes.json();
  if (!authRes.ok || authData.error || authData.enabled === false) {
   return res.status(401).json({ error: 'Tu sesión expiró. Recarga e inicia sesión nuevamente.' });
  }
 } catch {
  return res.status(502).json({ error: 'No se pudo verificar tu sesión con el servidor.' });
 }

 const body = req.body || {};
 const headerKey = String(req.headers['x-gemini-key'] || '').trim();
 const apiKey = String(process.env.GEMINI_API_KEY || headerKey || '').trim();
 if (!apiKey || apiKey === 'TU_API_KEY_AQUI') {
  return res.status(400).json({
   code: 'MISSING_GEMINI_KEY',
   error: 'Configura GEMINI_API_KEY en Vercel (Settings → Environment Variables) o pégala temporalmente en el panel de Fotos IA.'
  });
 }

 const catalog = (body.catalog && typeof body.catalog === 'object' && !Array.isArray(body.catalog)) ? body.catalog : {};
 const catalogEntries = Object.entries(catalog).slice(0, 250);
 const photos = body.photos;
 if (!Array.isArray(photos) || photos.length < 1 || photos.length > 12) {
  return res.status(400).json({ error: 'Cada lote debe incluir entre 1 y 12 fotos.' });
 }

 let bloqueCatalogo = '';
 if (catalogEntries.length > 0) {
  const textoCatalogo = catalogEntries
   .map(([k, v]) => `- CLAVE '${String(k).slice(0, 80)}': ${String(v).slice(0, 500)}`)
   .join('\n');
  bloqueCatalogo = `Clasifica cada una de las siguientes ${photos.length} imágenes en TODOS los conceptos de esta lista que la foto pueda defender visualmente:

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
  bloqueCatalogo = `Analiza las siguientes ${photos.length} imágenes para armar un reporte fotográfico de obra.
No hay catálogo de conceptos en esta pasada, así que deja 'asignaciones' como lista vacía [].`;
 }

 const prompt = `Eres un ingeniero residente de obra revisando evidencia fotográfica de remodelación y mantenimiento en sucursales bancarias BBVA.
${bloqueCatalogo}

Reglas obligatorias para TODAS las fotos:
- 'es_evidencia_obra': True si es fotografía real de obra, fachada, instalaciones, trabajos, avance o plano técnico. False si es captura de pantalla de WhatsApp, documento escaneado, hoja impresa, ticket/factura, meme o foto ajena a la obra.
- 'fecha_foto': Lee con precisión la fecha y hora impresa en la marca de agua de la esquina (ej. '3 nov 2026, 6:37:54 p.m.' -> '2026-11-03 18:37:54'; '4 nov 2026 3:59:00 a.m.' -> '2026-11-04 03:59:00'). Si no tiene marca de agua, deja ''.
- 'descripcion': Descripción visual corta (máximo 12 palabras).
- 'tipo_bloque': 'CROQUIS' si es plano/layout con ubicaciones; 'REPORTE' si es foto real en sitio.
- 'es_duplicada': True si dentro de este mismo lote hay otra foto casi idéntica del mismo ángulo y avance (marca la menos clara como duplicada).
- Si 'es_evidencia_obra' es False, deja 'asignaciones' vacía [].
- Devuelve un resultado por cada archivo usando su nombre exacto.`;

 const parts = [{ text: prompt }];
 for (const p of photos) {
  const name = String(p?.name || '').trim();
  const b64 = String(p?.data || '').replace(/^data:[^;]+;base64,/, '').trim();
  const mime = String(p?.mimeType || 'image/jpeg');
  if (!name || !b64 || b64.length > 2600000) {
   return res.status(400).json({ error: `Imagen inválida o demasiado grande en el lote: ${name || 'sin nombre'}` });
  }
  parts.push({ text: `Archivo: ${name}` });
  parts.push({ inlineData: { mimeType: mime, data: b64 } });
 }

 const allowedModels = new Set(['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite']);
 const reqModel = String(body.model || '').trim();
 const model = allowedModels.has(reqModel) ? reqModel : String(process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
 const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

 try {
  const gRes = await fetch(url, {
   method: 'POST',
   headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
   body: JSON.stringify({
    contents: [{ role: 'user', parts }],
    generationConfig: {
     temperature: 0.1,
     responseMimeType: 'application/json',
     responseSchema: PHOTO_RESPONSE_SCHEMA
    }
   }),
   signal: AbortSignal.timeout(55000)
  });

  const gData = await gRes.json().catch(() => ({}));
  if (!gRes.ok) {
   const rawMsg = gData?.error?.message || `Error HTTP ${gRes.status} de Gemini`;
   return res.status(gRes.status === 429 || gRes.status === 503 ? gRes.status : 502).json({
    error: rawMsg,
    retryable: [429, 500, 502, 503, 504].includes(gRes.status)
   });
  }

  const textOut = gData?.candidates?.[0]?.content?.parts?.map(x => x.text || '').join('') || '';
  if (!textOut) {
   return res.status(502).json({ error: 'Gemini no devolvió contenido clasificable para este lote.', retryable: true });
  }
  const parsed = JSON.parse(textOut);
  const resultados = Array.isArray(parsed?.resultados) ? parsed.resultados : [];
  return res.status(200).json({ resultados, model });
 } catch (err) {
  const isTimeout = ['TimeoutError', 'AbortError'].includes(err?.name);
  return res.status(504).json({
   error: isTimeout ? 'Gemini tardó demasiado en responder este lote.' : 'Error al procesar respuesta de Gemini.',
   retryable: true
  });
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
 if(action==='classify-photos')return handleClassifyPhotos(req,res,session);
 if(!['login','logout','session','state','save','users','password','user-create','user-delete','patch','history','history-detail','restore','import','export','user-permissions','regions','region-add'].includes(action))return res.status(404).json({error:'Acción no disponible.'});
 try{
  const upstream=await fetch(EDGE_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,payload:req.body||{},session}),signal:AbortSignal.timeout(25000)});
  const data=await upstream.json();
  if(action==='login'&&upstream.ok&&data.session){
   res.setHeader('Set-Cookie',`__Host-bbva_session=${data.session}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800`);
   delete data.session;
  }
  if(action==='logout'||upstream.status===401)res.setHeader('Set-Cookie','__Host-bbva_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0');
  return res.status(upstream.status).json(data);
 }catch{return res.status(502).json({error:'No se pudo conectar al servidor. Tus cambios siguen en esta pestaña; reintenta guardar.'});}
}
