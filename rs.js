// =====================================================================
// Resi: lee las respuestas a los SMS de Texi y les da seguimiento.
// · Usa la MISMA cuenta de Lofty que Texi (su API key, "txKey").
// · Cada N minutos busca textos que entraron (GET /v2.0/communication/agent?type=TEXT)
//   y lee la conversación de cada lead (GET /v1.0/communication/text?leadId=).
// · Clasifica la respuesta (interesado, pregunta, más adelante, no, baja, número
//   equivocado, enojado) con reglas y, si Capi tiene API key, con Claude.
// · Escribe un borrador de respuesta. NADA se manda sin tu OK.
// · Deja una nota en Lofty con lo que contestó (si está prendido) y avisa a Capi
//   cuando alguien está interesado.
// · Las bajas y números equivocados se le pasan a Texi para que no les vuelva a escribir.
// · Seguimiento: si le contestaste y no volvió a escribir en N días, te lo pone en
//   “Seguimiento” con un borrador; los de “más adelante” vuelven en ~90 días.
// =====================================================================
// ---------- Resi o Resi 2 (v1.110.0: una cuenta de Lofty cada uno) ----------
// Resi (rs.html): cuenta de Texi y Compri ("txKey"): las respuestas a los SMS de Texi (Sellers) y de Compri (Buyers).
// Resi 2 (rc.html): cuenta de Texi 2 ("t2Key", OTRA cuenta de Lofty): las respuestas a los SMS de Texi 2.
// Es el mismo código: en Resi 2 cada dato "rs…" se guarda como "rc…", "txEnviados" es "t2Enviados" y "txKey" es "t2Key".
const YO = document.documentElement.dataset.mod === "rc" ? "rc" : "rs";
const CTA = YO === "rc" ? { llave: "t2Key", cuenta: "t2", nombre: "Texi 2" } : { llave: "txKey", cuenta: "tx", nombre: "Texi y Compri" };
const MI_AGENTE = YO === "rc" ? "t2" : "tx", NOMBRE = YO === "rc" ? "Resi 2" : "Resi", AGENTE_SMS = YO === "rc" ? "Texi 2" : "Texi";
const RC_LLAVES = { txEnviados: "t2Enviados", txKey: "t2Key" };
const RENOMBRA = (k) => (YO !== "rc" ? k : /^rs[A-Z]/.test(k) ? "rc" + k.slice(2) : RC_LLAVES[k] || k);
const VUELVE = (k) => { if (YO !== "rc") return k; if (/^rc[A-Z]/.test(k)) return "rs" + k.slice(2); if (/^rs[A-Z]/.test(k)) return "otro:" + k;
  const de = Object.keys(RC_LLAVES).find((x) => RC_LLAVES[x] === k); return de || (RC_LLAVES[k] ? "otro:" + k : k); };
