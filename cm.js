// =====================================================================
// Cemi: manda el CMA por SMS a TODOS los leads de una etapa (Warm), una vez cada mes, con el botón "Send CMA" de Lofty.
// ALCANCE Y CONTINUIDAD
// · Procesa toda la lista, del Last Touch más antiguo al más reciente, hasta terminarla. Sin tope de tandas ni de leads.
// · Lleva la cuenta en grupos de 20, pero al terminar un grupo sigue solo con el siguiente: no pausa ni pide permiso.
// · La autorización del jefe cubre los envíos que cumplan TODAS las reglas (cemi-core.js + Cerebro + horario).
// ERRORES
// · Problema de un lead (dato ambiguo, no hay "Send CMA", solo "Cloud CMA", error al crear el CMA): se anota, se salta y sigue.
// · Si un SMS pudo haber salido NO se manda otra vez: se revisa el historial UNA vez; si no se confirma queda "incierto".
// · Solo se detiene TODO por un bloqueo general (sesión de Lofty cerrada, navegador sin responder, Lofty no contesta):
//   avisa en la bitácora y en la notificación de la extensión dónde se quedó y qué falta. Al volver a "Empezar" retoma ahí.
// · Fuera de horario (8–21 California, política de SMS) espera y sigue solo al abrir el horario.
// EL SMS: uno solo por lead, el de Lofty: "Hi! click on the link for your home value" + el enlace del reporte (CEMI_CORE.TEXTO).
//   Sin SMS de presentación. Si la ventana de Lofty propone otro texto, ese lead se omite (CEMI_CORE.textoOk).
// PASO FINAL ("Send CMA" en la pantalla de Lofty): está en enviarEnLofty(). Hasta que se calibre con la prueba de 1 lead,
// devuelve "bloqueo" y el botón Empezar queda apagado: Cemi NO improvisa clics.
// =====================================================================
const K = window.CEMI_CORE;
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ver = (t) => { $("status").textContent = t; };
const decir = (t, nivel) => { ver(t); window.svLog && svLog(t, nivel); };
const fecha = (ms) => (ms ? new Date(ms).toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "2-digit" }) : "nunca");
const NOMBRE = "Cemi";
let cfg = { etapa: "Warm", cuenta: "txKey", dias: 30, auto: false, calibrado: false };
let cola = { ids: [], leads: {}, t: 0 }, registro = {}, corriendo = false, parar = false, vista = "faltan";
const CUENTA = () => (cfg.cuenta === "t2Key" ? "t2" : "tx");

async function api(path, opts = {}) {
  const key = (await chrome.storage.local.get(cfg.cuenta))[cfg.cuenta];
  if (!key) throw Object.assign(new Error("Falta la API key de esa cuenta de Lofty (ponla en la pestaña de Texi o de Texi 2)."), { sinKey: true });
  let r;
  for (let i = 0; ; i++) {
    r = await fetch("https://api.lofty.com/v1.0" + path, { method: opts.method || "GET", headers: { Authorization: "token " + key, "X-Error-Status": "true" } });
    if (r.status !== 429 || i >= 4) break;
    const ra = parseInt(r.headers.get("Retry-After") || "", 10); await sleep(ra > 0 ? ra * 1000 : 2000 * 2 ** i);
  }
  const cuerpo = await r.text(); let d = {}; try { d = cuerpo ? JSON.parse(cuerpo) : {}; } catch (e) { d = { message: cuerpo }; }
  if (!r.ok) throw Object.assign(new Error(`Lofty respondió ${r.status}` + (d.message ? `: ${String(d.message).slice(0, 120)}` : "")), { status: r.status });
  return d;
}

// Historial de SMS del lead, leído fresco de Lofty (sin la memoria corta del Cerebro)
async function historial(id) { const d = await api(`/communication/text?leadId=${encodeURIComponent(id)}&limit=40`); return d.texts || d.data || d.list || (Array.isArray(d) ? d : []); }

