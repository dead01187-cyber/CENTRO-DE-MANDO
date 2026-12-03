// =====================================================================
// Texi y Compri (v1.81.0): mandan SMS a los leads que escojas (por etapa del pipeline y/o tag)
// desde OTRA cuenta de Lofty (su propia API key, "txKey", la MISMA para los dos).
// · Texi (tx.html): solo leads Seller (Lofty leadTypes 1).
// · Compri (cb.html): solo leads Buyer (Lofty leadTypes 2).
//   Tipos según developer.lofty.com: Other -1, Seller 1, Buyer 2, Renter 5, Investor 6, Agent 7, Homeowner 8, Landlord 9.
// · Comparten: la llave, las bajas (cuenta "tx"), las respuestas de Resi, el ritmo del número
//   (un SMS cada 6–12 s entre los dos) y no le mandan dos veces el mismo día al mismo número.
// · Cada uno tiene sus plantillas, su lista, su registro de enviados y su contador del día.
// · Texi 2 (t2.html, v1.83.0): leads Seller desde OTRA cuenta de Lofty ("t2Key"), con su propio número y su
//   propio ritmo (manda en paralelo con Texi). Ninguno le escribe el mismo día a un teléfono que ya recibió de otro.
// · Primero arma la lista y te enseña a quién y qué le va a mandar.
// · Nada sale sin tu OK (un solo OK para todos los marcados).
// · Solo manda a números de California.
// · Usa la API de Lofty: POST /v1.0/message/sms/send { leadId, content, phoneNumber, phoneCode }.
// =====================================================================
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ver = (t) => { $("status").textContent = t; };
const decir = (t, nivel) => { ver(t); window.svLog && svLog(t, nivel); };
const hoy = () => new Date().toLocaleDateString("en-CA");
const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
const creadoLofty = (s) => Date.parse(String(s || "").replace(/GMT$/, "Z")) || 0;
const dia = (ms) => ms ? new Date(ms).toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric" }) : "";
const fecha = (ms) => new Date(ms).toLocaleString("es-MX", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

// Claves de área de California
const LADAS_CA = new Set("209 213 279 310 323 341 350 369 408 415 424 442 510 530 559 562 619 626 628 650 657 661 669 707 714 747 760 805 818 820 831 840 858 909 916 925 949 951".split(" "));
const digitos = (t) => { let d = String(t || "").replace(/\D/g, ""); if (d.length === 11 && d[0] === "1") d = d.slice(1); return d; };
const esCA = (t) => { const d = digitos(t); return d.length === 10 && LADAS_CA.has(d.slice(0, 3)); };
const bonito = (d) => `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;

const PLANTILLA_EJEMPLO = { id: "p1", nombre: "Saludo", texto: "Hi {nombre}, this is Mark with Rubio Real Estate. Are you still the owner of {direccion}? I have a buyer interested in the area." };
// ¿Texi o Compri? Lo dice la página (data-mod="tx" o "cb")
const AGENTES = {
  tx: { nombre: "Texi", tipo: "Seller", codigo: 1, re: /seller/i, ejemplo: PLANTILLA_EJEMPLO, llave: "txKey", cuenta: "tx" },
  // Texi 2 (v1.83.0): leads Seller desde OTRA cuenta de Lofty, con su propia llave y su propio número
  t2: { nombre: "Texi 2", tipo: "Seller", codigo: 1, re: /seller/i, ejemplo: PLANTILLA_EJEMPLO, llave: "t2Key", cuenta: "t2" },
  cb: { nombre: "Compri", tipo: "Buyer", codigo: 2, re: /buyer/i,
    ejemplo: { id: "p1", nombre: "Compradores", texto: "Hi {nombre}, this is Mark with Rubio Real Estate. Are you still looking for a home in {ciudad}? I can send you new listings that match what you want." }, llave: "txKey", cuenta: "tx" },
};
const YO = AGENTES[document.documentElement.dataset.mod] ? document.documentElement.dataset.mod : "tx", A = AGENTES[YO];
const MISMA_CUENTA = A.cuenta === "tx"; // Texi y Compri comparten cuenta (y sus Resis); Texi 2 tiene la suya
const K = (s) => YO + s; // llaves propias de cada agente: tx… / cb… (Config, Plantillas, Lista, Enviados, Hoy)
let plantillas = [], selId = "", lista = [], corriendo = false, parar = false;

// ---------- API de Lofty de la OTRA cuenta ----------
async function api(path, opts = {}) {
  const txKey = (await chrome.storage.local.get(A.llave))[A.llave];
  if (!txKey) throw Object.assign(new Error(`Falta la API key de la cuenta de Lofty de ${A.nombre} (arriba, en “Cuenta de Lofty para los SMS”).`), { sinKey: true });
  let r;
  for (let intento = 0; ; intento++) { // 429 = Lofty pide ir más lento (no procesó nada): esperar y reintentar
    r = await fetch("https://api.lofty.com/v1.0" + path, {
      method: opts.method || "GET",
      headers: { Authorization: "token " + txKey, "X-Error-Status": "true", ...(opts.body ? { "Content-Type": "application/json" } : {}) },
      ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
    });
    if (r.status !== 429 || intento >= 4) break;
    const ra = parseInt(r.headers.get("Retry-After") || "", 10);
    ver(`Lofty pidió ir más lento; espero ${ra > 0 ? ra : 2 * 2 ** intento} s…`);
    await sleep(ra > 0 ? ra * 1000 : 2000 * 2 ** intento);
  }
  const cuerpo = await r.text();
  let d = {}; try { d = cuerpo ? JSON.parse(cuerpo) : {}; } catch (e) { d = { message: cuerpo }; }
  if (!r.ok) throw Object.assign(new Error(`Lofty respondió ${r.status}` + (d.message ? `: ${String(d.message).slice(0, 140)}` : "")), { status: r.status });
  return d;
}

// ---------- Configuración ----------
async function cargar() {
  const st = await chrome.storage.local.get([K("Config"), K("Plantillas"), A.llave]), txConfig = st[K("Config")] || {}, txPlantillas = st[K("Plantillas")], txKey = st[A.llave];
  plantillas = Array.isArray(txPlantillas) && txPlantillas.length ? txPlantillas : [A.ejemplo];
  // Ahora se presenta como Mark (antes Christopher): actualiza las plantillas guardadas
  if (plantillas.some((p) => /\bthis is Christopher\b|\bsoy Christopher\b/i.test(p.texto || ""))) { plantillas = plantillas.map((p) => ({ ...p, texto: String(p.texto || "").replace(/\b(this is|soy) Christopher\b/gi, "$1 Mark") })); chrome.storage.local.set({ [K("Plantillas")]: plantillas }); }
  selId = plantillas.some((p) => p.id === txConfig.plantilla) ? txConfig.plantilla : plantillas[0].id;
  $("etapa").value = txConfig.etapa || ""; $("tag").value = txConfig.tag || ""; $("orden").value = txConfig.orden === "nuevos" ? "nuevos" : "viejos";
  $("cuentaTxt").textContent = txKey ? "· conectada" : "· falta la API key";
  if (!txKey) $("cuenta").open = true;
  pintarPlantillas();
}
const plantilla = () => plantillas.find((p) => p.id === selId) || plantillas[0];
function guardarCfg() { chrome.storage.local.set({ [K("Config")]: { etapa: $("etapa").value.trim(), tag: $("tag").value.trim(), plantilla: selId, orden: $("orden").value } }); }
function guardarPlantillas() { chrome.storage.local.set({ [K("Plantillas")]: plantillas }); }
function pintarPlantillas() {
  $("plantilla").innerHTML = plantillas.map((p) => `<option value="${esc(p.id)}"${p.id === selId ? " selected" : ""}>${esc(p.nombre || "(sin nombre)")}</option>`).join("");
  const p = plantilla(); $("plNombre").value = p.nombre; $("plTexto").value = p.texto; largo();
}
function largo() { const n = $("plTexto").value.length; $("largo").textContent = `${n} caracteres` + (n > 160 ? " (más de 160: puede llegar en 2 partes)" : ""); $("largo").className = n > 320 ? "mal" : ""; }
$("plantilla").onchange = () => { selId = $("plantilla").value; guardarCfg(); pintarPlantillas(); pintarLista(); };
$("plNombre").oninput = () => { plantilla().nombre = $("plNombre").value; guardarPlantillas(); $("plantilla").selectedOptions[0].textContent = $("plNombre").value || "(sin nombre)"; };
$("plTexto").oninput = () => { plantilla().texto = $("plTexto").value; guardarPlantillas(); largo(); pintarLista(); };
$("nueva").onclick = () => { const p = { id: "p" + Date.now(), nombre: `Plantilla ${plantillas.length + 1}`, texto: "" }; plantillas.push(p); selId = p.id; guardarPlantillas(); guardarCfg(); pintarPlantillas(); $("plTexto").focus(); };
$("borrarPl").onclick = () => {
  if (plantillas.length < 2) { ver("Debe quedar al menos una plantilla."); return; }
  plantillas = plantillas.filter((p) => p.id !== selId); selId = plantillas[0].id; guardarPlantillas(); guardarCfg(); pintarPlantillas(); pintarLista();
};
["etapa", "tag"].forEach((id) => ($(id).onchange = () => guardarCfg()));
// Orden: por fecha en que se creó el lead en Lofty (los que no traen fecha van al final)
function ordenar() {
  const nuevos = $("orden").value === "nuevos";
  lista.sort((a, b) => (!a.creado) - (!b.creado) || (nuevos ? b.creado - a.creado : a.creado - b.creado));
}
$("orden").onchange = () => { guardarCfg(); ordenar(); chrome.storage.local.set({ [K("Lista")]: lista }); pintarLista(); };
$("guardarKey").onclick = async () => {
  const k = $("key").value.trim();
  if (!k) { ver("Pega primero la API key."); return; }
  await chrome.storage.local.set({ [A.llave]: k }); $("key").value = "";
  ver("Probando la API key…");
  try { await api("/leads?limit=1"); $("cuentaTxt").textContent = "· conectada"; decir(`Listo: la cuenta de Lofty de ${A.nombre} responde bien${MISMA_CUENTA ? " (es la misma de Texi y Compri)" : ""}.`); $("cuenta").open = false; }
  catch (e) { $("cuentaTxt").textContent = "· la API key no funcionó"; decir(`La API key no funcionó: ${e.message}`, "error"); }
};
$("quitarKey").onclick = async () => { await chrome.storage.local.remove(A.llave); $("cuentaTxt").textContent = "· falta la API key"; ver(MISMA_CUENTA ? "Quité la API key (Texi y Compri usan la misma)." : `Quité la API key de ${A.nombre}.`); };

// ---------- Mensaje para cada lead ----------
function calleDe(l) {
  const props = l.leadPropertyList || [];
  const p = props.find((x) => /home/i.test(x.label || "") && x.streetAddress) || props.find((x) => x.streetAddress) || (l.streetAddress ? l : null);
  return p ? { calle: String(p.streetAddress || "").trim(), ciudad: String(p.city || "").trim() } : { calle: "", ciudad: "" };
}
const tc = (s) => String(s || "").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
function mensaje(x) {
  return (plantilla().texto || "").replace(/\{nombre\}/gi, x.nombre).replace(/\{apellido\}/gi, x.apellido)
    .replace(/\{direccion\}/gi, x.calle || "your property").replace(/\{ciudad\}/gi, x.ciudad || "your area").trim();
}
const destinos = (x) => x.ca; // a TODOS sus números de California

// Solo leads del tipo de este agente (Texi: Seller = 1; Compri: Buyer = 2); a veces viene como texto
function esDelTipo(l) {
  const tipos = [].concat(l.leadTypes || [], l.leadType != null ? l.leadType : [], l.type != null ? l.type : []);
  return tipos.some((t) => {
    const v = t && typeof t === "object" ? t.id ?? t.typeId ?? t.name ?? t.typeName : t;
    return Number(v) === A.codigo || A.re.test(String(v));
  });
}

// ---------- 1) Buscar leads (etapa y/o tag) ----------
// ---------- Opt-out: Lofty dice que el lead (o ese número) no recibe textos ----------
const OPTOUT = /unsubscrib|do not (text|call)|opt.?out|dnc/i;
const consentDe = (s) => String(s && typeof s === "object" ? s.state || s.name || s.value || "" : s || "");
// Números (10 dígitos) que Lofty tiene marcados como opt-out (phoneConsentStates va en el mismo orden que phones)
function numerosOptOut(l) {
  const fuera = new Set(), phones = [].concat(l.phones || []), est = [].concat(l.phoneConsentStates || []);
  const st = estadosTel(l);
  phones.forEach((p, i) => { if (OPTOUT.test(consentDe(est[i])) || st[i] === 4 || st[i] === 5) fuera.add(digitos(p && typeof p === "object" ? p.phone || p.number || p.value : p)); });
  return fuera;
}
const leadOptOut = (l) => l.cannotText === true || l.unsubscription === true; // Fase 1: también "unsubscription" (como Limpi)
// phoneStatuses (mismo orden que phones): 1 = Bad Number, 2 = Valid Number, 3 = Talked, 4 = DNC Number, 5 = DNC Contact
const estadosTel = (l) => [].concat(l.phoneStatuses || []).map(Number);
const telDe = (p) => digitos(p && typeof p === "object" ? p.phone || p.number || p.value : p);
// Si un número al que vamos a mandar está como "Bad Number", lo cambia a "Valid Number" en Lofty (y lo verifica)
async function validarNumeros(x, lf) {
  const phones = [].concat(lf.phones || []), est = estadosTel(lf);
  const malos = phones.map((p, i) => i).filter((i) => est[i] === 1 && x.ca.includes(telDe(phones[i])));
  if (!malos.length) return "";
  const nuevo = phones.map((p, i) => (malos.includes(i) ? 2 : est[i] || 2));
  try {
    await api(`/leads/${encodeURIComponent(x.id)}`, { method: "PUT", body: { phones, phoneStatuses: nuevo } });
    const dl = await api(`/leads/${encodeURIComponent(x.id)}`); const ver2 = estadosTel(dl.lead || dl.data || dl);
    const ok = malos.every((i) => ver2[i] === 2);
    return ok ? `cambié ${malos.length} “Bad Number” a “Valid Number”` : "no pude cambiar el “Bad Number” en Lofty";
  } catch (e) { return "no pude cambiar el “Bad Number”: " + e.message; }
}
const errorEsOptOut = (m) => /unsubscri|opt.?out|consent|do not (text|call)|cannot text|can'?t text|not allowed to (text|send)|permission to (text|contact)|blocked/i.test(String(m || ""));

async function buscar() {
  if (corriendo) return;
  const etapa = $("etapa").value.trim(), tag = $("tag").value.trim();
  if (!etapa && !tag) { ver("Escribe una etapa del pipeline o un tag."); $("etapa").focus(); return; }
  guardarCfg();
  corriendo = true; parar = false; $("buscar").disabled = true; $("mandar").disabled = true; $("confirma").hidden = true;
  window.robot && robot.set("trabajando", "Buscando leads en Lofty…");
  const st0 = await chrome.storage.local.get([K("Enviados"), "rsNoEscribir", "rcNoEscribir", "rsRespondieron", "rcRespondieron", "rsNoEntregados", "smsBajas"]);
  // v1.110.0: Resi es de la cuenta de Texi y Compri; Resi 2 de la de Texi 2. Cada agente solo respeta los datos de su cuenta (otros ids).
  for (const k of MISMA_CUENTA ? ["rcNoEscribir", "rcRespondieron"] : ["rsNoEscribir", "rsRespondieron", "rsNoEntregados"]) delete st0[k];
  const { rsNoEntregados = {}, smsBajas = {} } = st0, txEnviados = st0[K("Enviados")] || {};
  // Resi (Texi y Compri) o Resi 2 (Texi 2) anotan las bajas y quién contestó en su cuenta
  const rsNoEscribir = { ...(st0.rsNoEscribir || {}), ...(st0.rcNoEscribir || {}) }, rsRespondieron = { ...(st0.rsRespondieron || {}), ...(st0.rcRespondieron || {}) };
  const bajaTel = (smsBajas.tels || {}), bajaLead = (smsBajas.leads || {});
  const encontrados = []; let revisados = 0, sinCA = 0, noSeller = 0, bajas = 0, noEntrega = 0, optOut = 0, conAnna = 0;
  // Fase Anna 1: los leads que están con Anna (AI Sales Agent de Lofty) y no están silenciados no entran
  let poolAnna = new Set();
  try { if (window.Cerebro && MISMA_CUENTA) poolAnna = new Set((await Cerebro.poolAnna()).map((x) => x.leadId)); }
  catch (e) { decir(`No pude leer el pool de Anna (${e.message}); reviso uno por uno antes de mandar.`); }
  try {
    for (let offset = 0; offset < 20000 && !parar; ) {
      ver(`Buscando en Lofty${etapa ? ` la etapa “${etapa}”` : ""}${tag ? ` con el tag “${tag}”` : ""}… (${revisados} revisados, ${encontrados.length} encontrados)`);
      const d = await api(`/leads?limit=100&offset=${offset}` + (etapa ? `&stage=${encodeURIComponent(etapa)}` : ""));
      const leads = d.leads || d.data || [];
      if (!leads.length) break;
      for (const l of leads) {
        revisados++;
        if (etapa && norm(l.stage) !== norm(etapa)) continue;
        if (tag && !(l.tags || []).some((t) => norm(t.tagName || t.name || t) === norm(tag))) continue;
        if (!esDelTipo(l)) { noSeller++; continue; } // solo los de su tipo (Seller o Buyer)
        if (poolAnna.has(String(l.leadId || l.id)) && !(await Cerebro.muteado(String(l.leadId || l.id)).catch(() => false))) { conAnna++; continue; } // lo trabaja Anna
        if (rsNoEscribir[String(l.leadId || l.id)] || bajaLead[`${A.cuenta}:${l.leadId || l.id}`]) { bajas++; continue; } // Resi / baja permanente: pidió que no le escribieran, número equivocado o enojado
        if (leadOptOut(l)) { optOut++; continue; } // Lofty: no se le pueden mandar textos (opt-out)
        const fueraOpt = numerosOptOut(l);
        const tels = [...new Set([...(l.phones || []), l.phone, l.mobilePhone, l.homePhone, l.workPhone].filter(Boolean).map((p) => digitos(p && typeof p === "object" ? p.phone || p.number || p.value : p)).filter((x) => x.length === 10))];
        const id = String(l.leadId || l.id);
        let ca = tels.filter(esCA);
        if (!ca.length) { sinCA++; continue; }
        if (fueraOpt.size) { ca = ca.filter((n) => !fueraOpt.has(n)); if (!ca.length) { optOut++; continue; } } // números marcados Do Not Text / Unsubscribed
        if (ca.some((n) => bajaTel[n])) { ca = ca.filter((n) => !bajaTel[n]); if (!ca.length) { bajas++; continue; } } // bajas permanentes por número
        // Resi: números que ya fallaron 2+ veces (Undelivered) no se vuelven a usar
        const ne = rsNoEntregados[id];
        if (ne) { ca = ne.todos ? [] : ca.filter((n) => !(ne.nums || []).includes(n)); if (!ca.length) { noEntrega++; continue; } }
        const { calle, ciudad } = calleDe(l);
        const env = txEnviados[id], resp = rsRespondieron[id];
        encontrados.push({ id, nombre: tc(l.firstName || "").split(" ")[0] || "there", apellido: tc(l.lastName || ""), calle: tc(calle), ciudad: tc(ciudad),
          ca, fuera: tels.filter((n) => !esCA(n)).length, tipo: YO, seller: YO === "tx", creado: creadoLofty(l.createTime || l.createdTime || l.createDate), etapa: l.stage || "", antes: env ? env.t : 0,
          marcado: !(env && Date.now() - env.t < 7 * 864e5) && !resp, respondio: resp ? resp.t : 0, estado: "", detalle: "" });
      }
      offset += leads.length;
      if (leads.length < 100) break;
    }
    lista = encontrados; ordenar();
    await chrome.storage.local.set({ [K("Lista")]: lista.map((x) => ({ ...x })) });
    pintarLista();
    const salte = [noSeller ? `${noSeller} que no son ${A.tipo}` : "", sinCA ? `${sinCA} sin número de CA` : "", bajas ? `${bajas} que pidieron no recibir SMS (Resi)` : "", optOut ? `${optOut} opt-out en Lofty (no reciben textos)` : "", conAnna ? `${conAnna} que trabaja Anna` : "", noEntrega ? `${noEntrega} cuyos números no reciben SMS (Resi)` : ""].filter(Boolean).join(", ");
    if (!lista.length) decir(`No encontré leads ${A.tipo}${etapa ? ` en “${etapa}”` : ""}${tag ? ` con el tag “${tag}”` : ""} con teléfono de California` + (salte ? ` (salté ${salte})` : "") + ".");
    else decir(`Encontré ${lista.length} lead(s) ${A.tipo} con teléfono de California` + (salte ? ` (salté ${salte})` : "") + `. Revisa la lista y el mensaje; cuando estés listo dale “Revisar y mandar”.`);
    window.robot && robot.set(lista.length ? "feliz" : "idle", lista.length ? `${lista.length} leads listos para revisar` : "Sin leads");
  } catch (e) {
    decir(e.sinKey ? e.message : `No pude traer los leads: ${e.message}`, "error");
    window.robot && robot.set("error", "No pude traer los leads");
  } finally { corriendo = false; $("buscar").disabled = false; contar(); }
}

// ---------- Lista: separada en "Faltan", "Ya mandados" y "Opt-out / error" ----------
let vista = "faltan";
const grupo = (x) => (x.estado === "enviado" || (x.antes && x.estado !== "mandando") ? "mandados" : x.estado === "error" || x.estado === "saltado" ? "problema" : "faltan");
function pintarVistas() {
  const n = { faltan: 0, mandados: 0, problema: 0 }; for (const x of lista) n[grupo(x)]++;
  $("vFaltan").textContent = `Faltan (${n.faltan.toLocaleString()})`; $("vMandados").textContent = `Ya mandados (${n.mandados.toLocaleString()})`; $("vProblema").textContent = `Saltados / error (${n.problema.toLocaleString()})`;
  for (const [id, v] of [["vFaltan", "faltan"], ["vMandados", "mandados"], ["vProblema", "problema"]]) $(id).classList.toggle("on", vista === v);
  $("marcarTodos").hidden = $("desmarcar").hidden = vista !== "faltan";
}
function pintarLista() {
  pintarVistas();
  if (!lista.length) { $("lista").innerHTML = `<li class="empty">Escribe una etapa o un tag y dale “Buscar leads”. Te enseño a quién le voy a mandar y qué dice el mensaje antes de mandar nada.</li>`; contar(); return; }
  const idx = lista.map((x, i) => i).filter((i) => grupo(lista[i]) === vista);
  const MAX = 500; // con miles de leads se enseñan los primeros 500 (el envío sí toma todos los marcados)
  if (!idx.length) { $("lista").innerHTML = `<li class="empty">${vista === "faltan" ? "Ya no falta nadie: a todos los de la lista ya se les mandó." : vista === "mandados" ? "Todavía no se le ha mandado a ninguno de esta lista." : "Ninguno con opt-out o error."}</li>`; contar(); return; }
  $("lista").innerHTML = idx.slice(0, MAX).map((i) => { const x = lista[i];
    const est = x.estado === "enviado" ? `<span class="tag ok">enviado</span>` : x.estado === "error" ? `<span class="tag bad" title="${esc(x.detalle)}">error</span>` : x.estado === "mandando" ? `<span class="tag wait">mandando…</span>` : x.estado === "saltado" ? `<span class="tag wait" title="${esc(x.detalle)}">saltado</span>` : "";
    return `<li><input type="checkbox" data-i="${i}" ${x.marcado && grupo(x) === "faltan" ? "checked" : ""} ${grupo(x) !== "faltan" || x.estado ? "disabled" : ""}>
      <div class="addr"><b>${esc(`${x.nombre === "there" ? "" : x.nombre} ${x.apellido}`.trim() || "(sin nombre)")}</b> ${est}
      <small>${x.creado ? `En Lofty desde ${dia(x.creado)} · ` : ""}${destinos(x).map(bonito).join(" · ")}${x.fuera ? ` · ${x.fuera} de fuera de CA (no se manda)` : ""}${x.calle ? ` · ${esc(x.calle)}` : ""}</small>
      ${x.antes ? `<small>Ya le mandé un SMS el ${fecha(x.antes)}</small>` : ""}
      ${x.respondio ? `<small>Ya contestó un SMS el ${fecha(x.respondio)}: síguelo en Resi (no lo marqué)</small>` : ""}
      ${x.estado === "error" ? `<small style="color:#b91c1c">${esc(x.detalle)}</small>` : x.estado === "saltado" ? `<small style="color:#854d0e">${esc(x.detalle)}</small>` : x.estado === "enviado" && x.detalle ? `<small style="color:#166534">${esc(x.detalle)}</small>` : ""}
      <div class="sms">${esc(mensaje(x))}</div></div></li>`;
  }).join("") + (idx.length > MAX ? `<li class="empty">…y ${(idx.length - MAX).toLocaleString()} más (enseño los primeros ${MAX}).</li>` : "");
  $("lista").querySelectorAll("input[type=checkbox]").forEach((c) => (c.onchange = () => { lista[+c.dataset.i].marcado = c.checked; chrome.storage.local.set({ [K("Lista")]: lista }); contar(); }));
  contar();
}
const porMandar = () => lista.filter((x) => x.marcado && !x.estado && grupo(x) === "faltan"); // a los que ya se les mandó no se les vuelve a mandar
async function contar() {
  const txHoy = (await chrome.storage.local.get(K("Hoy")))[K("Hoy")] || {};
  $("nLista").textContent = lista.filter((x) => grupo(x) === "faltan").length.toLocaleString(); $("nMarcados").textContent = porMandar().length.toLocaleString();
  $("nHoy").textContent = txHoy.dia === hoy() ? txHoy.n || 0 : 0;
  pintarCuota();
  $("mandar").disabled = corriendo || !porMandar().length;
}
$("marcarTodos").onclick = () => { lista.forEach((x) => { if (!x.estado && grupo(x) === "faltan") x.marcado = true; }); chrome.storage.local.set({ [K("Lista")]: lista }); pintarLista(); };
["vFaltan", "vMandados", "vProblema"].forEach((id) => ($(id).onclick = () => { vista = { vFaltan: "faltan", vMandados: "mandados", vProblema: "problema" }[id]; pintarLista(); }));
$("desmarcar").onclick = () => { lista.forEach((x) => { if (!x.estado && grupo(x) === "faltan") x.marcado = false; }); chrome.storage.local.set({ [K("Lista")]: lista }); pintarLista(); };

// ---------- 2) Revisar y dar el OK ----------
$("mandar").onclick = () => {
  const m = porMandar(); if (!m.length) return;
  const n = m.reduce((s, x) => s + destinos(x).length, 0);
  if (!plantilla().texto.trim()) { ver("La plantilla está vacía."); return; }
  $("confTxt").innerHTML = `Vas a mandar <b>${n} SMS</b> a <b>${m.length} lead(s)</b> con la plantilla <b>${esc(plantilla().nombre)}</b>, desde la cuenta de Lofty de ${MISMA_CUENTA ? "Texi y Compri" : A.nombre}, en orden de <b>${$("orden").value === "nuevos" ? "más nuevos a más viejos" : "más viejos a más nuevos"}</b>.<br>
    Ejemplo: <i>${esc(mensaje(m[0]))}</i><br><span class="hint">Un SMS mandado ya no se puede borrar. Mando uno cada 6–12 segundos ${MISMA_CUENTA ? `(turnándome con ${YO === "cb" ? "Texi" : "Compri"} si los dos están mandando)` : "(desde su propio número)"}; puedes parar cuando quieras.</span>`;
  { const mt = $("metaCaja") ? leerMeta() : { activa: false }; // con meta: se avisa el ritmo y cuántos van a salir
    if (mt.activa) { const sigue = META_SMS.vigente(metaEstado, mt), faltan = sigue ? metaEstado.n - metaEstado.enviados : mt.n;
      $("confTxt").innerHTML += `<br><b>Meta de envío:</b> ${sigue ? `sigo con la meta en curso, faltan <b>${faltan}</b> SMS` : `<b>${mt.n} SMS</b> en ${mt.duracion} ${mt.unidad === "dias" ? "día(s)" : "hora(s)"}`}, repartidos parejo` + (n > faltan ? ` (de los ${n} marcados solo salen ${faltan}; el resto se queda en la lista)` : "") + `. Deja esta pestaña abierta.`; } }
  $("confirma").hidden = false; $("confirma").scrollIntoView({ block: "nearest" });
};
$("no").onclick = () => { $("confirma").hidden = true; ver("Cancelado: no mandé nada."); };
$("si").onclick = () => { $("confirma").hidden = true; mandar(); };

// ---------- Turno del número (compartido entre Texi y Compri) ----------
// Los dos mandan desde el mismo número virtual de Lofty. Con un candado entre pestañas, nunca sale más de
// un SMS cada 6–12 s entre los dos, y ninguno le manda a un número que ya recibió un SMS de Texi o Compri hoy
// (día de California). Regresa "ok", "yaHoy" o "parado".
const diaCA = (ms = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(ms);
async function turnoNumero(num, parado) {
  const correr = async () => {
    const ULT = A.cuenta === "tx" ? "smsUltimoTx" : "smsUltimo_" + A.cuenta; // un ritmo por número (por cuenta)
    const { [ULT]: smsUltimoTx = 0, smsRegistro = [] } = await chrome.storage.local.get([ULT, "smsRegistro"]);
    const hoyCA = diaCA();
    if (smsRegistro.some((e) => e && e.estado === "enviado" && e.tel === num && ["Texi", "Compri", "Texi 2"].includes(e.fuente) && diaCA(e.t) === hoyCA)) return "yaHoy";
    let espera = smsUltimoTx + 6000 + Math.random() * 6000 - Date.now();
    // Fase B: si el puente está prendido, él aparta el lugar entre TODOS los robots que usan este número
    const p = window.SMS && SMS.turnoCompartido ? await SMS.turnoCompartido(A.cuenta, Math.max(0, espera)) : null;
    if (p != null) espera = Math.max(espera, p);
    for (let t = 0; t < espera; t += 500) { if (parado()) return "parado"; await sleep(Math.min(500, espera - t)); }
    await chrome.storage.local.set({ [ULT]: Date.now() });
    return "ok";
  };
  return typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request("sms-numero-" + A.cuenta, correr) : correr();
}

// ---------- 3) Mandar ----------
async function mandar() {
  if (corriendo) return;
  const m = porMandar(); if (!m.length) return;
  corriendo = true; parar = false; $("buscar").disabled = true; $("mandar").disabled = true;
  let ok = 0, mal = 0, sms = 0, primerError = "", saltados = 0, validados = 0, metaCumplida = false;
  await prepararMeta();
  try {
    for (const x of m) {
      if (parar) break;
      if (meta.activa && metaEstado && metaEstado.enviados >= metaEstado.n) { metaCumplida = true; parar = true; break; }
      let notaTel = "";
      // Justo antes de mandar: revisar en Lofty que no se haya dado de baja (STOP) desde que se armó la lista
      try {
        const llNo = MISMA_CUENTA ? "rsNoEscribir" : "rcNoEscribir"; const noEsc = (await chrome.storage.local.get(llNo))[llNo] || {}; // Resi o Resi 2, según la cuenta
        const dl = await api(`/leads/${encodeURIComponent(x.id)}`); const lf = dl.lead || dl.data || dl;
        const fueraOpt = numerosOptOut(lf);
        if (noEsc[x.id] || leadOptOut(lf)) {
          await SMS.marcarBaja({ leadId: x.id, cuenta: A.cuenta, tels: x.ca, motivo: "opt-out en Lofty", fuente: A.nombre });
          x.estado = "saltado"; x.detalle = "opt-out: Lofty dice que ya no recibe textos"; saltados++; pintarLista(); continue;
        }
        if (fueraOpt.size) await SMS.marcarBaja({ tels: [...fueraOpt], motivo: "Do Not Text / DNC en Lofty", fuente: A.nombre });
        if (fueraOpt.size) { x.ca = x.ca.filter((n) => !fueraOpt.has(n)); if (!x.ca.length) { x.estado = "saltado"; x.detalle = "opt-out: sus números están marcados Do Not Text / DNC"; saltados++; pintarLista(); continue; } }
        notaTel = await validarNumeros(x, lf); if (notaTel) { if (/^cambié/.test(notaTel)) validados++; ver(`${x.nombre} ${x.apellido}: ${notaTel}`); }
      } catch (e) {
        // Fase 1 · falla cerrada: si no se pudo confirmar en Lofty que no se dio de baja, NO se manda
        x.estado = "error"; x.detalle = "no pude revisar en Lofty si se dio de baja; no le mandé nada (" + e.message + ")"; mal++;
        if (!primerError) primerError = `${x.nombre} ${x.apellido} → no pude revisar opt-out: ${e.message}`;
        if (e.status === 401 || e.status === 403) parar = true;
        await chrome.storage.local.set({ [K("Lista")]: lista }); pintarLista();
        if (mal >= 3 && !ok) { decir(`No pude revisar el opt-out de los primeros 3 leads; me detengo. Lofty dijo: ${primerError}`, "error"); break; }
        continue;
      }
      // Fase Anna 1: el Cerebro (24 h entre todos, una persona le escribió, está con Anna). Falla cerrada.
      if (window.Cerebro) {
        const cb = await Cerebro.puedo({ leadId: x.id, canal: "sms", robot: A.nombre, llave: A.llave, respetaAnna: MISMA_CUENTA }); // Anna es de la cuenta principal: no aplica a Texi 2
        if (!cb.ok) {
          x.estado = cb.codigo === "error" ? "error" : "saltado"; x.detalle = "Cerebro: " + cb.motivo;
          if (cb.codigo === "error") { mal++; if (!primerError) primerError = cb.motivo; if (cb.sinKey || cb.status === 401 || cb.status === 403) parar = true; } else saltados++;
          await chrome.storage.local.set({ [K("Lista")]: lista }); pintarLista(); continue;
        }
      }
      x.estado = "mandando"; pintarLista();
      window.robot && robot.set("trabajando", `Mandando SMS a ${x.nombre} ${x.apellido}…`);
      const contenido = mensaje(x);
      const errores = [], optNums = []; let enviados = 0;
      for (const num of destinos(x)) {
        if (parar) break;
        if (!esCA(num)) continue; // doble seguro
        // Meta de envío: repartir los SMS en el tiempo que pidió el jefe (y esperar el horario si la meta sigue viva)
        if (meta.activa) { const sigue = await turnoMeta(() => parar); if (sigue === "cumplida") { metaCumplida = true; parar = true; break; } if (sigue !== "ok") break; }
        // Fase 1: política común de SMS (bajas permanentes, horario 8–21 h de California; falla cerrada)
        const pol = await SMS.puedeMandar({ tel: num, leadId: x.id, cuenta: A.cuenta, fuente: A.nombre });
        if (!pol.ok) {
          await SMS.anotar({ fuente: A.nombre, leadId: x.id, tel: num, estado: "bloqueado", motivo: pol.motivo });
          if (pol.baja) { optNums.push(`${bonito(num)}: ${pol.motivo}`); continue; }
          errores.push(`${bonito(num)}: ${pol.motivo}`); if (!primerError) primerError = pol.motivo;
          if (pol.horario || pol.tope || /política/.test(pol.motivo)) { parar = true; decir(`Me detengo: ${pol.motivo}.`, "error"); break; }
          continue;
        }
        // Turno del número (compartido con el otro agente) y "ya recibió hoy" de Texi o Compri
        const turno = await turnoNumero(num, () => parar);
        if (turno === "parado") { await SMS.devolverLugar(); break; }
        if (turno === "yaHoy") { await SMS.devolverLugar(); await SMS.anotar({ fuente: A.nombre, leadId: x.id, tel: num, estado: "bloqueado", motivo: "ya recibió un SMS hoy de Texi o Compri" }); errores.push(`${bonito(num)}: ya recibió un SMS hoy de Texi o Compri`); continue; }
        ver(`Mandando SMS a ${x.nombre} ${x.apellido} · ${bonito(num)}… (${ok + mal + 1} de ${m.length})`);
        try { await api("/message/sms/send", { method: "POST", body: { leadId: Number(x.id), content: contenido, phoneNumber: num, phoneCode: "1" } }); sms++; enviados++;
          await SMS.anotar({ fuente: A.nombre, leadId: x.id, tel: num, estado: "enviado", plantilla: plantilla().nombre, texto: contenido });
          if (meta.activa) await contarMeta(); }
        catch (e) {
          await SMS.devolverLugar();
          await SMS.anotar({ fuente: A.nombre, leadId: x.id, tel: num, estado: "error", motivo: e.message });
          if (errorEsOptOut(e.message)) { await SMS.marcarBaja({ tel: num, motivo: "Lofty rechazó por opt-out", fuente: A.nombre }); optNums.push(`${bonito(num)}: ${e.message}`); continue; }
          errores.push(`${bonito(num)}: ${e.message}`); if (!primerError) primerError = `${x.nombre} ${x.apellido} ${bonito(num)} → ${e.message}`; if (e.status === 401 || e.status === 403) parar = true; }
      }
      if (enviados) {
        x.estado = "enviado"; x.detalle = [notaTel, ...errores].filter(Boolean).join(" · "); ok++;
        const st1 = await chrome.storage.local.get([K("Enviados"), K("Hoy")]), txEnviados = st1[K("Enviados")] || {}, txHoy = st1[K("Hoy")] || {};
        txEnviados[x.id] = { t: Date.now(), plantilla: plantilla().nombre, n: enviados };
        const ks = Object.keys(txEnviados); if (ks.length > 3000) ks.sort((a, b) => txEnviados[a].t - txEnviados[b].t).slice(0, ks.length - 3000).forEach((k) => delete txEnviados[k]);
        await chrome.storage.local.set({ [K("Enviados")]: txEnviados, [K("Hoy")]: { dia: hoy(), n: (txHoy.dia === hoy() ? txHoy.n || 0 : 0) + enviados } });
      } else if (errores.length) { x.estado = "error"; x.detalle = [notaTel, ...errores].filter(Boolean).join(" · "); mal++; }
      else if (optNums.length) { x.estado = "saltado"; x.detalle = "opt-out según Lofty · " + optNums.join(" · "); saltados++; }
      else x.estado = ""; // no se alcanzó a mandar (se paró antes)
      await chrome.storage.local.set({ [K("Lista")]: lista });
      pintarLista();
      if (mal >= 3 && !ok) { decir(`Fallaron los primeros 3 SMS; me detengo para que revises. Lofty dijo: ${primerError}`, "error"); break; }
    }
    const txt = `${metaCumplida ? `Meta cumplida (${metaEstado.n} SMS). ` : parar ? "Detenido. " : "Listo: "}mandé ${sms} SMS a ${ok} lead(s)` + (validados ? `; cambié ${validados} de “Bad Number” a “Valid Number”` : "") + (saltados ? `; salté ${saltados} opt-out` : "") + (mal ? `; ${mal} con error. Primer error: ${primerError}` : "") + ".";
    decir(txt, mal && !ok ? "error" : undefined);
    window.robot && robot.set(mal && !ok ? "error" : "feliz", txt);
  } finally { corriendo = false; $("buscar").disabled = false; await chrome.storage.local.set({ [K("Lista")]: lista }); pintarLista(); }
}
$("buscar").onclick = buscar;
$("stop").onclick = () => { parar = true; ver("Parando…"); };

chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && (ch[K("Hoy")] || ch[A.llave])) { contar(); if (ch[A.llave]) $("cuentaTxt").textContent = ch[A.llave].newValue ? "· conectada" : "· falta la API key"; } });
(async () => {
  await cargar();
  const txLista = (await chrome.storage.local.get(K("Lista")))[K("Lista")] || [];
  lista = txLista.filter((x) => (x.tipo || (x.seller ? "tx" : "")) === YO).map((x) => ({ ...x, estado: x.estado === "mandando" ? "" : x.estado })); // listas viejas sin el filtro Seller se descartan
  { const txEnviados = (await chrome.storage.local.get(K("Enviados")))[K("Enviados")] || {}; for (const x of lista) if (!x.antes && txEnviados[x.id] && x.estado !== "enviado") x.antes = txEnviados[x.id].t; }
  ordenar();
  pintarLista();
})();

// ---------- Paquete mensual de SMS de la cuenta de Lofty (politica-sms.js) ----------
async function pintarCuota() {
  if (!$("cuotaCaja") || !window.SMS || !SMS.cuota) return;
  const q = await SMS.cuota(A.cuenta), f = (n) => n.toLocaleString("en-US");
  $("cuotaCuenta").textContent = MISMA_CUENTA ? "· cuenta de Texi (la comparten Texi, Compri, Resi, Rayo, Marki y Cemi)" : "· cuenta de Texi 2";
  $("cuotaUsados").textContent = f(q.usados); $("cuotaLimite").textContent = f(q.limite); $("cuotaQuedan").textContent = f(q.quedan);
  $("cuotaBarra").style.width = Math.min(100, q.pct) + "%"; $("cuotaBarra").style.background = q.pct >= 100 ? "#dc2626" : q.pct >= 80 ? "#f59e0b" : "var(--c)";
  $("cuotaDetener").checked = q.detener;
  $("cuotaNota").textContent = (q.lleno ? "Se acabó el paquete de este mes. " : q.pct >= 80 ? `Ya va en ${q.pct}% del paquete. ` : "") + "Cuento lo que mandan los robots desde esta computadora; lo mandado a mano o por Anna no lo veo. Con “Ajustar” lo igualas con lo que diga Lofty. Se reinicia el día 1.";
}
if ($("cuotaAjustar")) {
  $("cuotaAjustar").onclick = async () => {
    const q = await SMS.cuota(A.cuenta);
    const u = prompt(`¿Cuántos SMS lleva esta cuenta en el mes según Lofty? (yo llevo contados ${q.usados})`, String(q.usados)); if (u == null) return;
    const l = prompt("¿De cuántos SMS es el paquete mensual de esta cuenta?", String(q.limite)); if (l == null) return;
    const nu = parseInt(String(u).replace(/[^0-9]/g, ""), 10), nl = parseInt(String(l).replace(/[^0-9]/g, ""), 10);
    if (!(nu >= 0) || !(nl >= 0)) { ver("Escribe solo números."); return; }
    await SMS.ponerCuota(A.cuenta, { usados: nu, limite: nl }); pintarCuota(); window.svLog && svLog(`${A.nombre}: paquete de SMS ajustado a ${nu} de ${nl} este mes.`);
  };
  $("cuotaDetener").onchange = async () => { await SMS.ponerCuota(A.cuenta, { detener: $("cuotaDetener").checked }); pintarCuota(); };
  chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch.smsCuota) pintarCuota(); });
}

// ---------- Meta de envío: "200 SMS en 4 horas" (meta-sms-core.js) ----------
// El robot reparte los SMS parejo en el tiempo pedido: espera = tiempo útil que queda ÷ SMS que faltan (mínimo 6 s).
// Cuenta solo las horas en que se puede mandar; fuera de horario espera y sigue solo mientras la meta no venza.
// La meta en curso se guarda: si cierras o recargas, al volver a mandar continúa donde iba (hasta que venza o la reinicies).
let meta = { activa: false, n: 200, duracion: 4, unidad: "horas" }, metaEstado = null;
const horaTxt = (ms) => new Date(ms).toLocaleString("es-MX", { weekday: "short", hour: "numeric", minute: "2-digit" });
const durTxt = (ms) => (ms >= 90e3 ? `${Math.round(ms / 60e3)} min` : `${Math.round(ms / 1000)} s`);
function leerMeta() { return META_SMS.limpia({ activa: $("metaActiva").checked, n: $("metaN").value, duracion: $("metaDur").value, unidad: $("metaUni").value }); }
async function pintarMeta() {
  if (!$("metaCaja")) return;
  meta = leerMeta(); $("metaFila").style.opacity = $("metaActiva").checked ? 1 : .55;
  const horario = await SMS.config();
  if (!$("metaActiva").checked) $("metaTxt").textContent = "Apagada: manda todos los marcados seguidos, uno cada 6–12 segundos.";
  else if (!meta.activa) $("metaTxt").textContent = "Escribe cuántos SMS y en cuánto tiempo.";
  else { const p = META_SMS.previa(meta, Date.now(), horario);
    $("metaTxt").textContent = `Un SMS cada ~${durTxt(p.esperaMs)} · Terminaría ${horaTxt(p.fin)}` + (p.horasUtiles * 3600e3 < META_SMS.duraMs(meta) - 60e3 ? ` (de ese tiempo, solo ${p.horasUtiles} h son de horario para mandar)` : "") +
      (p.apretado ? ` · ⚠ No alcanza: a ritmo humano caben como ${p.noAlcanza} en ese tiempo` : "") + " · Si se acaban los leads marcados antes, ahí termina."; }
  const viva = metaEstado && META_SMS.vigente(metaEstado, meta);
  $("metaAvance").hidden = !(metaEstado && (viva || corriendo));
  if (metaEstado) { $("metaHechos").textContent = metaEstado.enviados; $("metaTotal").textContent = metaEstado.n; $("metaBarra").style.width = Math.min(100, Math.round((metaEstado.enviados / metaEstado.n) * 100)) + "%";
    if (!corriendo) $("metaSig").textContent = viva ? `en pausa · vence ${horaTxt(metaEstado.fin)}` : ""; }
}
async function guardarMeta() { meta = leerMeta(); await chrome.storage.local.set({ [K("Meta")]: { activa: $("metaActiva").checked, n: meta.n, duracion: meta.duracion, unidad: meta.unidad } }); pintarMeta(); }
async function prepararMeta() {
  if (!$("metaCaja")) { meta = { activa: false }; return; }
  meta = leerMeta(); if (!meta.activa) return;
  if (!META_SMS.vigente(metaEstado, meta)) { metaEstado = META_SMS.nueva(meta); window.svLog && svLog(`${A.nombre}: meta de ${meta.n} SMS en ${meta.duracion} ${meta.unidad === "dias" ? "día(s)" : "hora(s)"}; termina ${horaTxt(metaEstado.fin)}.`); }
  else window.svLog && svLog(`${A.nombre}: sigo con la meta en curso (${metaEstado.enviados} de ${metaEstado.n}).`);
  await chrome.storage.local.set({ [K("MetaEstado")]: metaEstado }); pintarMeta();
}
async function contarMeta() { metaEstado.enviados++; await chrome.storage.local.set({ [K("MetaEstado")]: metaEstado }); pintarMeta(); }
// Espera lo que toca antes del siguiente SMS. Regresa "ok", "cumplida", "vencida" o "parado".
async function turnoMeta(parado) {
  for (let avisado = false; ; ) {
    const horario = await SMS.config(), p = META_SMS.plan({ estado: metaEstado, horario });
    if (p.alcanzada) return "cumplida";
    if (p.vencida) { decir(`Se acabó el tiempo de la meta: mandé ${metaEstado.enviados} de ${metaEstado.n}.`); return "vencida"; }
    if (!p.enHorario) { // fuera de horario: se espera a que abra (la meta sigue viva)
      if (!avisado) { decir(`Fuera de horario (${horario.desde}:00–${horario.hasta}:00 California). La meta sigue: espero y continúo solo; llevo ${metaEstado.enviados} de ${metaEstado.n}.`); window.robot && robot.set("pausa", "Fuera de horario: sigo solo"); avisado = true; }
      for (let t = 0; t < 30000; t += 500) { if (parado()) return "parado"; await sleep(500); }
      continue;
    }
    if (!metaEstado.enviados) return "ok"; // el primero sale de una vez
    const espera = META_SMS.conAzar(p.esperaMs);
    for (let t = 0; t < espera; t += 500) { if (parado()) return "parado";
      $("metaSig").textContent = `siguiente en ${durTxt(espera - t)} · termina ${horaTxt(metaEstado.fin)}`; await sleep(Math.min(500, espera - t)); }
    $("metaSig").textContent = "mandando…";
    return "ok";
  }
}
if ($("metaCaja")) {
  ["metaActiva", "metaN", "metaDur", "metaUni"].forEach((id) => { $(id).onchange = guardarMeta; $(id).oninput = () => pintarMeta(); });
  $("metaReiniciar").onclick = async () => { if (corriendo) { ver("Primero dale Parar."); return; } metaEstado = null; await chrome.storage.local.remove(K("MetaEstado")); pintarMeta(); ver("Meta reiniciada: la próxima vez empieza de cero."); };
  (async () => { const st = await chrome.storage.local.get([K("Meta"), K("MetaEstado")]), m = st[K("Meta")];
    if (m) { $("metaActiva").checked = !!m.activa; $("metaN").value = m.n; $("metaDur").value = m.duracion; $("metaUni").value = m.unidad === "dias" ? "dias" : "horas"; }
    metaEstado = st[K("MetaEstado")] || null; pintarMeta(); })();
}