// el lead es Buyer (de Compri) o Seller: cambia las preguntas que califican y la nota en Lofty
const tipoDe = (c) => (c && c.tipo) || "seller";
const almacen = {
  async get(keys) {
    const r = await chrome.storage.local.get([].concat(keys).map(RENOMBRA));
    return Object.fromEntries(Object.entries(r).map(([k, v]) => [VUELVE(k), v]));
  },
  set: (obj) => chrome.storage.local.set(Object.fromEntries(Object.entries(obj).map(([k, v]) => [RENOMBRA(k), v]))),
};
const cambiosMios = (ch) => Object.fromEntries(Object.entries(ch).map(([k, v]) => [VUELVE(k), v]));
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ver = (t) => { $("status").textContent = t; };
const decir = (t, nivel) => { ver(t); window.svLog && svLog(t, nivel); };
const hoy = () => new Date().toLocaleDateString("en-CA");
const fecha = (ms) => ms ? new Date(ms).toLocaleString("es-MX", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
const tc = (s) => String(s || "").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const D = 864e5, H = 36e5;

const LADAS_CA = new Set("209 213 279 310 323 341 350 369 408 415 424 442 510 530 559 562 619 626 628 650 657 661 669 707 714 747 760 805 818 820 831 840 858 909 916 925 949 951".split(" "));
const digitos = (t) => { let d = String(t || "").replace(/\D/g, ""); if (d.length === 11 && d[0] === "1") d = d.slice(1); return d; };
const esCA = (t) => { const d = digitos(t); return d.length === 10 && LADAS_CA.has(d.slice(0, 3)); };
const bonito = (d) => `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;

const DEF = { auto: true, cadaMin: 10, ia: true, notas: true, diasSeg: 3, horasAviso: 2, etapaBaja: "No Active Plans", verNumero: false,
  // Fase Anna 2 (Resi con IA)
  // v1.111.0: cada Resi se presenta como el dueño de su cuenta de Lofty (Texi y Compri = Daniel; Texi 2 = Mark)
  nombre: YO === "rc" ? "Mark" : "Daniel", asistente: false, aprobar: true, etapaCaliente: "Hot", etapaTibio: "Warm" };
const CAT = {
  caliente: { txt: "Caliente", cls: "bad", orden: -2 },
  sensible: { txt: "Para ti (legal / financiamiento / herencia)", cls: "bad", orden: -1 },
  interesado: { txt: "Interesado", cls: "ok", orden: 0 },
  pregunta: { txt: "Pregunta", cls: "wait", orden: 1 },
  seguimiento: { txt: "Seguimiento", cls: "seg", orden: 2 },
  mas_tarde: { txt: "Más adelante", cls: "seg", orden: 3 },
  otro: { txt: "Revisar", cls: "wait", orden: 4 },
  no: { txt: "No interesado", cls: "gris", orden: 5 },
  equivocado: { txt: "Número equivocado", cls: "gris", orden: 6 },
  enojado: { txt: "Enojado", cls: "bad", orden: 7 },
  baja: { txt: "Baja (STOP)", cls: "bad", orden: 8 },
};
const CAT_EN = { caliente: "Hot lead", sensible: "Handed to agent (legal / financing / probate question)", interesado: "Interested", pregunta: "Question", seguimiento: "Follow-up", mas_tarde: "Maybe later", otro: "Needs review", no: "Not interested", equivocado: "Wrong number", enojado: "Upset", baja: "Opt-out (STOP)" }; // para la nota en Lofty (en inglés)
const SIN_RESPUESTA = new Set(["equivocado", "enojado", "baja"]); // a estos no se les escribe
// A los que dicen "No", "No thanks" o "Not right now": se les pregunta si se les puede contactar el próximo año
const NEXT_YEAR = { en: "Would it be helpful if I checked back with you next year?", es: "¿Le serviría si le vuelvo a contactar el próximo año?" };
let cfg = { ...DEF }, casos = {}, corriendo = false, filtro = "abiertos", timer = null;

// ---------- API de Lofty (la cuenta de este Resi) ----------
async function api(path, opts = {}) {
  const { txKey } = await almacen.get("txKey");
  if (!txKey) throw Object.assign(new Error(`Falta la API key de la cuenta de Lofty de ${CTA.nombre} (ponla en la pestaña de ${YO === "rc" ? "Texi 2" : "Texi o de Compri"}).`), { sinKey: true });
  let r;
  for (let intento = 0; ; intento++) {
    r = await fetch("https://api.lofty.com" + path, {
      method: opts.method || "GET",
      headers: { Authorization: "token " + txKey, "X-Error-Status": "true", ...(opts.body ? { "Content-Type": "application/json" } : {}) },
      ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
    });
    if (r.status !== 429 || intento >= 4) break;
    const ra = parseInt(r.headers.get("Retry-After") || "", 10);
    await sleep(ra > 0 ? ra * 1000 : 2000 * 2 ** intento);
  }
  const cuerpo = await r.text();
  let d = {}; try { d = cuerpo ? JSON.parse(cuerpo) : {}; } catch (e) { d = { message: cuerpo }; }
  if (!r.ok) throw Object.assign(new Error(`Lofty respondió ${r.status}` + (d.message ? `: ${String(d.message).slice(0, 140)}` : "")), { status: r.status });
  return d;
}
const filas = (d) => (Array.isArray(d) ? d : d.data || d.texts || d.list || d.items || d.communications || []);
const tiempo = (s) => {
  if (typeof s === "number") return s < 1e12 ? s * 1000 : s;
  const t = String(s || "").trim(); if (!t) return 0;
  if (/^\d+$/.test(t)) return tiempo(Number(t));
  return Date.parse(t.replace(/GMT$/, "Z")) || Date.parse(t.replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/.test(t) ? "" : "Z")) || 0;
};
const entra = (x) => /^\s*in/i.test(String(x.direction || x.textDirection || ""));

// ---------- Configuración ----------
// v1.110.0: antes Resi 2 atendía a Compri con la cuenta de Texi. Ahora esos casos pasan a Resi (misma cuenta, como Buyers)
// y Resi 2 empieza limpio con la cuenta de Texi 2. Se hace una sola vez (no se borra ningún lead de Lofty).
async function pasarCuentas() {
  const correr = async () => {
    const st = await chrome.storage.local.get(["resiCuentasV110", "rsCasos", "rcCasos", "rsNoEscribir", "rcNoEscribir", "rsRespondieron", "rcRespondieron"]);
    if (st.resiCuentasV110) return;
    const rs = st.rsCasos || {}; let n = 0;
    for (const [k, c] of Object.entries(st.rcCasos || {})) if (!rs[k]) { rs[k] = { ...c, tipo: "buyer" }; n++; }
    await chrome.storage.local.set({ rsCasos: rs, rcCasos: {}, rsNoEscribir: { ...(st.rcNoEscribir || {}), ...(st.rsNoEscribir || {}) }, rcNoEscribir: {},
      rsRespondieron: { ...(st.rcRespondieron || {}), ...(st.rsRespondieron || {}) }, rcRespondieron: {}, resiCuentasV110: { t: Date.now(), pasados: n } });
    await chrome.storage.local.remove(["rcUltimo", "rcVistos"]);
  };
  try { await (navigator.locks ? navigator.locks.request("resi-cuentas", correr) : correr()); } catch (e) {}
}
async function cargar() {
  await pasarCuentas();
  const { rsConfig = {}, rsCasos = {} } = await almacen.get(["rsConfig", "rsCasos"]);
  cfg = { ...DEF, ...rsConfig }; casos = rsCasos;
  if (cfg.nombre === "Christopher") { cfg.nombre = DEF.nombre; almacen.set({ rsConfig: cfg }); }
  // v1.111.0: la cuenta de Texi y Compri es de Daniel → Resi se presenta como Daniel; la de Texi 2 es de Mark → Resi 2 como Mark (una sola vez)
  if (!rsConfig.nombreV111) { if (!cfg.nombre || cfg.nombre === "Mark") cfg.nombre = DEF.nombre; cfg.nombreV111 = true; almacen.set({ rsConfig: cfg }); }
  // v1.59: ver el número abría Lofty y cambiaba de lead sin que lo pidieras → ahora viene apagado (solo con el botón de cada lead)
  if (!rsConfig.verNumeroV2) { cfg.verNumero = false; cfg.verNumeroV2 = true; almacen.set({ rsConfig: cfg }); }
  // Los "No" que antes quedaban sin borrador: ahora llevan la pregunta del próximo año (solo si no les has contestado)
  let mig = false;
  for (const c of Object.values(casos)) if (["no", "mas_tarde"].includes(c.categoria) && ["atender", "abierto"].includes(c.estado) && !c.enviado && !c.nextYear) {
    c.borrador = enEspanol(c.ultimo || "") ? NEXT_YEAR.es : NEXT_YEAR.en; c.estado = "abierto"; c.nextYear = true; mig = true;
  }
  if (mig) almacen.set({ rsCasos: casos });
  $("auto").checked = !!cfg.auto; $("cadaMin").value = cfg.cadaMin; $("ia").checked = !!cfg.ia; $("notas").checked = !!cfg.notas;
  $("diasSeg").value = cfg.diasSeg; $("etapaBaja").value = cfg.etapaBaja || ""; $("verNumero").checked = cfg.verNumero === true;
  $("nombre").value = cfg.nombre || DEF.nombre; $("asistente").checked = !!cfg.asistente; $("aprobar").checked = cfg.aprobar !== false;
  $("etapaCaliente").value = cfg.etapaCaliente || ""; $("etapaTibio").value = cfg.etapaTibio || "";
}
function guardarCfg() {
  cfg = { ...cfg, auto: $("auto").checked, ia: $("ia").checked, notas: $("notas").checked,
    cadaMin: Math.max(5, Math.min(240, parseInt($("cadaMin").value, 10) || 10)), diasSeg: Math.max(1, Math.min(30, parseInt($("diasSeg").value, 10) || 3)),
    etapaBaja: $("etapaBaja").value.trim(), verNumero: $("verNumero").checked, verNumeroV2: true,
    nombre: $("nombre").value.trim() || DEF.nombre, asistente: $("asistente").checked, aprobar: $("aprobar").checked,
    etapaCaliente: $("etapaCaliente").value.trim(), etapaTibio: $("etapaTibio").value.trim() };
  almacen.set({ rsConfig: cfg }); programar();
}
["auto", "cadaMin", "ia", "notas", "diasSeg", "etapaBaja", "verNumero", "nombre", "asistente", "aprobar", "etapaCaliente", "etapaTibio"].forEach((id) => ($(id).onchange = guardarCfg));
const guardarCasos = () => almacen.set({ rsCasos: casos });

// ---------- Clasificar ----------
const RE = {
  baja: /\b(stop|stop all|unsubscribe|remove me|take me off|opt[ -]?out|do ?n[o']?t (text|contact|message)|no (more )?(texts|messages)|no me (escrib\w*|mand\w*|contact\w*)|d[eé]jame de (escribir|mandar)|b[oó]rrame|baja)\b|^\s*(stop|quit|end|cancel)\s*\.?\s*$/i,
  enojado: /\b(f+u+c+k|scam(mer)?|harass|report(ing)? you|police|leave me alone|go away|piss off|estaf|acoso|polic[ií]a)/i,
  equivocado: /\b(wrong (number|person)|not the owner|i'?m not (the owner|\w+)|don'?t own|never owned|sold (it|the house|that) (years|a while)|no soy (el|la) (due[nñ]o|propietari)|n[uú]mero equivocado|ya no (es|vivo)|doesn'?t live here)\b/i,
  mas_tarde: /\b(maybe|not (right )?now|not yet|later|next year|in a (few|couple) (months|years)|someday|thinking about it|tal vez|quiz[aá]s|m[aá]s adelante|despu[eé]s|el pr[oó]ximo a[nñ]o|ahorita no)\b/i,
  no: /\b(not interested|no interest|no thanks?|no thank you|not selling|not for sale|never selling|won'?t sell|no estoy interesad|no me interesa|no gracias|no vendo|no est[aá] a la venta)\b|^\s*(no|nope|nah)\s*[.!]*\s*$/i,
  interesado: /\b(yes|yeah|yep|sure|ok(ay)?|interested|how much|what'?s (the|your) offer|make (me )?an offer|offer|price|cash|call me|give me a call|text me|depends|s[ií]|me interesa|cu[aá]nto|ll[aá]mame|h[aá]game una oferta|oferta|precio)\b/i,
  pregunta: /\?|\b(who is this|who'?s this|how did you get|qui[eé]n (es|eres|habla)|c[oó]mo (consigui|obtuvi))/i,
};
function porReglas(texto) {
  if (window.SMS && SMS.RE_BAJA.test(texto)) return "baja"; // Fase 1: también ALTO, PARA, CANCELAR, REVOKE, STOPALL…
  if (window.RESI_CORE && RESI_CORE.temaSensible(texto)) return "sensible"; // Fase Anna 2: legal, financiamiento, herencias → al jefe
  for (const k of ["baja", "enojado", "equivocado", "mas_tarde", "no", "interesado", "pregunta"]) if (RE[k].test(texto)) return k;
  return "otro";
}
const enEspanol = (t) => /[áéíóúñ¿¡]|\b(hola|gracias|s[ií]|cu[aá]nto|qui[eé]n|tal vez|me interesa|ll[aá]mame|buenas)\b/i.test(t);
function borradorBase(cat, c, texto) {
  const es = enEspanol(texto), n = c.nombre || (es ? "" : "there"), calle = c.calle || (es ? "su propiedad" : "your property"), ciudad = c.ciudad || (es ? "la zona" : "the area");
  if (es) return ({
    interesado: `¡Gracias ${n}! ¿Tiene unos minutos hoy o mañana para una llamada rápida? Le explico cuánto podría valer ${calle} y lo que tengo en mente.`,
    pregunta: `Hola ${n}, soy ${cfg.nombre || DEF.nombre} de Rubio Real Estate. Trabajo con compradores en ${ciudad} y quería saber si consideraría una oferta por ${calle}. ¿Le puedo llamar un momento?`,
    mas_tarde: NEXT_YEAR.es,
    no: NEXT_YEAR.es,
    otro: `Gracias por contestar, ${n}. ¿Le puedo llamar un momento para platicar sobre ${calle}?`,
    seguimiento: `Hola ${n}, solo dando seguimiento a mi mensaje sobre ${calle}. ¿Le queda bien una llamada rápida esta semana?`,
  }[cat] || "").replace(/\s+,/g, ",").replace(/  +/g, " ");
  return ({
    interesado: `Thanks ${n}! Do you have a few minutes today or tomorrow for a quick call? I can walk you through what ${calle} could sell for and what I have in mind.`,
    pregunta: `Hi ${n}, this is ${cfg.nombre || DEF.nombre} with Rubio Real Estate. I work with buyers in ${ciudad} and wanted to see if you'd consider an offer on ${calle}. Is now a good time for a quick call?`,
    mas_tarde: NEXT_YEAR.en,
    no: NEXT_YEAR.en,
    otro: `Thanks for getting back to me, ${n}. Would you have a minute for a quick call about ${calle}?`,
    seguimiento: `Hi ${n}, just following up on my message about ${calle}. Would a quick call this week work for you?`,
  }[cat] || "");
}
async function conIA(c, conv) {
  const { svKey, svModelo } = await almacen.get(["svKey", "svModelo"]);
  if (!cfg.ia || !svKey) return null;
  const historia = conv.slice(-12).map((m) => `${m.dir === "in" ? "LEAD" : "NOSOTROS"} (${new Date(m.t).toISOString().slice(0, 16)}): ${m.texto}`).join("\n");
  // Fase Anna 2: califica (cuándo, por qué, precio, agente), corto y humano; Resi 2 atiende compradores
  const sistema = RESI_CORE.prompt({ nombre: cfg.nombre || DEF.nombre, asistente: !!cfg.asistente, tipo: tipoDe(c), calif: c.calif || {}, NEXT_YEAR });
  const usuario = `Lead: ${c.nombre} ${c.apellido}${c.calle ? `, dueño de ${c.calle}${c.ciudad ? `, ${c.ciudad}` : ""}` : ""}. Etapa en Lofty: ${c.etapa || "?"}.\n\nConversación:\n${historia}`;
  try {
    if (window.PRESUPUESTO) { const pr = await PRESUPUESTO.revisar("resi"); if (!pr.ok) return null; } // Fase 3: tope diario (queda la clasificación por reglas)
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": svKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
      body: JSON.stringify({ model: svModelo || "claude-haiku-5-5", max_tokens: 500, system: sistema, messages: [{ role: "user", content: usuario }] }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return null;
    if (window.PRESUPUESTO) await PRESUPUESTO.registrar("resi", d.usage);
    const txt = (d.content || []).map((b) => b.text || "").join("");
    const j = RESI_CORE.leerIA(txt);
    if (!j || !CAT[j.categoria]) return null;
    if (["no", "mas_tarde"].includes(j.categoria)) j.borrador = null; // se usa la pregunta del próximo año
    return j;
  } catch (e) { return null; }
}

// ---------- Leer Lofty ----------
async function leadsConEntrantes(desde) {
  const { rsVistos = [] } = await almacen.get("rsVistos");
  const vistos = new Set(rsVistos), ids = new Set();
  const fin = Date.now();
  let cursor = "", paginas = 0;
  for (let ini = desde; ini < fin; ini += 89 * D) { // la API acepta hasta 90 días por consulta
    const hasta = Math.min(fin, ini + 89 * D);
    do {
      const d = await api(`/v2.0/communication/agent?type=TEXT&startTime=${Math.floor(ini)}&endTime=${Math.floor(hasta)}&limit=1000` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""));
      for (const x of filas(d)) if (entra(x) && x.leadId && !vistos.has(String(x.id))) ids.add(String(x.leadId));
      cursor = d.nextCursor || ""; paginas++;
    } while (cursor && paginas < 20);
  }
  return [...ids];
}
async function conversacion(leadId) {
  const d = await api(`/v1.0/communication/text?leadId=${encodeURIComponent(leadId)}&limit=40`);
  return filas(d).map((x) => ({ id: String(x.id), dir: entra(x) ? "in" : "out", texto: String(x.textContent || x.content || x.body || "").trim(), t: tiempo(x.textTime || x.communicationTime || x.createTime) }))
    .filter((m) => m.texto || m.dir === "out").sort((a, b) => a.t - b.t);
}
async function datosLead(id) {
  const d = await api(`/v1.0/leads/${encodeURIComponent(id)}`);
  const l = d.lead || d.data || d;
  const props = l.leadPropertyList || [];
  const p = props.find((x) => /home/i.test(x.label || "") && x.streetAddress) || props.find((x) => x.streetAddress) || (l.streetAddress ? l : {});
  const tels = [...new Set([...(l.phones || []), l.phone, l.mobilePhone, l.homePhone, l.workPhone].filter(Boolean)
    .map((x) => digitos(x && typeof x === "object" ? x.phone || x.number || x.value : x)).filter((x) => x.length === 10))];
  return { nombre: tc(l.firstName || "").split(" ")[0], apellido: tc(l.lastName || ""), etapa: l.stage || "", tels: tels.filter(esCA), telsTodos: tels, calle: tc(p.streetAddress || ""), ciudad: tc(p.city || "") };
}