// ---------- Estado ----------
async function cargar() {
  const st = await chrome.storage.local.get(["cmConfig", "cmCola", "cmRegistro", "txKey", "t2Key"]);
  cfg = { ...cfg, ...(st.cmConfig || {}) }; cola = st.cmCola || cola; registro = st.cmRegistro || {};
  $("etapa").value = cfg.etapa; $("cuenta").value = cfg.cuenta; $("dias").value = cfg.dias; $("auto").checked = !!cfg.auto;
  $("smsTxt").textContent = `${K.TEXTO}\n[enlace al CMA de su casa, lo pone Lofty]`;
  $("cuentaTxt").textContent = st[cfg.cuenta] ? "Cuenta conectada. Ojo: Brave debe tener abierta la sesión de Lofty de ESTA misma cuenta." : "Falta la API key de esa cuenta (ponla en la pestaña de Texi o de Texi 2).";
  pintar();
}
function guardarCfg() {
  cfg = { ...cfg, etapa: $("etapa").value.trim() || "Warm", cuenta: $("cuenta").value, dias: Math.min(120, Math.max(7, parseInt($("dias").value, 10) || 30)), auto: $("auto").checked };
  return chrome.storage.local.set({ cmConfig: cfg });
}
["etapa", "cuenta", "dias", "auto"].forEach((id) => ($(id).onchange = async () => { await guardarCfg(); cargar(); }));
const guardarRegistro = () => chrome.storage.local.set({ cmRegistro: registro });
async function anotar(id, estado, motivo = "") {
  registro[String(id)] = { t: Date.now(), estado, motivo };
  const n = K.resumen(registro, cola.ids, { dias: cfg.dias });
  await chrome.storage.local.set({ cmRegistro: registro, cmRes: { t: Date.now(), ...n, corriendo } });
}

function pintar() {
  const n = K.resumen(registro, cola.ids, { dias: cfg.dias });
  $("nFaltan").textContent = n.faltan; $("nEnv").textContent = n.enviados; $("nOmi").textContent = n.omitidos + n.errores; $("nInc").textContent = n.inciertos;
  $("candado").hidden = !!cfg.calibrado; $("run").disabled = corriendo || !cfg.calibrado || !cola.ids.length;
  document.querySelectorAll(".vistas button").forEach((b) => b.classList.toggle("on", b.dataset.v === vista));
  const ahora = Date.now(), fresco = (r) => r && ahora - r.t < cfg.dias * K.DIA;
  const de = (id) => { const r = registro[id]; return !fresco(r) ? "faltan" : r.estado === "enviado" ? "enviado" : r.estado === "incierto" || r.estado === "enviando" ? "incierto" : "omitido"; };
  const ids = cola.ids.filter((id) => de(id) === vista);
  $("lista").innerHTML = ids.length ? ids.slice(0, 200).map((id) => { const l = cola.leads[id] || {}, r = registro[id];
    return `<li><div class="addr"><b>${esc(l.nombre || id)}</b> <small>${esc(l.calle || "sin domicilio")} · Last Touch: ${fecha(l.toque)}</small>${fresco(r) && r.motivo ? `<small>${esc(r.motivo)}</small>` : ""}
      <a class="hint" target="_blank" rel="noopener" href="https://crm.lofty.com/admin/home/detail?leadId=${encodeURIComponent(id)}">Abrir en Lofty</a></div></li>`; }).join("") + (ids.length > 200 ? `<li class="empty">…y ${ids.length - 200} más.</li>` : "")
    : `<li class="empty">${cola.ids.length ? "Nadie en este grupo." : "Dale “Armar la lista” para ver a quién le toca."}</li>`;
  $("avance").textContent = cola.t ? `Lista armada el ${new Date(cola.t).toLocaleString("es-MX")} · ${cola.ids.length} lead(s) en “${cola.etapa || cfg.etapa}”.` : "";
}
document.querySelectorAll(".vistas button").forEach((b) => (b.onclick = () => { vista = b.dataset.v; pintar(); }));