// ---------- ¿De qué número contestó? ----------
// El API de Lofty no lo dice, pero la línea de tiempo de la página del lead sí:
// "[Manual Text] Bruce/Maria (+1 6268259462) texted Daniel (+1 3103070391) with virtual number" y abajo el mensaje.
function rsLeerNumeros() { // corre en la página del lead en crm.lofty.com
  if (/\/login|sign\s*in/i.test(location.pathname + " " + document.title)) return { login: true };
  const L = document.body.innerText.split("\n").map((x) => x.trim()).filter(Boolean);
  const out = [];
  L.forEach((l, i) => {
    const m = l.match(/^\[[^\]]*Text\]\s*(.+?)\s*\(\+1\s*(\d{10})\)\s*texted\s*(.+?)\s*\(\+1\s*(\d{10})\)/i);
    if (m) out.push({ de: m[1], deNum: m[2], a: m[3], aNum: m[4], texto: L[i + 1] || "" });
  });
  return { lineas: out };
}
// Solo reusa la pestaña que Resi abrió EN ESTA SESIÓN (en memoria): nunca toma una pestaña de Lofty tuya
let rsTabPropia = null;
async function pestanaLofty(url) {
  const t = rsTabPropia ? await chrome.tabs.get(rsTabPropia).catch(() => null) : null;
  let id;
  if (t && /lofty\.com/.test(t.url || "")) { id = t.id; await chrome.tabs.update(id, { url, active: false }); await sleep(800); }
  else { const n = await abrirPestana(url, "nuevos"); id = n.id; rsTabPropia = id; }
  for (let i = 0; i < 60; i++) { const x = await chrome.tabs.get(id).catch(() => null); if (!x || x.status === "complete") break; await sleep(400); }
  return id;
}
const norma = (t) => String(t || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 40);
async function numeroQueContesto(c) {
  const ent = (c.conv || []).filter((m) => m.dir === "in" && m.texto);
  const ult = ent[ent.length - 1];
  if (!ult) return null;
  const tab = await pestanaLofty(`https://crm.lofty.com/admin/home/detail?leadId=${encodeURIComponent(c.leadId)}`);
  const suyos = new Set([...(c.telsTodos || []), ...(c.tels || [])]);
  for (let i = 0; i < 20; i++) { // la línea de tiempo tarda en pintarse
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab }, func: rsLeerNumeros }).catch(() => [null]);
    const v = r && r.result;
    if (v && v.login) return { login: true };
    const ls = (v && v.lineas) || [];
    if (ls.length) {
      const entrantes = ls.filter((x) => suyos.size ? suyos.has(x.deNum) : !suyos.has(x.aNum));
      const hit = entrantes.find((x) => norma(x.texto) === norma(ult.texto)) || entrantes.find((x) => norma(ult.texto).startsWith(norma(x.texto).slice(0, 15)));
      if (hit) return { num: hit.deNum, id: ult.id };
      if (i > 6) return null; // ya cargó y no está ese mensaje
    }
    await sleep(1000);
  }
  return null;
}
let buscandoNum = false, colaNum = [];
// Fila de leads para ver de qué número contestaron: "alFrente" = el que pediste con el botón
async function completarNumeros(ids, alFrente) {
  if (cfg.verNumero === false && !alFrente) return;
  if (alFrente) colaNum = [...ids, ...colaNum.filter((x) => !ids.includes(x))];
  else for (const x of ids) if (!colaNum.includes(x)) colaNum.push(x);
  if (buscandoNum) { if (alFrente) ver("Lo puse al frente: es el siguiente que reviso en Lofty."); return; }
  buscandoNum = true;
  let n = 0, hechos = 0;
  try {
    while (colaNum.length) {
      const id = colaNum.shift();
      const c = casos[id]; if (!c) continue;
      ver(`Viendo en Lofty de qué número contestó ${`${c.nombre} ${c.apellido}`.trim()}…${colaNum.length ? ` (faltan ${colaNum.length})` : ""}`);
      const r = await numeroQueContesto(c).catch(() => null);
      if (r && r.login) { ver("Para ver de qué número contestan, inicia sesión en Lofty (crm.lofty.com) en este navegador."); colaNum = []; break; }
      if (r && r.num) { c.telResp = r.num; c.telRespId = r.id; c.telRespNo = false; n++; }
      else { c.telRespId = (c.conv || []).filter((m) => m.dir === "in").map((m) => m.id).pop() || ""; c.telRespNo = true; } // no se pudo: no lo vuelvo a intentar solo con el mismo mensaje
      hechos++;
      await guardarCasos(); pintar(); // se ve en cuanto lo encuentra
      if (colaNum.length) await sleep(2000 + Math.random() * 2000);
    }
    if (hechos > 1) ver(`Listo: vi de qué número contestaron ${n} de ${hechos} lead(s).`);
  } finally { buscandoNum = false; }
}

// ---------- Revisar ----------
// ¿De quién es este lead: de Texi ("tx", Seller) o de Compri ("cb", Buyer)? Los dos los atiende Resi (misma cuenta).
// 1) el que le escribió más reciente; 2) si ninguno, su tipo en Lofty (Buyer sin Seller → Compri); se guarda en smsDueno.
// En Resi 2 todo es de Texi 2 (su propia cuenta).
async function duenoDe(id) {
  if (YO === "rc") return "t2";
  const { txEnviados = {}, cbEnviados = {}, smsDueno = {} } = await chrome.storage.local.get(["txEnviados", "cbEnviados", "smsDueno"]);
  const t1 = (txEnviados[id] || {}).t || 0, t2 = (cbEnviados[id] || {}).t || 0;
  if (t1 || t2) return t2 > t1 ? "cb" : "tx";
  if (smsDueno[id]) return smsDueno[id];
  let d = "tx";
  try {
    const r = await api(`/v1.0/leads/${encodeURIComponent(id)}`), l = r.lead || r.data || r;
    const tipos = [].concat(l.leadTypes || [], l.leadType != null ? l.leadType : []).map(Number);
    d = tipos.includes(2) && !tipos.includes(1) ? "cb" : "tx";
  } catch (e) { if (e.status === 401 || e.status === 403) throw e; return "tx"; }
  const { smsDueno: act = {} } = await chrome.storage.local.get("smsDueno"); act[id] = d;
  const ks = Object.keys(act); if (ks.length > 8000) ks.slice(0, ks.length - 8000).forEach((k) => delete act[k]);
  await chrome.storage.local.set({ smsDueno: act });
  return d;
}

// v1.114.0: cómo va la lectura de Lofty (se ve en el celular): cuándo revisó y si falló
const lectura = { t: 0, error: "" };
almacen.get("rsUltimo").then((x) => { if (!lectura.t) lectura.t = x.rsUltimo || 0; }).catch(() => {});
function infoCelular() {
  const desde = Date.now() - D, ult = Object.values(casos).filter((c) => (c.ultimoT || 0) > desde);
  const baja = (c) => c.bajaPermanente || SIN_RESPUESTA.has(c.categoria) || c.estado === "descartado";
  const i = { revisado: lectura.t, error: lectura.error, entraron: ult.length, atender: 0, bajas: 0, contestados: 0, otros: 0 };
  for (const c of ult) { if (baja(c)) i.bajas++; else if (c.estado === "respondido") i.contestados++; else if (["abierto", "atender"].includes(c.estado)) i.atender++; else i.otros++; }
  return i;
}

// v1.114.0: "Probar cuenta": de quién es la llave y cuántos SMS entraron en 7 días (y qué tiene Resi de ellos)
async function probarCuenta() {
  $("probar").disabled = true;
  try {
    const fin = Date.now(), ini = fin - 7 * D, rows = [];
    let cursor = "", p = 0;
    do {
      const d = await api(`/v2.0/communication/agent?type=TEXT&startTime=${Math.floor(ini)}&endTime=${Math.floor(fin)}&limit=1000` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""));
      rows.push(...filas(d)); cursor = d.nextCursor || ""; p++;
    } while (cursor && p < 10);
    const sms = rows.filter((x) => !x.eventType || /text/i.test(String(x.eventType)));
    const ins = sms.filter(entra), personas = [...new Set(ins.map((x) => String(x.leadId)).filter(Boolean))];
    let quien = "";
    try {
      const ids = new Set(sms.map((x) => String(x.agentId || "")).filter(Boolean));
      const dm = await api("/v1.0/members"), m = filas(dm).length ? filas(dm) : dm.members || [];
      const yo = m.find((u) => [u.userId, u.memberUserId, u.agentId, u.id].some((v) => v != null && ids.has(String(v))));
      if (yo) quien = `${yo.firstName || ""} ${yo.lastName || ""}`.trim();
    } catch (e) { /* el nombre es opcional */ }
    const tiene = personas.map((id) => casos[id]).filter(Boolean);
    const cuenta = (f) => tiene.filter(f).length;
    decir(`Llave de ${CTA.nombre}${quien ? ` = cuenta de ${quien}` : ""}. En 7 días: ${sms.length - ins.length} SMS salieron y ${ins.length} entraron de ${personas.length} cliente(s). ` +
      `${NOMBRE} tiene ${tiene.length} de ellos: ${cuenta((c) => ["abierto", "atender"].includes(c.estado) && !c.bajaPermanente)} por atender, ` +
      `${cuenta((c) => c.bajaPermanente || SIN_RESPUESTA.has(c.categoria) || c.estado === "descartado")} bajas, ${cuenta((c) => c.estado === "respondido")} ya contestados.` +
      (personas.length > tiene.length ? ` Faltan ${personas.length - tiene.length}: dale "Revisar respuestas de SMS".` : ""), ins.length ? "" : "error");
  } catch (e) {
    decir(e.sinKey ? e.message : `No pude leer la cuenta con la llave de ${CTA.nombre}: ${e.message}. Revisa la API key en ${CTA.nombre}.`, "error");
  } finally { $("probar").disabled = false; }
}

async function revisar(aMano) {
  if (corriendo) return;
  corriendo = true; $("run").disabled = true;
  window.robot && robot.set("trabajando", "Leyendo las respuestas a los SMS…");
  const st = await almacen.get(["rsUltimo", "txEnviados", "cbEnviados"]), rsUltimo = st.rsUltimo;
  const txEnviados = YO === "rc" ? st.txEnviados || {} : { ...(st.cbEnviados || {}), ...(st.txEnviados || {}) }; // Resi: a quién le escribieron Texi y Compri
  const ahora = Date.now(), desde = rsUltimo ? rsUltimo - 15 * 60e3 : ahora - 14 * D;
  let ids = [], via = "agente", nuevos = 0, avisar = [];
  try {
    try { ids = await leadsConEntrantes(desde); }
    catch (e) {
      if (e.sinKey || e.status === 401 || e.status === 403) throw e;
      // Plan B: revisar uno por uno los leads a los que Texi les escribió en las últimas 2 semanas
      via = "texi";
      ids = Object.entries(txEnviados).filter(([, v]) => ahora - (v.t || 0) < 14 * D).map(([k]) => k);
      // v1.114.0: si Marki manda SMS con la llave de esta misma cuenta (ej. Mark → Resi 2), también se revisan los que textéo Marki
      const crudo = await chrome.storage.local.get(["smsRegistro", "alCfg", CTA.llave]);
      if (crudo.alCfg && crudo.alCfg.apiKey && crudo.alCfg.apiKey === crudo[CTA.llave])
        for (const e of crudo.smsRegistro || []) if (e.fuente === "Marki" && e.estado === "enviado" && e.leadId != null && ahora - (e.t || 0) < 14 * D && !ids.includes(String(e.leadId))) ids.push(String(e.leadId));
    }
    // Casos abiertos: también se releen (para ver si ya les contestaste o volvieron a escribir)
    for (const [k, c] of Object.entries(casos)) if (!["descartado"].includes(c.estado) && ahora - (c.t || 0) < 30 * D && !ids.includes(k)) ids.push(k);
    // De quién es cada lead (Texi → Seller, Compri → Buyer): así califica con las preguntas correctas
    const tipos = {}; for (const id of ids) tipos[id] = (await duenoDe(id)) === "cb" ? "buyer" : "seller";
    // Fase Anna 1: los leads que trabaja Anna (en su pool y sin silenciar) los atiende ella, no Resi.
    // v1.113.0: Anna es de la cuenta principal; Resi 2 (cuenta de Mark) no la consulta, igual que Texi 2 (así no usa la llave de Daniel)
    if (window.Cerebro && YO !== "rc") {
      let pool = null; try { pool = new Set((await Cerebro.poolAnna()).map((x) => x.leadId)); } catch (e) { pool = null; }
      if (pool) { const libres = []; for (const id of ids) { if (pool.has(String(id)) && !(await Cerebro.muteado(String(id)).catch(() => false))) continue; libres.push(id); } ids = libres; }
    }
    const { rsVistos = [] } = await almacen.get("rsVistos");
    const vistos = new Set(rsVistos);
    let i = 0;
    for (const id of ids) {
      i++; ver(`Leyendo conversaciones de Lofty… (${i} de ${ids.length})`);
      let conv;
      try { conv = await conversacion(id); } catch (e) { if (e.status === 401 || e.status === 403) throw e; continue; }
      await sleep(via === "texi" ? 700 : 250);
      const ent = conv.filter((m) => m.dir === "in" && m.texto);
      if (!ent.length) continue;
      const ultIn = ent[ent.length - 1], ultOut = [...conv].reverse().find((m) => m.dir === "out");
      const c = casos[id] || { leadId: id, creado: ahora, estado: "abierto" };
      if (!c.tipo) c.tipo = tipos[id] || "seller";
      const nuevaEntrada = !c.ultimoId || c.ultimoId !== ultIn.id;
      // ¿Ya le contestaste (desde Lofty o desde aquí) después de su último mensaje?
      const contestado = ultOut && ultOut.t > ultIn.t;
      if (nuevaEntrada) {
        if (!c.nombre) Object.assign(c, await datosLead(id).catch(() => ({ nombre: "", apellido: "", tels: [], calle: "", ciudad: "", etapa: "" })));
        const desdeUlt = ent.filter((m) => !c.ultimoT || m.t > c.ultimoT);
        const texto = desdeUlt.map((m) => m.texto).join(" · ") || ultIn.texto;
        let cat = porReglas(texto), res = null;
        if (!["baja", "sensible"].includes(cat)) res = await conIA(c, conv); // una baja clara o un tema delicado no necesitan IA
        if (res && !(cat === "sensible")) cat = res.categoria;
        if (res && res.categoria === "sensible") cat = "sensible"; // si la IA ve un tema delicado, gana
        Object.assign(c, { ultimoId: ultIn.id, ultimoT: ultIn.t, ultimo: texto, categoria: cat, resumen: res ? res.resumen : "", summary: res ? res.summary : "", urgente: res ? res.urgente : cat === "interesado",
          borrador: res && res.borrador != null ? res.borrador : borradorBase(cat, c, texto), conIA: !!res, t: ahora, estado: contestado ? "respondido" : (SIN_RESPUESTA.has(cat) ? "atender" : "abierto"),
          proximo: cat === "mas_tarde" ? ultIn.t + ((res && res.seguimientoDias) || 90) * D : 0, avisado: false, texi: !!txEnviados[id] });
        c.conv = conv.slice(-8);
        // Fase Anna 2: calificación, temperatura y etapa sugerida (no se mueve sola: te enseño la lista)
        if (res) { c.calif = RESI_CORE.unirCalif(c.calif, res.calif); c.temperatura = res.temperatura || c.temperatura || null; }
        if (cat === "sensible") { c.borrador = ""; c.urgente = true; c.estado = "atender"; }
        const prop = RESI_CORE.etapaPropuesta({ categoria: cat, temperatura: c.temperatura, etapaActual: c.etapa, etapaCaliente: cfg.etapaCaliente, etapaTibio: cfg.etapaTibio });
        if (prop) c.etapaSugerida = prop;
        // STOP: además de la baja permanente, cannotText en Lofty (y fin de la plática)
        if (cat === "baja" && !c.cannotText) {
          try { await api(`/v1.0/leads/${encodeURIComponent(id)}`, { method: "PUT", body: { cannotText: true } }); c.cannotText = true; }
          catch (e) { decir(`No pude marcar “no textos” (cannotText) en Lofty a ${c.nombre || id}: ${e.message}. La baja sí quedó guardada aquí.`, "error"); }
        }
        // Fase 1: baja PERMANENTE. Aunque después escriba otra cosa, ya no se le vuelve a mandar SMS.
        if (["baja", "equivocado", "enojado"].includes(cat)) {
          c.bajaPermanente = c.bajaPermanente || cat;
          try { await SMS.marcarBaja({ leadId: id, cuenta: CTA.cuenta, tels: c.telResp ? [c.telResp] : (c.tels || []), motivo: cat, fuente: NOMBRE }); }
          catch (e) { decir(`No pude guardar la baja de ${c.nombre || id}: ${e.message}`, "error"); }
        }
        if (["no", "mas_tarde"].includes(cat)) c.nextYear = true;
        nuevos++;
        for (const m of desdeUlt) vistos.add(m.id);
        if (cfg.notas && c.nota !== ultIn.id) { // una nota (en inglés) por cada respuesta nueva, con la calificación
          try { await api("/v1.0/notes", { method: "POST", body: { leadId: Number(id), content: RESI_CORE.notaEn({ texto, categoria: CAT_EN[cat] || cat, summary: c.summary, calif: c.calif || {}, etapa: c.etapaSugerida || "", tipo: tipoDe(c) }) } }); c.nota = ultIn.id; }
          catch (e) { /* la nota es opcional */ }
        }
        if (["interesado", "pregunta", "caliente", "sensible"].includes(cat)) avisar.push(c);
      } else {
        c.conv = conv.slice(-8);
        if (contestado && c.estado === "abierto") { c.estado = "respondido"; c.respondidoT = ultOut.t; }
      }
      // Seguimiento: le contestamos y no ha vuelto a escribir en N días
      if (c.estado === "respondido" && !SIN_RESPUESTA.has(c.categoria) && c.categoria !== "mas_tarde" && ultOut && ultOut.t > ultIn.t && ahora - ultOut.t > cfg.diasSeg * D && !c.seguido) {
        c.estado = "abierto"; c.categoria = "seguimiento"; c.seguido = ahora; c.borrador = borradorBase("seguimiento", c, c.ultimo || ""); c.t = ahora;
      }
      if (c.categoria === "mas_tarde" && c.proximo && ahora > c.proximo && c.estado !== "descartado" && c.estado !== "limpiado" && !c.seguido) {
        c.estado = "abierto"; c.categoria = "seguimiento"; c.seguido = ahora; c.borrador = borradorBase("seguimiento", c, c.ultimo || ""); c.t = ahora;
      }
      casos[id] = c;
    }
    await almacen.set({ rsUltimo: ahora, rsVistos: [...vistos].slice(-5000) });
    lectura.t = ahora; lectura.error = "";
    // De qué número contestó: primero los nuevos, luego los que ya estaban sin ese dato
    const faltan = Object.values(casos).filter((c) => c.estado !== "descartado" && (c.conv || []).some((m) => m.dir === "in") &&
      c.telRespId !== ((c.conv || []).filter((m) => m.dir === "in").map((m) => m.id).pop())).sort((a, b) => (b.ultimoT || 0) - (a.ultimoT || 0)).map((c) => c.leadId);
    if (faltan.length) setTimeout(() => completarNumeros(faltan), 1000); // sigue en segundo plano con todos los que faltan
    await pasarBajasATexi();
    await guardarCasos();
    await contestarSolos(); // Fase Anna 2: solo si apagaste "aprobar cada respuesta"
    pintar();
    const ab = Object.values(casos).filter((c) => (c.estado === "abierto" || c.estado === "atender") && !SIN_RESPUESTA.has(c.categoria)); // v1.115.0: sin contar bajas (igual que el cuadro "por atender")
    const txt = nuevos ? `Encontré ${nuevos} respuesta(s) nueva(s)${avisar.length ? `: ${avisar.length} interesado(s) o con pregunta` : ""}. Tienes ${ab.length} por atender.` : (aMano ? `Sin respuestas nuevas. Tienes ${ab.length} por atender.` : "");
    if (txt) decir(txt);
    const calientes = avisar.filter((c) => c.categoria === "caliente"), sensibles = avisar.filter((c) => c.categoria === "sensible");
    if (calientes.length || sensibles.length) {
      const nom = (l) => l.slice(0, 3).map((c) => `${c.nombre} ${c.apellido}`.trim() || "un lead").join(", ");
      const t = [calientes.length ? `${nom(calientes)} ${calientes.length > 1 ? "están" : "está"} CALIENTE${calientes.length > 1 ? "S" : ""} y quiere${calientes.length > 1 ? "n" : ""} hablar pronto` : "",
        sensibles.length ? `${nom(sensibles)} preguntó algo legal, de financiamiento o de herencia: no le contesté, te lo paso` : ""].filter(Boolean).join(". ");
      await almacen.set({ rsAviso: { t: ahora, n: avisar.length, urgente: true, texto: `Jefe, ${t}. Está en ${NOMBRE}.` } });
    } else if (avisar.length) {
      const nombres = avisar.slice(0, 3).map((c) => `${c.nombre} ${c.apellido}`.trim() || "un lead").join(", ");
      await almacen.set({ rsAviso: { t: ahora, n: avisar.length, texto: `Jefe, ${nombres}${avisar.length > 3 ? ` y ${avisar.length - 3} más` : ""} contestaron el SMS y ${avisar.length > 1 ? "están" : "está"} interesado${avisar.length > 1 ? "s" : ""} o con pregunta. Tengo el borrador listo en Resi; ¿lo revisas?` } });
    }
    window.robot && robot.set(ab.length ? "ayuda" : "feliz", ab.length ? `${ab.length} respuesta(s) por atender` : "Todo al día");
  } catch (e) {
    decir(e.sinKey ? e.message : `No pude leer las respuestas: ${e.message}`, "error");
    lectura.error = String(e.sinKey ? e.message : `No pude leer Lofty: ${e.message}`).slice(0, 120);
    window.robot && robot.set("error", "No pude leer Lofty");
  } finally { corriendo = false; $("run").disabled = false; resumen(); quitarLimpiados(); }
}
// ---------- Lo que Limpi ya limpió (STOP, sin número, sin propiedad) se quita de Resi ----------
// No se borra: queda como "limpiado" (oculto) para que Texi siga sin escribirle a las bajas.
// Si el lead vuelve a escribir DESPUÉS de la limpieza, regresa a "por atender".
const normNombre = (s) => String(s || "").toUpperCase().replace(/[^A-Z ]/g, " ").replace(/\s+/g, " ").trim();
async function quitarLimpiados() {
  if (corriendo) return;
  const { liLimpiados = {}, liUltimo, liConfig = {} } = await almacen.get(["liLimpiados", "liUltimo", "liConfig"]);
  const reg = { ...liLimpiados };
  const ctaLi = liConfig.cuenta === "tx" ? "tx" : "lofty"; // limpiezas de antes de esta versión
  for (const c of (liUltimo && liUltimo.movidos) || []) { const k = `${ctaLi}:${c.id}`; if (!reg[k]) reg[k] = { t: liUltimo.t, motivo: c.motivo, nombre: c.nombre || "", cuenta: ctaLi }; }
  const otros = Object.values(reg).filter((x) => x.cuenta !== CTA.cuenta && x.nombre);
  let n = 0;
  for (const [id, c] of Object.entries(casos)) {
    if (c.estado === "limpiado") continue;
    // misma cuenta que este Resi: por id; si Limpi limpió otra cuenta: por nombre, y solo bajas/equivocados/enojados
    const x = reg[`${CTA.cuenta}:${id}`] || (SIN_RESPUESTA.has(c.categoria) && otros.find((l) => normNombre(l.nombre) && normNombre(l.nombre) === normNombre(`${c.nombre || ""} ${c.apellido || ""}`)));
    if (!x || (c.ultimoT || 0) > x.t) continue; // escribió después de la limpieza: se queda
    c.estado = "limpiado"; c.limpiadoT = x.t; c.limpiadoPor = x.motivo; n++;
  }
  if (n) { await guardarCasos(); pintar(); ver(`Quité ${n} conversación(es) que Limpi ya limpió (STOP, sin número o sin propiedad).`); }
}
chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && (ch.liLimpiados || ch.liUltimo)) quitarLimpiados(); });