// ---------- 1) Armar la lista (todos los de la etapa, del Last Touch más antiguo al más reciente) ----------
async function buscar() {
  if (corriendo) return false;
  await guardarCfg(); $("buscar").disabled = true;
  window.robot && robot.set("trabajando", "Armando la lista…");
  try {
    const todos = [];
    for (let offset = 0; offset < 50000; ) {
      ver(`Leyendo “${cfg.etapa}” en Lofty… ${todos.length} lead(s)`);
      const d = await api(`/leads?limit=100&offset=${offset}&stage=${encodeURIComponent(cfg.etapa)}`), leads = d.leads || d.data || [];
      if (!leads.length) break;
      todos.push(...leads.filter((l) => String(l.stage || "").trim().toLowerCase() === cfg.etapa.toLowerCase()));
      offset += leads.length; if (leads.length < 100) break;
      await sleep(250);
    }
    const ord = K.ordenar(todos);
    cola = { t: Date.now(), etapa: cfg.etapa, ids: ord.map((l) => String(l.leadId)), leads: Object.fromEntries(ord.map((l) => { const d = K.domicilio(l);
      return [String(l.leadId), { nombre: `${l.firstName || ""} ${l.lastName || ""}`.trim(), toque: K.ultimoToque(l), calle: d.ok ? `${d.calle}${d.ciudad ? ", " + d.ciudad : ""}` : "" }]; })) };
    await chrome.storage.local.set({ cmCola: cola });
    const n = K.resumen(registro, cola.ids, { dias: cfg.dias });
    decir(`Cemi: ${cola.ids.length} lead(s) en “${cfg.etapa}”, ordenados del Last Touch más antiguo al más reciente. Les toca CMA a ${n.faltan}; ${n.enviados} ya lo recibieron en los últimos ${cfg.dias} días.`);
    window.robot && robot.set("feliz", `${n.faltan} por mandar`);
    return true;
  } catch (e) { decir(`Cemi: no pude armar la lista: ${e.message}`, "error"); window.robot && robot.set("error", "No pude leer Lofty"); return false; }
  finally { $("buscar").disabled = false; pintar(); }
}