// Bajas, números equivocados y enojados: Texi ya no les vuelve a escribir
async function pasarBajasATexi() {
  // Fase 1: las bajas que ya existían antes de esta versión también quedan permanentes
  for (const [k, c] of Object.entries(casos)) if (["baja", "equivocado", "enojado"].includes(c.categoria) && !c.bajaPermanente) {
    c.bajaPermanente = c.categoria;
    try { await SMS.marcarBaja({ leadId: k, cuenta: CTA.cuenta, tels: c.telResp ? [c.telResp] : (c.tels || []), motivo: c.categoria, fuente: NOMBRE }); } catch (e) {}
  }
  const no = {};
  for (const [k, c] of Object.entries(casos)) if (["baja", "equivocado", "enojado"].includes(c.categoria) || c.bajaPermanente) no[k] = { t: c.ultimoT || c.t, motivo: c.bajaPermanente || c.categoria };
  const respondieron = Object.fromEntries(Object.entries(casos).map(([k, c]) => [k, { t: c.ultimoT || c.t, categoria: c.categoria }]));
  await almacen.set({ rsNoEscribir: no, rsRespondieron: respondieron });
}
// Aviso a los X horas si alguien interesado sigue sin respuesta
async function vigilar() {
  const ahora = Date.now(); let cambio = false; const tarde = [];
  for (const c of Object.values(casos)) {
    if (c.estado === "abierto" && ["interesado", "pregunta"].includes(c.categoria) && !c.avisado && ahora - (c.ultimoT || c.t) > cfg.horasAviso * H) { c.avisado = true; cambio = true; tarde.push(c); }
  }
  if (tarde.length) {
    decir(`${tarde.map((c) => `${c.nombre} ${c.apellido}`.trim()).join(", ")} te contestó hace más de ${cfg.horasAviso} h y sigue sin respuesta.`, "error");
    await almacen.set({ rsAviso: { t: ahora, n: tarde.length, texto: `Jefe, ${tarde.length} lead(s) interesados llevan más de ${cfg.horasAviso} horas esperando respuesta por SMS. Están en Resi.` } });
  }
  if (cambio) guardarCasos();
}

// ---------- Acciones (todas con tu OK) ----------
// ---------- Fase Anna 2: respuestas automáticas (si apagas "aprobar cada respuesta") ----------
const AUTO_OK = new Set(["interesado", "caliente", "pregunta", "otro", "seguimiento", "no", "mas_tarde"]);
async function turnoNumero() { // ritmo humano: mismo candado que el agente que sale del mismo número (Texi/Compri o Texi 2)
  const ULT = CTA.cuenta === "tx" ? "smsUltimoTx" : "smsUltimo_" + CTA.cuenta;
  const correr = async () => {
    const { [ULT]: u = 0 } = await chrome.storage.local.get(ULT);
    let w = u + 6000 + Math.random() * 6000 - Date.now();
    const p = window.SMS && SMS.turnoCompartido ? await SMS.turnoCompartido(CTA.cuenta, Math.max(0, w)) : null; // Fase B: turno entre todos (puente)
    if (p != null) w = Math.max(w, p);
    if (w > 0) await sleep(w);
    await chrome.storage.local.set({ [ULT]: Date.now() });
  };
  return navigator.locks ? navigator.locks.request("sms-numero-" + CTA.cuenta, correr) : correr();
}
async function enviarAuto(id) {
  const c = casos[id]; if (!c) return false;
  const texto = personalizar(c.borrador || "", c), num = c.telResp && (c.tels || []).includes(c.telResp) ? c.telResp : (c.tels || [])[0];
  if (!texto || !num || !esCA(num)) return false;
  if (c.bajaPermanente || (await SMS.bajaDe({ tel: num, leadId: id, cuenta: CTA.cuenta }))) return false;
  if (!(await cerebroDeja(id, true))) return false;
  const pol = await SMS.puedeMandar({ tel: num, leadId: id, cuenta: CTA.cuenta, fuente: NOMBRE });
  if (!pol.ok) { await SMS.anotar({ fuente: NOMBRE, leadId: id, tel: num, estado: "bloqueado", motivo: pol.motivo }); c.autoPendiente = pol.motivo; return false; }
  await turnoNumero();
  try { await api("/v1.0/message/sms/send", { method: "POST", body: { leadId: Number(id), content: texto, phoneNumber: num, phoneCode: "1" } }); }
  catch (e) { await SMS.devolverLugar(); await SMS.anotar({ fuente: NOMBRE, leadId: id, tel: num, estado: "error", motivo: e.message }); c.autoPendiente = e.message; return false; }
  await SMS.anotar({ fuente: NOMBRE, leadId: id, tel: num, estado: "enviado", texto, auto: true });
  Object.assign(c, { estado: "respondido", respondidoT: Date.now(), enviado: texto, borrador: "", autoMandado: c.ultimoId, autoPendiente: "" });
  const { rsHoy = {} } = await almacen.get("rsHoy");
  await almacen.set({ rsHoy: { dia: hoy(), n: (rsHoy.dia === hoy() ? rsHoy.n || 0 : 0) + 1 } });
  return true;
}
async function contestarSolos() {
  if (cfg.aprobar !== false) return 0;
  let n = 0;
  for (const c of Object.values(casos)) {
    if (c.estado !== "abierto" || !AUTO_OK.has(c.categoria) || !c.borrador || c.autoMandado === c.ultimoId || c.bajaPermanente) continue;
    if (await enviarAuto(c.leadId)) { n++; await guardarCasos(); }
  }
  if (n) decir(`${NOMBRE}: contesté solo a ${n} lead(s) (modo automático).`);
  return n;
}

// ---------- Fase Anna 2: etapas sugeridas (nunca se mueven solas: te enseño la lista y mueves con un clic) ----------
async function moverEtapa(id, preguntarAntes = true) {
  const c = casos[id]; if (!c || !c.etapaSugerida) return false;
  const a = c.etapaSugerida;
  if (preguntarAntes && !(await preguntar(`Mover a ${`${c.nombre} ${c.apellido}`.trim()} de “${c.etapa || "?"}” a “${a}” en Lofty?`, "Mover", "Cancelar"))) return false;
  try {
    await api(`/v1.0/leads/${encodeURIComponent(id)}`, { method: "PUT", body: { stage: a } });
    const d = await datosLead(id);
    if (String(d.etapa).toLowerCase() !== a.toLowerCase()) throw new Error(`Lofty no reflejó el cambio (sigue en “${d.etapa}”; ¿existe la etapa “${a}”?)`);
    c.etapa = d.etapa; c.etapaSugerida = "";
    if (cfg.notas) api("/v1.0/notes", { method: "POST", body: { leadId: Number(id), content: `Resi: stage moved to "${a}" (approved by the agent) based on the lead's SMS replies.` } }).catch(() => {});
    await guardarCasos(); pintar();
    return true;
  } catch (e) { decir(`No pude mover a ${c.nombre || id}: ${e.message}`, "error"); return false; }
}
// v1.112.0: mover la etapa desde el celular (ya confirmaste allá). Se revisa que Lofty la cambió y queda nota en inglés.
async function moverDesdeCel(id, a) {
  const c = casos[id], quien = c ? `${c.nombre || ""} ${c.apellido || ""}`.trim() || "este cliente" : "";
  if (!c) return { ok: false, msg: "Ese cliente ya no está en la lista." };
  if (!a || a.length > 40) return { ok: false, msg: "Esa etapa no es válida." };
  if (String(c.etapa || "").toLowerCase() === a.toLowerCase()) return { ok: true, msg: `${quien} ya estaba en “${a}”.` };
  const antes = c.etapa || "?";
  try {
    await api(`/v1.0/leads/${encodeURIComponent(id)}`, { method: "PUT", body: { stage: a } });
    const d = await datosLead(id);
    if (String(d.etapa).toLowerCase() !== a.toLowerCase()) throw new Error(`Lofty no reflejó el cambio (sigue en “${d.etapa}”; ¿existe la etapa “${a}” en la cuenta de ${CTA.nombre}?)`);
    c.etapa = d.etapa; if (String(c.etapaSugerida || "").toLowerCase() === a.toLowerCase()) c.etapaSugerida = "";
    if (cfg.etapaBaja && a.toLowerCase() === cfg.etapaBaja.toLowerCase()) { c.estado = "descartado"; c.movido = Date.now(); } // igual que el botón de la Mac
    if (cfg.notas) api("/v1.0/notes", { method: "POST", body: { leadId: Number(id), content: `${NOMBRE}: stage moved from "${antes}" to "${a}" from the phone (approved by the agent).` } }).catch(() => {});
    await guardarCasos(); pintar();
    decir(`📱 Desde el celular: moví a ${quien} de “${antes}” a “${c.etapa}” en Lofty.`);
    return { ok: true, msg: `Listo: ${quien} quedó en “${c.etapa}”.` };
  } catch (e) { decir(`No pude mover a ${quien}: ${e.message}`, "error"); return { ok: false, msg: `No lo moví: ${e.message}` }; }
}
async function moverTodas() {
  const l = Object.values(casos).filter((c) => c.etapaSugerida && c.estado !== "limpiado");
  if (!l.length) return;
  if (!(await preguntar(`Mover estos ${l.length} lead(s) en Lofty?\n\n` + l.map((c) => `• ${`${c.nombre} ${c.apellido}`.trim()}: “${c.etapa || "?"}” → “${c.etapaSugerida}”`).join("\n"), "Mover todos", "Cancelar"))) return;
  let ok = 0; for (const c of l) { if (await moverEtapa(c.leadId, false)) ok++; await sleep(400); }
  decir(`Moví ${ok} de ${l.length} lead(s) a su etapa sugerida.`);
}
function pintarEtapas() {
  const l = Object.values(casos).filter((c) => c.etapaSugerida && c.estado !== "limpiado");
  $("etapasCaja").hidden = !l.length;
  $("etapasTxt").textContent = l.length ? `${l.length} lead(s) con etapa sugerida: ` + l.slice(0, 6).map((c) => `${`${c.nombre} ${c.apellido}`.trim()} → ${c.etapaSugerida}`).join(" · ") + (l.length > 6 ? "…" : "") : "";
}
$("moverEtapas").onclick = moverTodas;
$("atenderTodos").onclick = atenderTodos;