// ---------- Paso final en la pantalla de Lofty ----------
// Devuelve { estado: "enviado" | "omitido" | "incierto" | "bloqueo", motivo }.
// SIN CALIBRAR: no se conoce el orden exacto de botones después de "Send CMA", así que no se toca nada.
async function enviarEnLofty(/* lead, domicilio */) {
  return { estado: "bloqueo", motivo: "falta calibrar el paso “Send CMA” con la prueba de 1 lead" };
}
// Lo que corre DENTRO de la ficha del lead durante la prueba: busca "Send CMA", le da clic y describe lo que aparece. No manda nada.
function sondaEnPagina(calle) {
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const txt = (e) => (e.innerText || e.textContent || "").replace(/\s+/g, " ").trim();
  // todos los elementos, también los que viven dentro de shadow DOM
  const todos = (raiz = document) => { const o = []; const ver = (n) => { for (const e of n.querySelectorAll("*")) { o.push(e); if (e.shadowRoot) ver(e.shadowRoot); } }; ver(raiz); return o; };
  const hojas = (re, soloVisibles = true) => todos().filter((e) => (!soloVisibles || visible(e)) && re.test(txt(e)) && ![...e.children].some((c) => re.test(txt(c))));
  const pinta = (e) => `<${e.tagName.toLowerCase()} class="${String(e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className).slice(0, 60)}"${visible(e) ? "" : " OCULTO"}> ${txt(e).slice(0, 70)}`;
  return (async () => {
    const out = { marco: window === top ? "principal" : "interno", url: location.href.slice(0, 160), titulo: document.title };
    for (let i = 0; i < 60 && txt(document.body).length < 200; i++) await espera(500); // esperar a que cargue la ficha
    await espera(3000);
    out.letras = txt(document.body).length;
    if (window === top && (/login|signin/i.test(location.href) || document.querySelector("input[type=password]"))) return { ...out, bloqueo: "la sesión de Lofty está cerrada" };
    if (out.letras < 50) return out; // marco vacío
    // bajar poco a poco para que carguen las secciones de abajo (Properties)
    const cajas = [document.scrollingElement, ...todos().filter((e) => e.scrollHeight > e.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(e).overflowY))].filter(Boolean);
    for (const c of cajas.slice(0, 6)) { for (let y = 0; y <= c.scrollHeight; y += 500) { c.scrollTop = y; await espera(250); } }
    await espera(1200);
    const reCalle = calle ? new RegExp(calle.split(/\s+/).slice(0, 2).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "i") : null;
    out.pestanas = hojas(/^(engagement|profile|activity|timeline|properties|property|transactions?|insights?|details?|overview|tasks?|notes?)$/i).slice(0, 14).map(pinta);
    out.conCma = hojas(/cma/i, false).slice(0, 15).map(pinta);
    out.parecidos = hojas(/home valu|valuation|market report|send report|presentation/i, false).slice(0, 12).map(pinta);
    out.titulosProperties = hojas(/^propert(y|ies)\b.{0,20}$/i, false).slice(0, 6).map(pinta);
    const dir = reCalle ? hojas(reCalle, false)[0] : null;
    if (dir) { // la tarjeta de la propiedad: subir hasta un contenedor razonable y describir lo que tiene
      let t = dir; for (let k = 0; k < 6 && t.parentElement && txt(t.parentElement).length < 600; k++) t = t.parentElement;
      t.scrollIntoView({ block: "center" }); await espera(800);
      t.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true })); t.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); await espera(1200); // algunos botones salen al pasar el mouse
      out.tarjeta = { texto: txt(t).slice(0, 500), controles: [...t.querySelectorAll("button, a, [role=button], svg, i, img, [class*=icon], [class*=btn], [class*=more], [class*=menu]")].slice(0, 30).map((e) => pinta(e) + (e.getAttribute("title") || e.getAttribute("aria-label") ? ` [${e.getAttribute("title") || e.getAttribute("aria-label")}]` : "")),
        html: t.outerHTML.replace(/\s+/g, " ").replace(/ data-v-[a-z0-9]+(="")?/g, "").slice(0, 2500) };
      out.conCmaDespues = hojas(/cma/i, false).slice(0, 10).map(pinta);
    } else out.tarjeta = "no encontré el domicilio en esta pantalla";
    const cma = hojas(/^send cma$/i);
    out.sendCma = cma.length; out.cloudCma = hojas(/cloud ?cma/i, false).length;
    if (!cma.length) return { ...out, nota: "no encontré “Send CMA” visible; no di clic en nada" };
    cma[0].scrollIntoView({ block: "center" }); await espera(600); cma[0].click(); await espera(7000);
    const vent = todos().filter((e) => e.matches('[role=dialog], .el-dialog, .el-drawer, .modal, [class*="dialog"], [class*="modal"], [class*="popup"], [class*="drawer"]')).filter(visible).filter((e) => txt(e).length > 10).sort((a, b) => txt(a).length - txt(b).length)[0];
    out.ventana = vent ? { clase: String(vent.className).slice(0, 120), texto: txt(vent).slice(0, 1500),
      botones: [...vent.querySelectorAll("button, a, [role=button], input, textarea, select, [role=radio], [role=tab], label")].filter(visible).slice(0, 40).map((e) => pinta(e) + (e.placeholder ? ` [${e.placeholder}]` : "") + (e.value ? ` =${String(e.value).slice(0, 80)}` : "")) }
      : { nota: "después del clic no apareció ninguna ventana", texto: txt(document.body).slice(-800) };
    return out; // se deja la ventana abierta para que el jefe la vea; NO se da clic en ningún botón de enviar
  })();
}
async function probar() {
  if (corriendo) return;
  await guardarCfg(); $("probar").disabled = true;
  try {
    if (!cola.ids.length && !(await buscar())) return;
    let lead = null, rev = null;
    for (const id of cola.ids.slice(0, 60)) { // el primero de la lista al que sí le toca
      const d = await api(`/leads/${encodeURIComponent(id)}`), l = d.lead || d.data || d;
      rev = K.revisar(l, { etapa: cfg.etapa, dias: cfg.dias, registro, esCA: SMS.esCA }); if (rev.ok) { lead = l; break; }
      await sleep(300);
    }
    if (!lead) { decir("Cemi: no encontré un lead al que le toque CMA para hacer la prueba."); return; }
    ver(`Prueba: abro la ficha de ${lead.firstName || ""} ${lead.lastName || ""} y doy clic en “Send CMA”. No mando nada…`);
    const t = await abrirPestana(`https://crm.lofty.com/admin/home/detail?leadId=${lead.leadId}&type=all`, "nuevos");
    await chrome.tabs.update(t.id, { active: true }).catch(() => {});
    const rs = await chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, func: sondaEnPagina, args: [rev.domicilio.calle] });
    const marcos = rs.map((x) => x && x.result).filter((x) => x && (x.letras >= 50 || x.bloqueo));
    const diag = { version: chrome.runtime.getManifest().version, lead: String(lead.leadId), domicilio: rev.domicilio, bloqueo: (marcos.find((m) => m.bloqueo) || {}).bloqueo, marcos };
    $("diag").textContent = JSON.stringify(diag, null, 2); $("diagCaja").hidden = false;
    await chrome.storage.local.set({ cmDiag: { t: Date.now(), ...diag } });
    decir(diag.bloqueo ? `Cemi (prueba): ${diag.bloqueo}. Abre Lofty en Brave con la cuenta correcta y vuelve a probar.` : `Cemi (prueba): listo, no mandé nada. Copia lo que vi (botón “Copiar”) y pásaselo a Claude para terminar el último paso. Dejé la ficha abierta para que cierres la ventana del CMA.`, diag.bloqueo ? "error" : undefined);
  } catch (e) { decir(`Cemi (prueba): no pude hacer la prueba: ${e.message}`, "error"); }
  finally { $("probar").disabled = false; }
}
$("copiar").onclick = async () => { try { await navigator.clipboard.writeText($("diag").textContent); ver("Copiado. Pégaselo a Claude."); } catch (e) { ver("No pude copiar: selecciona el texto y cópialo a mano."); } };