// Fase Anna 1: el Cerebro antes de mandar (24 h entre todos, una persona le escribió, está con Anna). Falla cerrada.
async function cerebroDeja(id, esRespuesta) {
  if (!window.Cerebro) return true;
  const cb = await Cerebro.puedo({ leadId: id, canal: "sms", robot: NOMBRE, llave: CTA.llave, esRespuesta, respetaAnna: YO !== "rc" }); // Anna es de la cuenta principal: no aplica a Resi 2 (cuenta de Mark)
  if (!cb.ok) { await SMS.anotar({ fuente: NOMBRE, leadId: id, estado: "bloqueado", motivo: "Cerebro: " + cb.motivo }); decir(`No mandé el SMS. Cerebro: ${cb.motivo}.`, cb.codigo === "error" ? "error" : undefined); }
  return cb.ok;
}
async function mandar(id) {
  const c = casos[id]; if (!c) return;
  const li = document.querySelector(`li[data-id="${CSS.escape(id)}"]`);
  const texto = personalizar(li.querySelector("textarea").value, c), num = li.querySelector("select") ? li.querySelector("select").value : (c.tels || [])[0];
  if (!texto) { ver("El mensaje está vacío."); return; }
  if (!num || !esCA(num)) { ver("Este lead no tiene número de California para contestarle."); return; }
  if (SIN_RESPUESTA.has(c.categoria) && !(await preguntar(`${c.nombre} está marcado como “${CAT[c.categoria].txt}”. ¿Seguro que le quieres escribir?`, "Sí, escribirle", "No"))) return;
  { const b = await SMS.bajaDe({ tel: num, leadId: id, cuenta: CTA.cuenta }); if (b || c.bajaPermanente) { ver(`No se puede: ${c.nombre || "este lead"} tiene baja permanente (${(b && b.motivo) || c.bajaPermanente}). No le mandé nada.`); return; } }
  if (!(await preguntar(`Mandar este SMS a ${`${c.nombre} ${c.apellido}`.trim()} · ${bonito(num)}:\n\n“${texto}”\n\nUn SMS mandado ya no se puede borrar.`, "Mandar", "Cancelar"))) { ver("No mandé nada."); return; }
  await enviarRespuesta(id, num, texto);
}
// El envío de verdad (v1.109.0: lo usan la pantalla y el celular). Pasa por las mismas reglas siempre:
// baja permanente, Cerebro, política de SMS (horario, topes, turno) y anota todo. Regresa { ok, msg }.
async function enviarRespuesta(id, num, texto, desde = "") {
  const c = casos[id]; if (!c) return { ok: false, msg: "Ese caso ya no existe." };
  const quien = `${c.nombre || ""} ${c.apellido || ""}`.trim() || "este lead";
  if (!texto) return { ok: false, msg: "El mensaje está vacío." };
  if (!num || !esCA(num)) return { ok: false, msg: "Este lead no tiene número de California para contestarle." };
  { const b = await SMS.bajaDe({ tel: num, leadId: id, cuenta: CTA.cuenta }); if (b || c.bajaPermanente) { const msg = `${quien} tiene baja permanente (${(b && b.motivo) || c.bajaPermanente}). No le mandé nada.`; ver("No se puede: " + msg); return { ok: false, msg }; } }
  if (!(await cerebroDeja(id, true))) return { ok: false, msg: "El Cerebro no dejó mandarlo (ya le escribieron hace poco o lo está atendiendo otra persona)." };
  const pol = await SMS.puedeMandar({ tel: num, leadId: id, cuenta: CTA.cuenta, fuente: NOMBRE });
  if (!pol.ok) { await SMS.anotar({ fuente: NOMBRE, leadId: id, tel: num, estado: "bloqueado", motivo: pol.motivo }); decir(`No mandé el SMS: ${pol.motivo}.`, "error"); return { ok: false, msg: `No lo mandé: ${pol.motivo}.` }; }
  try {
    try { await api("/v1.0/message/sms/send", { method: "POST", body: { leadId: Number(id), content: texto, phoneNumber: num, phoneCode: "1" } }); }
    catch (e) { await SMS.devolverLugar(); await SMS.anotar({ fuente: NOMBRE, leadId: id, tel: num, estado: "error", motivo: e.message }); throw e; }
    await SMS.anotar({ fuente: NOMBRE, leadId: id, tel: num, estado: "enviado", texto });
    Object.assign(c, { estado: "respondido", respondidoT: Date.now(), enviado: texto, borrador: "", seguido: c.categoria === "seguimiento" ? c.seguido : 0 });
    if (c.categoria === "seguimiento") c.categoria = "otro";
    const { rsHoy = {} } = await almacen.get("rsHoy");
    await almacen.set({ rsHoy: { dia: hoy(), n: (rsHoy.dia === hoy() ? rsHoy.n || 0 : 0) + 1 } });
    await guardarCasos(); pintar();
    decir(`${desde ? desde + ": l" : "L"}e contesté a ${quien} (${bonito(num)}). Si no vuelve a escribir en ${cfg.diasSeg} días, te lo pongo en Seguimiento.`);
    return { ok: true, msg: `Listo: le contesté a ${quien}.` };
  } catch (e) { decir(`No se pudo mandar: ${e.message}`, "error"); return { ok: false, msg: `Lofty no lo mandó: ${e.message}` }; }
}
async function moverBaja(id) {
  const c = casos[id]; if (!c || !cfg.etapaBaja) { ver("Escribe arriba la etapa para las bajas."); return; }
  if (!(await preguntar(`Mover a ${`${c.nombre} ${c.apellido}`.trim()} a la etapa “${cfg.etapaBaja}” en Lofty (cuenta de ${CTA.nombre})?`, "Mover", "Cancelar"))) return;
  try {
    await api(`/v1.0/leads/${encodeURIComponent(id)}`, { method: "PUT", body: { stage: cfg.etapaBaja } });
    Object.assign(c, { estado: "descartado", etapa: cfg.etapaBaja, movido: Date.now() }); await guardarCasos(); pintar();
    decir(`Moví a ${`${c.nombre} ${c.apellido}`.trim()} a “${cfg.etapaBaja}”. Ni Texi ni Compri le vuelven a escribir.`);
  } catch (e) { decir(`Lofty no dejó mover la etapa: ${e.message}. Muévelo a mano desde Lofty.`, "error"); }
}
async function cerrar(id) { const c = casos[id]; if (!c) return; c.estado = "descartado"; await guardarCasos(); pintar(); ver(`Listo: ${c.nombre || "el lead"} ya no aparece en “por atender”.`); }
// v1.108.0: "Ya los atendí todos" — pasa todos los de "Por atender" a Cerrados, igual que el botón de cada uno.
// No manda nada ni toca Lofty. Antes enseña la lista y pide OK. Si alguno vuelve a escribir, regresa solo a "Por atender".
async function atenderTodos() {
  const l = Object.values(casos).filter((c) => (c.estado === "abierto" || c.estado === "atender") && !SIN_RESPUESTA.has(c.categoria));
  if (!l.length) { ver("No hay nadie en “Por atender”."); return; }
  const nombres = l.slice(0, 40).map((c) => `• ${`${c.nombre || ""} ${c.apellido || ""}`.trim() || "(sin nombre)"}${c.categoria === "caliente" || c.urgente ? " (¡ojo: caliente/urgente!)" : ""}`).join("\n") + (l.length > 40 ? `\n… y ${l.length - 40} más` : "");
  if (!(await preguntar(`Pasar estos ${l.length} a “Ya lo atendí” (Cerrados)?\n\n${nombres}\n\nNo les manda nada ni los mueve en Lofty. Si alguno vuelve a escribir, regresa solo a “Por atender”.`, "Sí, todos", "Cancelar"))) { ver("No cambié nada."); return; }
  const t = Date.now(); for (const c of l) { c.estado = "descartado"; c.atendidoTodos = t; }
  await guardarCasos(); pintar(); ver(`Listo: ${l.length} pasaron a Cerrados. “Por atender” quedó vacío.`);
}
async function reabrir(id) { const c = casos[id]; if (!c) return; c.estado = "abierto"; if (!c.borrador && !SIN_RESPUESTA.has(c.categoria)) c.borrador = borradorBase(c.categoria, c, c.ultimo || ""); await guardarCasos(); pintar(); }

// ---------- Pintar ----------
function resumen() {
  const v = Object.values(casos);
  const ab = v.filter((c) => (c.estado === "abierto" || c.estado === "atender") && !SIN_RESPUESTA.has(c.categoria)); // STOP, equivocados y enojados no se atienden
  $("nAbiertos").textContent = ab.length;
  $("nInteresados").textContent = v.filter((c) => c.estado !== "descartado" && (c.categoria === "interesado" || c.categoria === "caliente")).length; // los calientes también cuentan
  $("nSeg").textContent = v.filter((c) => c.estado === "abierto" && c.categoria === "seguimiento").length;
  $("nBajas").textContent = v.filter((c) => c.estado !== "limpiado" && ["baja", "equivocado", "enojado"].includes(c.categoria)).length;
  almacen.set({ rsResumen: { abiertos: ab.filter((c) => c.estado === "abierto").length, interesados: Number($("nInteresados").textContent), bajas: Number($("nBajas").textContent), t: Date.now() } });
}
function pintar() {
  resumen(); pintarEtapas();
  // No se muestran: lo que Limpi ya limpió, ni las conversaciones de STOP/unsubscribe, número equivocado o enojados
  // (siguen guardadas para que Texi nunca les vuelva a escribir)
  const todos = Object.values(casos).filter((c) => c.estado !== "limpiado" && !SIN_RESPUESTA.has(c.categoria));
  const ver_ = todos.filter((c) => filtro === "todos" ? true : filtro === "abiertos" ? (c.estado === "abierto" || c.estado === "atender") : filtro === "respondidos" ? c.estado === "respondido" : c.estado === "descartado")
    .sort((a, b) => (CAT[a.categoria] || CAT.otro).orden - (CAT[b.categoria] || CAT.otro).orden || (b.ultimoT || 0) - (a.ultimoT || 0));
  document.querySelectorAll("[data-f]").forEach((b) => b.classList.toggle("sel", b.dataset.f === filtro));
  if (!ver_.length) { $("lista").innerHTML = `<li class="empty">${filtro === "abiertos" ? "Nadie esperando respuesta. Reviso solo cada " + cfg.cadaMin + " minutos (o dale “Revisar respuestas”)." : "Nada aquí."}</li>`; return; }
  $("lista").innerHTML = ver_.map((c) => {
    const cat = CAT[c.categoria] || CAT.otro, tels0 = (c.tels || []);
    const tels = c.telResp && tels0.includes(c.telResp) ? [c.telResp, ...tels0.filter((t) => t !== c.telResp)] : tels0; // el número que contestó va primero
    const conv = (c.conv || []).slice(-4).map((m) => `<div class="b ${m.dir}">${m.dir === "in" && c.telResp && m.id === c.telRespId ? `<span class="num">${bonito(c.telResp)}</span>` : ""}${esc(m.texto || "(sin texto)")}<small>${fecha(m.t)}</small></div>`).join("");
    const abierto = c.estado === "abierto" || c.estado === "atender";
    return `<li data-id="${esc(c.leadId)}"><div class="addr">
      <div class="cab"><b>${esc(`${c.nombre} ${c.apellido}`.trim() || "(sin nombre)")}</b> <span class="tag ${cat.cls}">${cat.txt}</span>${c.urgente && abierto ? ` <span class="tag bad">urgente</span>` : ""}${c.conIA ? ` <span class="tag ia" title="Clasificado con Claude">IA</span>` : ""}
        <span class="hint">${fecha(c.ultimoT)}</span></div>
      <small>${tels.map(bonito).join(" · ") || "sin número de CA"}${c.calle ? ` · ${esc(c.calle)}${c.ciudad ? ", " + esc(c.ciudad) : ""}` : ""}${c.etapa ? ` · ${esc(c.etapa)}` : ""}${c.texi ? " · le escribió Texi" : ""}</small>
      ${c.resumen ? `<small>${esc(c.resumen)}</small>` : ""}
      ${c.calif && Object.values(c.calif).some(Boolean) ? `<small class="calif">${[["cuando", tipoDe(c) === "buyer" ? "Cuándo compra" : "Cuándo vende"], ["porque", tipoDe(c) === "buyer" ? "Qué busca" : "Por qué"], ["precio", tipoDe(c) === "buyer" ? "Presupuesto" : "Precio"], ["agente", "Agente"]].map(([k, t]) => `${t}: <b>${esc(c.calif[k] || "?")}</b>`).join(" · ")}</small>` : ""}
      ${c.etapaSugerida ? `<div class="row"><span class="hint">Etapa sugerida: <b>${esc(c.etapaSugerida)}</b> (está en “${esc(c.etapa || "?")}”)</span><button class="mini" data-a="etapa">Mover a “${esc(c.etapaSugerida)}”</button></div>` : ""}
      ${c.categoria === "sensible" && abierto ? `<small class="aviso">Preguntó algo legal, de financiamiento o de herencia/trust: no le contesté. Atiéndelo tú.</small>` : ""}
      ${c.autoPendiente && abierto ? `<small class="aviso">No salió solo: ${esc(c.autoPendiente)}</small>` : ""}
      <div class="conv">${conv}</div>
      ${abierto && !SIN_RESPUESTA.has(c.categoria) ? `<textarea>${esc(c.borrador || "")}</textarea>
        <div class="row">${tels.length > 1 ? `<select>${tels.map((t) => `<option value="${t}">${bonito(t)}</option>`).join("")}</select>` : ""}
        <button class="mini primary" data-a="mandar">Mandar (te pregunto antes)</button><button class="mini" data-a="cerrar">Ya lo atendí</button></div>` : ""}
      ${abierto && SIN_RESPUESTA.has(c.categoria) ? `<div class="row"><span class="hint">No le escribo. Ni Texi ni Compri le vuelven a mandar.</span>${cfg.etapaBaja ? `<button class="mini" data-a="baja">Mover a “${esc(cfg.etapaBaja)}”</button>` : ""}<button class="mini" data-a="cerrar">Listo</button></div>` : ""}
      ${!abierto ? `<div class="row">${c.enviado ? `<small>Le contestaste: “${esc(c.enviado.slice(0, 120))}”</small>` : ""}<button class="mini" data-a="reabrir">Volver a abrir</button></div>` : ""}
      ${!abierto || SIN_RESPUESTA.has(c.categoria) ? `<div class="barra">${c.categoria === "baja" ? `<small class="aviso">Pidió STOP: escribirle otra vez puede ir contra las reglas de SMS. Hazlo solo si él te lo pidió.</small>` : ""}
        <textarea class="sms" placeholder="Escríbele un SMS personalizado… (puedes usar {nombre}, {direccion}, {ciudad})">${esc(c.borrador || "")}</textarea>
        <div class="row">${tels.length > 1 ? `<select>${tels.map((t) => `<option value="${t}">${bonito(t)}</option>`).join("")}</select>` : ""}<button class="mini primary" data-a="mandar">Mandar (te pregunto antes)</button></div></div>` : ""}
      <div class="row"><a class="hint" target="_blank" href="https://crm.lofty.com/admin/home/detail?leadId=${encodeURIComponent(c.leadId)}">Abrir en Lofty ↗</a>${!c.telResp && (c.conv || []).some((m) => m.dir === "in") ? `<button class="mini" data-a="numero">¿De qué número contestó?</button>${c.telRespNo ? `<span class="hint">(no lo encontré en Lofty)</span>` : ""}` : ""}</div>
    </div></li>`;
  }).join("");
  $("lista").querySelectorAll("textarea").forEach((t) => (t.oninput = () => { const id = t.closest("li").dataset.id; if (casos[id]) { casos[id].borrador = t.value; guardarCasos(); } }));
  $("lista").querySelectorAll("button[data-a]").forEach((b) => (b.onclick = () => {
    const id = b.closest("li").dataset.id;
    ({ mandar, cerrar, reabrir, baja: moverBaja, etapa: (x) => moverEtapa(x), numero: async (x) => { b.disabled = true; b.textContent = "Buscando…"; await completarNumeros([x], true); } })[b.dataset.a](id);
  }));
}
document.querySelectorAll("[data-f]").forEach((b) => (b.onclick = () => { filtro = b.dataset.f; pintar(); }));

// ---------- SMS personalizado a cualquier lead (la cuenta de este Resi) ----------
let elegido = null;
async function buscarLeads() {
  const q = $("qLead").value.trim();
  if (q.length < 3) { ver("Escribe al menos 3 letras o números para buscar."); return; }
  $("buscarLead").disabled = true; ver(`Buscando “${q}” en Lofty…`);
  try {
    const clave = /\d/.test(q) && digitos(q).length >= 7 ? digitos(q) : q;
    const d = await api(`/v1.0/leads?limit=10&key=${encodeURIComponent(clave)}`);
    const ls = (d.leads || d.data || []).slice(0, 10);
    $("resLeads").innerHTML = ls.length ? ls.map((l, i) => {
      const tels = telsDe(l);
      return `<li data-i="${i}" style="cursor:pointer"><div class="addr"><b>${esc(`${l.firstName || ""} ${l.lastName || ""}`.trim() || "(sin nombre)")}</b>
        <small>${esc(l.stage || "")}${tels.length ? " · " + tels.map(bonito).join(" · ") : " · sin número de CA"}</small></div></li>`;
    }).join("") : `<li class="empty">No encontré leads con “${esc(q)}” en la cuenta de ${CTA.nombre}.</li>`;
    $("resLeads").querySelectorAll("li[data-i]").forEach((li) => (li.onclick = () => elegir(ls[+li.dataset.i])));
    ver(ls.length ? `Encontré ${ls.length} lead(s). Toca uno para escribirle.` : "Sin resultados.");
  } catch (e) { decir(e.sinKey ? e.message : `No pude buscar en Lofty: ${e.message}`, "error"); }
  finally { $("buscarLead").disabled = false; }
}
function telsDe(l) {
  return [...new Set([...(l.phones || []), l.phone, l.mobilePhone, l.homePhone, l.workPhone].filter(Boolean)
    .map((x) => digitos(x && typeof x === "object" ? x.phone || x.number || x.value : x)).filter((x) => x.length === 10))].filter(esCA);
}
function elegir(l) {
  const props = l.leadPropertyList || [];
  const p = props.find((x) => /home/i.test(x.label || "") && x.streetAddress) || props.find((x) => x.streetAddress) || (l.streetAddress ? l : {});
  elegido = { id: String(l.leadId || l.id), nombre: tc(l.firstName || "").split(" ")[0], apellido: tc(l.lastName || ""), calle: tc(p.streetAddress || ""), ciudad: tc(p.city || ""), etapa: l.stage || "", tels: telsDe(l) };
  $("compo").hidden = false;
  $("compoLead").innerHTML = `Para: <b>${esc(`${elegido.nombre} ${elegido.apellido}`.trim())}</b>${elegido.calle ? ` · ${esc(elegido.calle)}${elegido.ciudad ? ", " + esc(elegido.ciudad) : ""}` : ""}${elegido.etapa ? ` · ${esc(elegido.etapa)}` : ""}`;
  $("compoTel").innerHTML = elegido.tels.length ? elegido.tels.map((t) => `<option value="${t}">${bonito(t)}</option>`).join("") : `<option value="">Sin número de California</option>`;
  $("compoMandar").disabled = !elegido.tels.length;
  vista(); $("compoTxt").focus();
}
const personalizar = (t, x) => String(t || "").replace(/\{nombre\}/gi, x.nombre || "there").replace(/\{apellido\}/gi, x.apellido || "")
  .replace(/\{direccion\}/gi, x.calle || "your property").replace(/\{ciudad\}/gi, x.ciudad || "your area").trim();