// ---------- 2) Mandar a todos, sin parar ----------
async function esperarHorario() {
  for (let aviso = false; !parar; ) {
    const c = await SMS.config(); if (SMS.enHorario(c)) return true;
    if (!aviso) { decir(`Cemi: fuera de horario (${c.desde}:00–${c.hasta}:00 California). Espero y sigo solo cuando abra; no hace falta que hagas nada.`); window.robot && robot.set("pausa", "Fuera de horario: sigo solo"); aviso = true; }
    for (let i = 0; i < 60 && !parar; i++) await sleep(1000);
  }
  return false;
}
async function bloqueoGeneral(motivo, i) {
  const n = K.resumen(registro, cola.ids, { dias: cfg.dias }), l = cola.leads[cola.ids[i]] || {};
  const txt = `Cemi se DETUVO por un bloqueo general: ${motivo}. Me quedé en el lead ${i + 1} de ${cola.ids.length} (${l.nombre || cola.ids[i]}), grupo ${K.grupoDe(i)}. Faltan ${n.faltan}. Cuando lo arregles dale “Empezar”: retomo ahí mismo, sin repetir a nadie.`;
  decir(txt, "error"); window.robot && robot.set("ayuda", `Bloqueo: ${motivo}`);
  await chrome.storage.local.set({ cmBloqueo: { t: Date.now(), motivo, i, faltan: n.faltan } });
}
async function correr() {
  if (corriendo) return;
  await guardarCfg();
  if (!cfg.calibrado) { decir("Cemi: falta la prueba de 1 lead; todavía no puedo mandar."); return; }
  if (!cola.ids.length && !(await buscar())) return;
  corriendo = true; parar = false; pintar();
  let enviados = 0, omitidos = 0, inciertos = 0, seguidas = 0, bloqueado = false;
  window.robot && robot.set("trabajando", "Mandando CMA…");
  window.svLog && svLog(`Cemi: empiezo. ${cola.ids.length} lead(s) en “${cfg.etapa}”, del Last Touch más antiguo al más reciente, en grupos de ${K.GRUPO}. No paro entre grupos.`);
  try {
    for (let i = 0; i < cola.ids.length && !parar; i++) {
      const id = cola.ids[i], previo = registro[id];
      if (i && i % K.GRUPO === 0) window.svLog && svLog(`Cemi: grupo ${K.grupoDe(i - 1)} terminado (${i} de ${cola.ids.length}). Sigo con el siguiente.`);
      // quedó a medias en una corrida anterior: se revisa el historial UNA vez y nunca se reenvía
      if (previo && previo.estado === "enviando") {
        let salio = false; try { salio = K.salioCma(await historial(id), previo.t); } catch (e) {}
        await anotar(id, salio ? "enviado" : "incierto", salio ? "confirmado en el historial" : "se interrumpió a medio envío y no pude confirmar en el historial; no lo repito");
        salio ? enviados++ : inciertos++; continue;
      }
      if (previo && Date.now() - previo.t < cfg.dias * K.DIA && ["enviado", "incierto"].includes(previo.estado)) continue;
      if (!(await esperarHorario())) break;
      ver(`Lead ${i + 1} de ${cola.ids.length} · grupo ${K.grupoDe(i)} · ${(cola.leads[id] || {}).nombre || id}`);
      try {
        const d = await api(`/leads/${encodeURIComponent(id)}`), lead = d.lead || d.data || d;
        seguidas = 0;
        const rev = K.revisar(lead, { etapa: cfg.etapa, dias: cfg.dias, registro, esCA: SMS.esCA });
        if (!rev.ok) { await anotar(id, "omitido", rev.motivo); omitidos++; continue; }
        const cb = await Cerebro.puedo({ leadId: id, canal: "sms", robot: NOMBRE, llave: cfg.cuenta });
        if (!cb.ok) { if (cb.codigo === "error") throw Object.assign(new Error(cb.motivo), { status: cb.status, sinKey: cb.sinKey }); await anotar(id, "omitido", "Cerebro: " + cb.motivo); omitidos++; continue; }
        const t0 = Date.now();
        await anotar(id, "enviando");
        let r; try { r = await window.Cemi.enviar(lead, rev.domicilio); } catch (e) { r = { estado: "incierto", motivo: "error a medio envío: " + e.message }; }
        if (r.estado === "bloqueo") { delete registro[id]; await guardarRegistro(); await bloqueoGeneral(r.motivo, i); bloqueado = true; break; }
        if (r.estado === "omitido") { await anotar(id, "omitido", r.motivo); omitidos++; }
        else {
          // enviado o incierto: una sola revisión del historial
          let salio = false; try { await sleep(r.esperaMs == null ? 4000 : r.esperaMs); salio = K.salioCma(await historial(id), t0); } catch (e) {}
          if (salio) { await anotar(id, "enviado", `CMA de ${rev.domicilio.calle}`); enviados++; await Cerebro.anotar({ leadId: id, canal: "sms", robot: NOMBRE, tel: (lead.phones || [])[0] || "" }); }
          else { await anotar(id, "incierto", (r.motivo || "no vi el SMS con el enlace del CMA en el historial") + "; no lo repito"); inciertos++; }
          const ms = window.Cemi.pausaMs(); for (let t = 0; t < ms && !parar; t += 500) await sleep(Math.min(500, ms - t)); // ritmo humano
        }
      } catch (e) {
        seguidas++;
        if (e.sinKey || e.status === 401 || e.status === 403 || seguidas >= 3) { await bloqueoGeneral(e.sinKey || e.status === 401 || e.status === 403 ? e.message : `Lofty falló 3 veces seguidas (${e.message})`, i); bloqueado = true; break; }
        await anotar(id, "error", e.message); omitidos++;
      }
      if (i % 5 === 0) pintar();
    }
    if (!bloqueado) {
      const n = K.resumen(registro, cola.ids, { dias: cfg.dias });
      const txt = `Cemi: ${parar ? "detenido por ti" : "terminé la lista"}. En esta corrida: ${enviados} CMA enviados, ${omitidos} omitidos, ${inciertos} inciertos. Faltan ${n.faltan} de ${n.total}.`;
      decir(txt); window.robot && robot.set(parar ? "pausa" : "feliz", parar ? "Detenido" : `Lista terminada · ${n.enviados} con CMA este mes`);
      await chrome.storage.local.remove("cmBloqueo");
    }
  } finally { corriendo = false; const n = K.resumen(registro, cola.ids, { dias: cfg.dias }); await chrome.storage.local.set({ cmRes: { t: Date.now(), ...n, corriendo: false } }); pintar(); }
}

$("buscar").onclick = buscar; $("probar").onclick = probar; $("run").onclick = correr;
$("stop").onclick = () => { parar = true; ver("Parando al terminar este lead…"); };
window.Cemi = { enviar: enviarEnLofty, pausaMs: () => 45000 + Math.random() * 45000, buscar, correr, probar };
// "Seguir solo": cada hora revisa si hay leads a los que ya les toca (rearmando la lista una vez al día)
setInterval(async () => {
  if (!cfg.auto || !cfg.calibrado || corriendo) return;
  if ((await chrome.storage.local.get("cmBloqueo")).cmBloqueo) return; // un bloqueo general lo levanta el jefe
  if (Date.now() - (cola.t || 0) > K.DIA && !(await buscar())) return;
  if (K.resumen(registro, cola.ids, { dias: cfg.dias }).faltan) correr();
}, 3600e3);
window.Tareas && Tareas.atender("armar", async () => { await buscar(); return $("status").textContent.trim(); });
cargar();