function vista() {
  const t = elegido ? personalizar($("compoTxt").value, elegido) : "";
  $("compoVista").textContent = t ? `Así le llega: ${t}` : "";
  $("compoLargo").textContent = t ? `${t.length} caracteres${t.length > 160 ? " (puede llegar en 2 partes)" : ""}` : "";
}
async function mandarPersonalizado() {
  if (!elegido) return;
  const num = $("compoTel").value, texto = personalizar($("compoTxt").value, elegido);
  if (!texto) { ver("Escribe el mensaje."); return; }
  if (!num || !esCA(num)) { ver("Este lead no tiene número de California."); return; }
  // Fase 1: a una baja ya no se le puede escribir (antes bastaba un clic extra)
  const { rsNoEscribir = {} } = await almacen.get("rsNoEscribir");
  const b = await SMS.bajaDe({ tel: num, leadId: elegido.id, cuenta: CTA.cuenta });
  if (b || rsNoEscribir[elegido.id]) { ver(`No se puede: ${elegido.nombre || "este lead"} tiene baja (${(b && b.motivo) || rsNoEscribir[elegido.id].motivo}). No le mandé nada.`); return; }
  if (!(await preguntar(`Mandar este SMS a ${`${elegido.nombre} ${elegido.apellido}`.trim()} · ${bonito(num)}:\n\n“${texto}”\n\nUn SMS mandado ya no se puede borrar.`, "Mandar", "Cancelar"))) { ver("No mandé nada."); return; }
  if (!(await cerebroDeja(elegido.id, false))) return;
  const pol = await SMS.puedeMandar({ tel: num, leadId: elegido.id, cuenta: CTA.cuenta, fuente: NOMBRE });
  if (!pol.ok) { await SMS.anotar({ fuente: NOMBRE, leadId: elegido.id, tel: num, estado: "bloqueado", motivo: pol.motivo }); decir(`No mandé el SMS: ${pol.motivo}.`, "error"); return; }
  $("compoMandar").disabled = true;
  try {
    try { await api("/v1.0/message/sms/send", { method: "POST", body: { leadId: Number(elegido.id), content: texto, phoneNumber: num, phoneCode: "1" } }); }
    catch (e) { await SMS.devolverLugar(); await SMS.anotar({ fuente: NOMBRE, leadId: elegido.id, tel: num, estado: "error", motivo: e.message }); throw e; }
    await SMS.anotar({ fuente: NOMBRE, leadId: elegido.id, tel: num, estado: "enviado", texto });
    const ahora = Date.now();
    const { rsHoy = {}, txEnviados = {} } = await almacen.get(["rsHoy", "txEnviados"]);
    txEnviados[elegido.id] = { ...(txEnviados[elegido.id] || {}), t: ahora, plantilla: "personalizado (Resi)", n: 1 }; // así Resi revisa si contesta
    await almacen.set({ rsHoy: { dia: hoy(), n: (rsHoy.dia === hoy() ? rsHoy.n || 0 : 0) + 1 }, txEnviados });
    if (casos[elegido.id]) { Object.assign(casos[elegido.id], { estado: "respondido", respondidoT: ahora, enviado: texto, borrador: "" }); await guardarCasos(); pintar(); }
    decir(`Mandé un SMS personalizado a ${`${elegido.nombre} ${elegido.apellido}`.trim()} (${bonito(num)}). Si contesta, aparece aquí.`);
    $("compoTxt").value = ""; vista();
  } catch (e) { decir(`No se pudo mandar: ${e.message}`, "error"); }
  finally { $("compoMandar").disabled = !elegido || !elegido.tels.length; }
}
$("buscarLead").onclick = buscarLeads;
$("qLead").onkeydown = (e) => { if (e.key === "Enter") buscarLeads(); };
$("compoTxt").oninput = vista;
$("compoMandar").onclick = mandarPersonalizado;
$("compoCerrar").onclick = () => { elegido = null; $("compo").hidden = true; $("resLeads").innerHTML = ""; };

// ---------- Ritmo ----------
function programar() {
  clearInterval(timer);
  if (cfg.auto) timer = setInterval(() => revisar(false), cfg.cadaMin * 60e3);
}
setInterval(vigilar, 5 * 60e3);
$("run").onclick = () => revisar(true);
$("probar").onclick = () => probarCuenta();
// ---------- Fase 2: acciones que se pueden pedir por el bus de tareas (registro.js) ----------
window.Tareas && Tareas.atender("revisar", async () => {
  await Tareas.esperarLibre(() => corriendo);
  await revisar(true);
  return $("status").textContent.trim() || "Revisión terminada.";
});
chrome.storage.onChanged.addListener((ch0, area) => { const ch = cambiosMios(ch0); if (area === "local" && ch.rsCasos && !corriendo) { casos = ch.rsCasos.newValue || {}; pintar(); } });
(async () => {
  await cargar(); pintar(); programar(); quitarLimpiados();
  const { txKey, rsUltimo } = await almacen.get(["txKey", "rsUltimo"]);
  if (!txKey) ver(YO === "rc" ? "Uso la cuenta de Lofty de Texi 2: pon su API key en la pestaña de Texi 2." : "Uso la misma cuenta de Lofty que Texi y Compri: pon su API key en la pestaña de Texi o de Compri.");
  else if (cfg.auto && (!rsUltimo || Date.now() - rsUltimo > cfg.cadaMin * 60e3)) setTimeout(() => revisar(false), 4000);
})();

// ---------- Resi en tu celular (v1.109.0, puente/control.py) ----------
// Cuando el Control del celular está prendido (en Marki), cada 4 s Resi le pasa al puente los clientes "por atender":
// nombre, categoría, la plática corta, el borrador y los últimos 4 dígitos de sus números (nunca el número completo
// ni el domicilio). El celular puede pedir dos cosas: "mandar" (pasa por enviarRespuesta: las mismas reglas de siempre)
// y "cerrar" (Ya lo atendí). Si el control está apagado, solo pregunta cada 30 s si ya lo prendieron (sin mandar datos).
(() => {
  if (!window.PuenteCliente) return;
  let resultados = [], reloj = 0, activo = false, ocupadoCel = false;
  const telsDe = (c) => { const t0 = c.tels || []; return c.telResp && t0.includes(c.telResp) ? [c.telResp, ...t0.filter((t) => t !== c.telResp)] : t0; }; // el mismo orden que en pantalla
  const porAtender = () => Object.values(casos).filter((c) => (c.estado === "abierto" || c.estado === "atender") && !SIN_RESPUESTA.has(c.categoria));
  function paraCelular() {
    return porAtender().sort((a, b) => (CAT[a.categoria] || CAT.otro).orden - (CAT[b.categoria] || CAT.otro).orden || (b.ultimoT || 0) - (a.ultimoT || 0)).slice(0, 60)
      .map((c) => ({ id: String(c.leadId), nombre: `${c.nombre || ""} ${c.apellido || ""}`.trim(), cat: c.categoria || "otro", catTxt: (CAT[c.categoria] || CAT.otro).txt, urgente: !!c.urgente,
        t: c.ultimoT || 0, resumen: c.resumen || "", borrador: c.borrador || "", etapa: c.etapa || "", sugerida: c.etapaSugerida || "", tels: telsDe(c).map((t) => digitos(t).slice(-4)),
        conv: (c.conv || []).slice(-6).map((m) => ({ dir: m.dir === "in" ? "in" : "out", texto: String(m.texto || "").slice(0, 400), t: m.t || 0 })) }));
  }
  // v1.112.0: las etapas que el celular ofrece para mover: las de tus Ajustes y las que ya traen tus leads de esta cuenta
  function etapasConocidas() {
    const vistas = Object.values(casos).flatMap((c) => [c.etapa, c.etapaSugerida]).filter(Boolean).map((e) => String(e).trim());
    const fijas = [cfg.etapaCaliente, cfg.etapaTibio].filter(Boolean);
    const resto = [...new Set(vistas)].filter((e) => !fijas.includes(e) && e !== cfg.etapaBaja).sort((a, b) => a.localeCompare(b));
    return [...new Set([...fijas, ...resto, cfg.etapaBaja].filter(Boolean))].slice(0, 30);
  }
  async function hacer(o) {
    const c = casos[o.caso], quien = c ? `${c.nombre || ""} ${c.apellido || ""}`.trim() || "este cliente" : "";
    if (!c) return { ok: false, msg: "Ese cliente ya no está en la lista." };
    if (!(c.estado === "abierto" || c.estado === "atender")) return { ok: false, msg: `${quien} ya estaba atendido (¿le contestaste desde la Mac?). No mandé nada.` };
    if (o.tipo === "cerrar") { await cerrar(o.caso); decir(`📱 Desde el celular: ${quien} quedó como atendido.`); return { ok: true, msg: `${quien}: ya no aparece en por atender.` }; }
    if (o.tipo === "etapa") return moverDesdeCel(o.caso, String(o.etapa || "").trim());
    if (o.tipo === "mandar") {
      if (SIN_RESPUESTA.has(c.categoria)) return { ok: false, msg: `${quien} pidió no recibir mensajes. No le mandé nada.` };
      const num = telsDe(c)[Number(o.tel) || 0];
      return enviarRespuesta(o.caso, num, personalizar(String(o.texto || ""), c), "📱 Desde el celular");
    }
    return { ok: false, msg: "Orden desconocida." };
  }
  async function latido() {
    if (ocupadoCel) return; ocupadoCel = true;
    try {
      if (!activo) { // apagado: solo pregunta si ya lo prendieron (y si este puente ya sabe de Resi)
        const p = await PuenteCliente.pedir("/control");
        if (!p || !p.activo || !p.resi) return;
        ajustar(true);
      }
      const salen = resultados; resultados = [];
      const j = await PuenteCliente.pedir("/control/resi", { method: "POST", body: { cuenta: YO, casos: paraCelular(), resultados: salen, etapas: etapasConocidas(), info: infoCelular() } });
      if (!j) { resultados = [...salen, ...resultados].slice(-20); return ajustar(false); }
      ajustar(!!j.activo);
      for (const o of j.ordenes || []) { // una por una, a ritmo humano (la política de SMS decide si toca esperar)
        let r; try { r = await hacer(o); } catch (e) { r = { ok: false, msg: e.message }; }
        resultados.push({ id: o.id, ok: !!r.ok, msg: r.msg || "" });
      }
      if ((j.ordenes || []).length) setTimeout(latido, 500); // contestar rápido cómo salió
    } finally { ocupadoCel = false; }
  }
  function ajustar(on) { if (on === activo && reloj) return; activo = on; clearInterval(reloj); reloj = setInterval(latido, on ? 4000 : 30000); }
  ajustar(false); setTimeout(latido, 3000);
  window.rsCelular = { paraCelular, hacer, etapasConocidas }; // pruebas
})();
