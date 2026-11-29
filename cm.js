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
// EL SMS: uno solo por lead: "Hi! click on the link for your home value" + el enlace del reporte (CEMI_CORE.armarSms).
//   Lofty propone otro texto más largo ("Hi Joe, Take a look at this comparative market analysis…", 2 SMS): Cemi lo
//   cambia por el corto conservando el enlace. Si en la ventana no hay enlace del CMA, ese lead se omite. Sin SMS de presentación.
// BUILD CMA: al dar Send CMA sale en la ficha una lista de pasos (li.step: nombre en .center; en .right un circulito
//   girando "svg.pending" y luego la palomita). Regla del jefe: esperar las 3 palomitas; al terminar, Lofty abre solo la
//   pestaña del CMA. Si no se completan en 2 minutos, ese lead se omite (error al crear el CMA).
// CAMINO EN LOFTY: ficha → Properties → ⋯ de la casa → Send CMA → Create CMA Report (Subject → Search → Estimate con
//   todos los costos en 0 → Presentation) → "The CMA for … has been published" → globito de texto → ventana
//   COMPARATIVE MARKET ANALYSIS (From / To / mensaje) → Send.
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
  $("smsTxt").textContent = `${K.TEXTO}\n[enlace al CMA de su casa, lo pone Lofty]\n\n(Cabe en 1 SMS. El texto que propone Lofty es más largo y ocupa 2; Cemi lo cambia por este.)`;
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
// ---------- Prueba de 1 lead (NO manda): recorre el camino que enseñó el jefe y anota cada pantalla ----------
// Camino: ficha del lead → pestaña "Properties" → "⋯" de la casa → "Send CMA" (tiene submenú) → asistente
// "Create CMA Report" (Subject → Search → Estimate → Presentation) → ventana para mandar.
// Fase 1 (en la ficha): llega hasta dar clic en Send CMA. Solo da clic en: Properties, el "⋯" y Send CMA / su opción.
function sondaFicha(calle) {
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  const txt = (e) => (e.innerText || e.textContent || "").replace(/\s+/g, " ").trim();
  const hojas = (re) => [...document.querySelectorAll("*")].filter((e) => visible(e) && re.test(txt(e)) && ![...e.children].some((c) => re.test(txt(c))));
  const clase = (e) => String(e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className || "").slice(0, 70);
  const pinta = (e) => `<${e.tagName.toLowerCase()} class="${clase(e)}"> ${txt(e).slice(0, 60)}`;
  const clic = (e) => { e.scrollIntoView({ block: "center" }); for (const t of ["mouseenter", "mouseover", "mousedown", "mouseup"]) e.dispatchEvent(new MouseEvent(t, { bubbles: true })); e.click(); };
  return (async () => {
    // "Build CMA" (visto en el Lofty real): al dar Send CMA sale en la FICHA una lista de pasos <li class="step"> con el
    // nombre en .center y, en .right, un circulito girando (svg.pending) mientras trabaja y la palomita cuando termina.
    // Cuando acaban los 3, Lofty abre solo la pestaña del CMA. Se vigila ~8 veces por segundo para no perder ninguna.
    const build = { pasos: 0, hechos: 0, vistas: [], aparecio: false, completo: false };
    const mirarBuild = () => {
      const lis = [...document.querySelectorAll("li.step")].filter(visible).filter((li) => li.querySelector(".center") && li.querySelector(".right"));
      if (!lis.length) return;
      build.aparecio = true;
      const est = lis.map((li) => { const r = li.querySelector(".right"), gira = !!r.querySelector("svg.pending, [class*=pending], [class*=loading]"); return { paso: txt(li.querySelector(".center")), hecho: !gira && r.children.length > 0, gira }; });
      const hechos = est.filter((x) => x.hecho).length;
      build.pasos = Math.max(build.pasos, lis.length); build.hechos = Math.max(build.hechos, hechos);
      if (lis.length >= 3 && hechos === lis.length) build.completo = true;
      const foto = JSON.stringify(est);
      if (foto !== build.ult && build.vistas.length < 12) { build.ult = foto; build.vistas.push({ ms: Date.now() - build.t0, pasos: est, html: build.vistas.length < 6 ? (lis[0].parentElement || lis[0]).outerHTML.replace(/\s+/g, " ").replace(/ data-v-[a-z0-9]+(="")?/g, "").replace(/ style="[^"]*"/g, "").slice(0, 1600) : undefined }); }
    };
    const esperarBuild = async () => { // hasta 2 minutos: 3 palomitas vistas, o Lofty ya pidió abrir el CMA y el letrero se fue
      for (let k = 0; k < 800; k++) {
        const abierto = !!document.documentElement.dataset.cemiAbre, letrero = [...document.querySelectorAll("li.step")].some(visible);
        if (build.completo && (abierto || k > 40)) break;
        if (abierto && !letrero && k > 10) break;
        await espera(150);
      }
      await espera(1500);
    };
    const out = { fase: "ficha", url: location.href.slice(0, 140), pasos: [] };
    for (let i = 0; i < 60 && txt(document.body).length < 200; i++) await espera(500);
    await espera(2500);
    if (/login|signin/i.test(location.href) || document.querySelector("input[type=password]")) return { ...out, bloqueo: "la sesión de Lofty está cerrada" };
    const tab = hojas(/^properties(\s*\d+)?$/i)[0];
    if (!tab) return { ...out, nota: "no encontré la pestaña Properties", pestanas: hojas(/^(overview|searches|transactions|documents|automations)(\s*\d+)?$/i).map(pinta) };
    clic(tab); await espera(3500); out.pasos.push("clic en la pestaña Properties");
    const palabras = String(calle || "").split(/\s+/).slice(0, 2).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
    const dir = palabras ? hojas(new RegExp(palabras, "i"))[0] : null;
    out.propiedades = hojas(/\b[A-Z]{2}\s+\d{5}\b/).slice(0, 6).map((e) => txt(e).slice(0, 90));
    if (!dir) return { ...out, nota: "no encontré la casa del lead en Owned Properties" };
    let tarjeta = dir; for (let k = 0; k < 6 && tarjeta.parentElement && txt(tarjeta.parentElement).length < 400; k++) tarjeta = tarjeta.parentElement;
    out.tarjeta = { texto: txt(tarjeta).slice(0, 300), html: tarjeta.outerHTML.replace(/\s+/g, " ").replace(/ data-v-[a-z0-9]+(="")?/g, "").slice(0, 1800) };
    // Selectores vistos en el Lofty real (29-nov-2026): la tarjeta es .lead-properties-card; el "⋯" es
    // .property-action .more-action-icon; adentro, "Send CMA" es un selector .cma-select-wrapper con sus opciones.
    const card = dir.closest(".lead-properties-card, .property-item") || tarjeta;
    const puntos = card.querySelector(".property-action .more-action-icon") || card.querySelector(".more-action-icon, .icon-more_01");
    if (!puntos) return { ...out, nota: "no encontré el botón ⋯ (More Action) de la casa" };
    const limpio = (e) => e.outerHTML.replace(/\s+/g, " ").replace(/ data-v-[a-z0-9]+(="")?/g, "").replace(/ data-(dark-mod|placement|max-width|max-height|font-size|offset|show-tip|delay|is-show|manual|extra-class|wrapper-max-width)="[^"]*"/g, "");
    clic(puntos); await espera(1500); out.pasos.push("clic en ⋯ (More Action)");
    const caja = card.querySelector(".lead-property-action-dropdown-box") || document.querySelector(".lead-property-action-dropdown-box");
    if (!caja || !visible(caja)) { const ic = card.querySelector(".property-action .com-dropdown-body"); if (ic) { clic(ic); await espera(1500); out.pasos.push("segundo intento sobre el contenedor del ⋯"); } }
    const menu = [...document.querySelectorAll(".lead-property-action-dropdown-box")].find(visible);
    if (!menu) return { ...out, nota: "di clic en ⋯ pero el menú no se abrió", menuHtml: caja ? limpio(caja).slice(0, 3500) : "" };
    out.menu = [...menu.querySelectorAll("[data-tip], li, .com-dropdown-label, [class*=item]")].filter(visible).map(pinta).slice(0, 12);
    const etiqueta = menu.querySelector(".cma-select-wrapper .com-dropdown-label") || hojas(/^send cma$/i)[0];
    if (!etiqueta) return { ...out, nota: "se abrió el ⋯ pero no vi “Send CMA”", menuHtml: limpio(menu).slice(0, 3500) };
    const sel = etiqueta.closest(".cma-select-wrapper") || etiqueta.parentElement;
    for (const t of ["mouseenter", "mouseover", "mousemove"]) { sel.dispatchEvent(new MouseEvent(t, { bubbles: true })); etiqueta.dispatchEvent(new MouseEvent(t, { bubbles: true })); }
    await espera(1500);
    // las opciones viven en el .com-dropdown que es HIJO directo del selector (no confundir con el menú de afuera)
    const lista = () => [...sel.children].find((c) => c.classList.contains("com-dropdown")) || [...document.querySelectorAll(".com-dropdown")].filter(visible).find((d) => !d.contains(sel) && !sel.contains(d) && /cma/i.test(txt(d)));
    const opciones = () => { const d = lista(); return d && visible(d) ? [...d.querySelectorAll("li, [class*=option], [class*=item], [data-tip], span, div")].filter(visible).filter((e) => txt(e) && txt(e).length < 40 && e !== etiqueta && ![...e.children].some((c) => txt(c) === txt(e))) : []; };
    if (!opciones().length) { clic(etiqueta); await espera(1500); out.pasos.push("clic en Send CMA para abrir sus opciones"); }
    const ops = opciones();
    out.submenu = ops.map(pinta); out.selectorHtml = limpio(sel).slice(0, 3000);
    if (!ops.length) return { ...out, nota: "abrí Send CMA pero no vi sus opciones: no di clic en nada más" };
    // Opciones reales (29-nov-2026): "Send CMA", "Send Listing Presentation" y "Cloud CMA" (.com-select-item-text).
    // Solo vale la que dice exactamente "Send CMA". Si no está (o solo hay Cloud CMA), ese lead se omite.
    const buena = ops.filter((e) => /^send cma$/i.test(txt(e)));
    if (buena.length !== 1) return { ...out, nota: ops.some((e) => /cloud/i.test(txt(e))) ? "en el menú no está “Send CMA” (solo Cloud CMA u otras): no di clic" : "no encontré la opción “Send CMA”: no di clic" };
    build.t0 = Date.now(); const reloj = setInterval(mirarBuild, 120); // empieza a vigilar ANTES del clic
    clic(buena[0].closest("li, [class*=select-item]") || buena[0]); out.pasos.push("clic en la opción “Send CMA”");
    await esperarBuild(); clearInterval(reloj); delete build.ult;
    out.buildCma = { ...build, segundos: Math.round((Date.now() - build.t0) / 100) / 10,
      resumen: build.completo ? `vi las ${build.pasos} palomitas` : build.aparecio ? `el letrero salió pero solo alcancé a ver ${build.hechos} de ${build.pasos} palomita(s) antes de que Lofty abriera el CMA` : "no vi el letrero de Build CMA" };
    out.despues = { url: location.href.slice(0, 160), dice: /create cma report/i.test(txt(document.body)) ? "ya dice Create CMA Report en esta pestaña" : "", menuSigueAbierto: [...document.querySelectorAll(".lead-property-action-dropdown-box")].some(visible),
      abre: document.documentElement.dataset.cemiAbre || "" };
    return out;
  })();
}
// Corre en el "mundo" de la página: anota si Lofty intenta abrir otra pestaña (window.open) y si el navegador la bloqueó.
function vigilaAbrir() {
  if (window.__cemiAbre) return; window.__cemiAbre = true;
  const orig = window.open;
  window.open = function (u, ...r) { let w = null, err = ""; try { w = orig.call(window, u, ...r); } catch (e) { err = String(e); }
    try { const l = JSON.parse(document.documentElement.dataset.cemiAbre || "[]"); l.push({ url: String(u || ""), bloqueada: !w, err }); document.documentElement.dataset.cemiAbre = JSON.stringify(l); } catch (e) {}
    return w; };
}
// Vigía de las palomitas del "Build CMA". Se pone en la pestaña del CMA EN CUANTO abre y anota, varias veces por segundo,
// cuántas palomitas hay a la vista y junto a qué texto. Guarda lo visto en la propia página (dataset.cemiBuild).
function vigilaBuild() {
  if (window.__cemiBuild) return; window.__cemiBuild = true;
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden" && getComputedStyle(e).opacity !== "0"; };
  const txt = (e) => (e.innerText || e.textContent || "").replace(/\s+/g, " ").trim();
  const clase = (e) => String(e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className || "");
  const RE = /finish|success|check|done|complete|tick|icon-right|icon-ok/i, FUERA = ".search-modal-backdrop, [class*=inbox-panel], [class*=quickbar], [class*=referral], [class*=nav-section], [class*=sidebar]";
  const est = { max: 0, t0: Date.now(), vistas: [] }; let ult = "";
  const mirar = () => {
    if (!document.body) return;
    const pal = [...document.querySelectorAll("i, span, svg, div, img")].filter((e) => RE.test(clase(e)) && !e.closest(FUERA) && visible(e)).filter((e) => { const r = e.getBoundingClientRect(); return r.width <= 48 && r.height <= 48; });
    const filas = pal.map((e) => { let p = e.parentElement; for (let k = 0; k < 3 && p && !txt(p); k++) p = p.parentElement; return `${clase(e).slice(0, 50)} → ${p ? txt(p).slice(0, 60) : ""}`; });
    const carga = [...document.querySelectorAll("[class*=loading], [class*=spin], [class*=progress]")].filter((e) => !e.closest(FUERA) && visible(e)).map((e) => clase(e).slice(0, 40)).slice(0, 4);
    const letrero = [...document.querySelectorAll("*")].filter((e) => /build(ing)?\b.{0,12}cma/i.test(txt(e)) && txt(e).length < 300 && visible(e)).sort((a, b) => txt(a).length - txt(b).length)[0];
    const foto = JSON.stringify([filas, carga, letrero ? txt(letrero).slice(0, 160) : ""]);
    est.max = Math.max(est.max, pal.length);
    if (foto !== ult && est.vistas.length < 14) { est.vistas.push({ s: Math.round((Date.now() - est.t0) / 100) / 10, palomitas: filas, cargando: carga, letrero: letrero ? txt(letrero).slice(0, 160) : "", html: letrero && est.vistas.filter((v) => v.html).length < 2 ? letrero.outerHTML.replace(/\s+/g, " ").replace(/ data-v-[a-z0-9]+(="")?/g, "").slice(0, 1400) : undefined }); ult = foto; }
    est.ahora = pal.length; est.publicado = /has been published/i.test(txt(document.body));
    try { document.documentElement.dataset.cemiBuild = JSON.stringify(est); } catch (e) {}
  };
  mirar(); setInterval(mirar, 300);
}
// Fase 2 (en el asistente "Create CMA Report"): anota la pantalla y avanza SOLO con "Next". Nunca da clic en enviar.
function sondaAsistente() {
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  const txt = (e) => (e.innerText || e.textContent || "").replace(/\s+/g, " ").trim();
  const clase = (e) => String(e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className || "").slice(0, 60);
  const foto = () => {
    const botones = [...document.querySelectorAll("button, [role=button], a[class*=btn], [class*=button], [class*=btn]")].filter(visible).filter((e) => !e.closest(".search-modal-backdrop, [class*=inbox-panel], [class*=quickbar], [class*=referral-card]") && !/nav-section-title|banner-cta|ask-lofty|collapse-btn|sm-kbd/.test(clase(e))).filter((e) => txt(e) && txt(e).length < 40);
    const paso = [...document.querySelectorAll("[class*=step], [class*=Step]")].filter(visible).map(txt).filter((t) => t && t.length < 30);
    const vent = [...document.querySelectorAll('[role=dialog], .el-dialog, [class*="dialog"], [class*="modal"], [class*="drawer"]')].filter(visible).filter((e) => txt(e).length > 10).sort((a, b) => txt(a).length - txt(b).length)[0];
    return { url: location.href.slice(0, 140), pasos: [...new Set(paso)].slice(0, 8), activo: [...document.querySelectorAll("[class*=active], [class*=current], [class*=process]")].filter(visible).map(txt).filter((t) => /^(\d\s*)?(subject|search|estimate|presentation)$/i.test(t)).slice(0, 3),
      titulos: [...document.querySelectorAll("h1, h2, h3, [class*=title]")].filter(visible).map(txt).filter((t) => t && t.length < 60).slice(0, 12),
      botones: [...new Set(botones.map((e) => `<${e.tagName.toLowerCase()} class="${clase(e)}"${e.disabled ? " APAGADO" : ""}> ${txt(e)}`))].slice(0, 30),
      campos: [...document.querySelectorAll("input, textarea, select")].filter(visible).slice(0, 30).map((e) => { let c = e.parentElement, et = ""; for (let k = 0; k < 4 && c && !et; k++, c = c.parentElement) { const l = [...c.querySelectorAll("label, [class*=label]")].map(txt).find((t) => t && t.length < 40); et = l || ""; } return `${et || "?"} = "${String(e.value).slice(0, 60)}"${e.placeholder ? ` [${e.placeholder}]` : ""}${e.type ? ` (${e.type})` : ""}`; }),
      ventana: vent ? { clase: clase(vent), texto: txt(vent).slice(0, 900) } : null, texto: txt(document.body).slice(0, 500) };
  };
  return (async () => {
    const esAsistente = () => /create cma report|has been published/i.test(txt(document.body));
    for (let i = 0; i < 60 && !esAsistente(); i++) await espera(500);
    if (!esAsistente()) return { fase: "asistente", pantallas: [{ noEsElAsistente: true, url: location.href.slice(0, 160), titulo: document.title, texto: txt(document.body).slice(0, 300) }] };
    // Las palomitas del Build CMA salen en la FICHA (fase 1), no aquí. Aquí solo se espera a que la página termine de pintar.
    for (let k = 0; k < 40 && !/has been published/i.test(txt(document.body)); k++) await espera(500);
    await espera(3000);
    const visto = (() => { try { return JSON.parse(document.documentElement.dataset.cemiBuild || "{}"); } catch (e) { return {}; } })();
    const fueraDelMenu = (e) => !e.closest(".search-modal-backdrop, [class*=inbox-panel], [class*=quickbar], [class*=referral-card]") && !/nav-section-title|banner-cta|ask-lofty|collapse-btn|sm-kbd/.test(clase(e));
    const pantallas = [];
    for (let n = 0; n < 6; n++) {
      const f = foto(); pantallas.push(f); if (!n) f.iconosAlAbrir = (visto.vistas || []).slice(0, 4);
      const b = [...document.querySelectorAll("button, [role=button], a, [class*=btn]")].filter(visible).filter(fueraDelMenu).filter((e) => txt(e) && txt(e).length < 40);
      const peligro = b.filter((e) => /send|text|sms|email|share|publish/i.test(txt(e)));
      const sig = b.find((e) => /^(next|next step|continue|save (&|and) next|save & continue)$/i.test(txt(e)) && !e.disabled);
      if (/has been published/i.test(txt(document.body))) {
        // Pantalla final: "The CMA for … has been published". El SMS se abre con el ícono del globito de texto.
        const chicos = [...document.querySelectorAll("button, [role=button], a, i, svg, span, div")].filter(visible).filter((e) => { const r = e.getBoundingClientRect(); return r.width >= 14 && r.width <= 64 && r.height >= 14 && r.height <= 64 && !txt(e); });
        const desc = (e) => `<${e.tagName.toLowerCase()} class="${clase(e)}"${e.getAttribute("title") ? ` title="${e.getAttribute("title")}"` : ""}${e.getAttribute("aria-label") ? ` aria="${e.getAttribute("aria-label")}"` : ""}> ${(e.querySelector && e.querySelector("use") ? e.querySelector("use").getAttribute("href") || e.querySelector("use").getAttribute("xlink:href") : "") || ""}`;
        f.publicado = true; f.iconos = [...new Set(chicos.map(desc))].slice(0, 40);
        const globo = chicos.filter((e) => /text|sms|message|chat|msg/i.test(desc(e)) && !/email|mail/i.test(desc(e))).filter((e) => !chicos.some((o) => o !== e && e.contains(o) && /text|sms|message|chat|msg/i.test(desc(o))));
        f.globitos = globo.map(desc).slice(0, 6);
        const limpio = (e, n) => e.outerHTML.replace(/\s+/g, " ").replace(/ data-v-[a-z0-9]+(="")?/g, "").replace(/ data-(dark-mod|placement|max-width|max-height|font-size|offset|show-tip|delay|is-show|manual|extra-class|wrapper-max-width)="[^"]*"/g, "").slice(0, n);
        const tituloSms = () => [...document.querySelectorAll("*")].filter(visible).find((e) => /^comparative market analysis$/i.test(txt(e)) && !e.children.length);
        // el globito bueno es el que está junto al sobre (icon-mail_01) y la liga (icon-link): la fila de "compartir"
        const fila = globo.find((e) => e.parentElement && e.parentElement.parentElement && e.parentElement.parentElement.querySelector(".icon-mail_01, .icon-link")) || globo[globo.length - 1];
        if (fila) {
          let zona = fila; for (let k = 0; k < 4 && zona.parentElement && !zona.querySelector(".icon-mail_01"); k++) zona = zona.parentElement;
          f.filaCompartir = limpio(zona, 1500);
          for (const blanco of [fila, fila.parentElement, fila.parentElement && fila.parentElement.parentElement]) {
            if (!blanco || tituloSms()) break;
            blanco.scrollIntoView({ block: "center" }); for (const t of ["mouseenter", "mouseover", "mousedown", "mouseup"]) blanco.dispatchEvent(new MouseEvent(t, { bubbles: true })); blanco.click();
            for (let k = 0; k < 16 && !tituloSms(); k++) await espera(500);
          }
          const tit = tituloSms();
          if (tit) {
            let v = tit; for (let k = 0; k < 8 && v.parentElement && !(v.querySelector("textarea, [contenteditable=true]") && [...v.querySelectorAll("*")].some((e) => /^send$/i.test(txt(e)))); k++) v = v.parentElement;
            const campo = v.querySelector("textarea") || v.querySelector("[contenteditable=true]");
            f.ventanaSms = { clase: clase(v), texto: txt(v).slice(0, 600), mensaje: campo ? (campo.value !== undefined ? campo.value : txt(campo)) : "", campo: campo ? `<${campo.tagName.toLowerCase()} class="${clase(campo)}">` : "no encontré el cuadro del mensaje",
              botones: [...v.querySelectorAll("button, [role=button], [class*=btn]")].filter(visible).filter((e) => txt(e) && txt(e).length < 30).map((e) => `<${e.tagName.toLowerCase()} class="${clase(e)}"> ${txt(e)}`), html: limpio(v, 3500) };
            // cerrar con Cancel (nunca Send) para poder seguir mirando el paso Estimate
            const cancelar = [...v.querySelectorAll("button, [role=button], [class*=btn]")].filter(visible).find((e) => /^cancel$/i.test(txt(e)));
            if (cancelar) { cancelar.click(); await espera(1500); f.ventanaSms.cerrada = "con Cancel"; }
          } else f.ventanaSms = "di clic en el globito (y en sus contenedores) pero no se abrió la ventana COMPARATIVE MARKET ANALYSIS";
        }
        f.botonesPublicado = [...document.querySelectorAll("button, [role=button], [class*=btn]")].filter(visible).filter(fueraDelMenu).filter((e) => txt(e) && txt(e).length < 30).map((e) => `<${e.tagName.toLowerCase()} class="${clase(e)}"> ${txt(e)}`).slice(0, 15);
        f.alto = "llegué a la pantalla final; NO di clic en Send"; break;
      }
      if (peligro.length) { f.alto = `aquí ya hay botones de mandar (${peligro.map(txt).slice(0, 5).join(" | ")}): me detengo sin tocar nada`; break; }
      if (!sig) { f.alto = "no encontré un botón Next: me detengo"; break; }
      f.clic = `clic en “${txt(sig)}”`; sig.scrollIntoView({ block: "center" }); sig.click(); await espera(7000);
    }
    return { fase: "asistente", pantallas };
  })();
}
// Fase 3: el paso "Estimate" del mismo CMA (se entra por su dirección: …/cma/guide/stepN?id=…). Solo MIRA.
function sondaEstimate() {
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  const txt = (e) => (e.innerText || e.textContent || "").replace(/\s+/g, " ").trim();
  const clase = (e) => String(e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className || "").slice(0, 70);
  const limpio = (e, n) => e.outerHTML.replace(/\s+/g, " ").replace(/ data-v-[a-z0-9]+(="")?/g, "").replace(/ data-(dark-mod|placement|max-width|max-height|font-size|offset|show-tip|delay|is-show|manual|extra-class|wrapper-max-width)="[^"]*"/g, "").replace(/ style="[^"]*"/g, "").slice(0, n);
  return (async () => {
    for (let i = 0; i < 50 && !/create cma report/i.test(txt(document.body)); i++) await espera(500);
    await espera(6000);
    const tit = [...document.querySelectorAll("*")].filter(visible).find((e) => /^estimated selling cost$/i.test(txt(e)));
    let caja = tit; for (let k = 0; k < 6 && caja && caja.parentElement && caja.querySelectorAll("input").length < 4; k++) caja = caja.parentElement;
    const zona = [...document.querySelectorAll("*")].filter(visible).find((e) => /^create cma report$/i.test(txt(e)));
    let raiz = zona; for (let k = 0; k < 6 && raiz && raiz.parentElement && raiz.querySelectorAll("button, [class*=btn]").length < 2; k++) raiz = raiz.parentElement;
    const bots = [...(raiz || document).querySelectorAll("button, [role=button], [class*=btn]")].filter(visible).filter((e) => txt(e) && txt(e).length < 30 && !/nav-section-title|banner-cta|ask-lofty/.test(clase(e)));
    return { url: location.href.slice(0, 160), esEstimate: !!tit, titulos: [...document.querySelectorAll("h1, h2, h3, [class*=title]")].filter(visible).map(txt).filter((t) => t && t.length < 50 && !/^(copilots|crm|sales|content studio|marketing|automation|website|reporting|jump to)$/i.test(t)).slice(0, 12),
      campos: [...(caja || document).querySelectorAll("input, textarea")].filter(visible).slice(0, 30).map((e) => { let c = e.parentElement, et = ""; for (let k = 0; k < 5 && c && !et; k++, c = c.parentElement) { const l = [...c.querySelectorAll("label, [class*=label], [class*=title]")].map(txt).find((t) => t && t.length < 40); et = l || ""; } return `${et || "?"} = "${String(e.value).slice(0, 40)}"${e.placeholder ? ` [${e.placeholder}]` : ""} <${e.tagName.toLowerCase()} class="${clase(e)}">`; }),
      netSheets: [...document.querySelectorAll("*")].filter(visible).filter((e) => /^estimated seller cost\b/i.test(txt(e)) && txt(e).length < 60).map(txt).slice(0, 2),
      botones: [...new Set(bots.map((e) => `<${e.tagName.toLowerCase()} class="${clase(e)}"${e.disabled ? " APAGADO" : ""}> ${txt(e)}`))].slice(0, 20),
      costosHtml: caja ? limpio(caja, 7000) : "", pieHtml: bots.length ? limpio(bots[bots.length - 1].parentElement, 900) : "" };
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
    ver(`Prueba con ${lead.firstName || ""} ${lead.lastName || ""}: Properties → ⋯ → Send CMA → asistente. No mando nada (tarda cerca de 1 minuto)…`);
    const t = await abrirPestana(`https://crm.lofty.com/admin/home/detail?leadId=${lead.leadId}&type=all`, "nuevos");
    await chrome.tabs.update(t.id, { active: true }).catch(() => {});
    const antes = new Set((await chrome.tabs.query({})).map((x) => x.id));
    await chrome.scripting.executeScript({ target: { tabId: t.id }, world: "MAIN", func: vigilaAbrir }).catch(() => {});
    const [r1] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: sondaFicha, args: [rev.domicilio.calle] });
    const ficha = (r1 && r1.result) || { nota: "la ficha no contestó" };
    const diag = { version: chrome.runtime.getManifest().version, lead: String(lead.leadId), domicilio: rev.domicilio, bloqueo: ficha.bloqueo, ficha, asistente: [] };
    if (!ficha.bloqueo && !ficha.nota) {
      // El asistente puede abrir en OTRA pestaña. Se espera hasta 20 s; si el navegador bloqueó la ventana (el clic lo dio un robot),
      // se abre aquí mismo la dirección que Lofty pidió.
      let nueva = null;
      for (let k = 0; k < 20 && !nueva; k++) { await sleep(1000); nueva = (await chrome.tabs.query({})).find((x) => !antes.has(x.id)); }
      let pedidas = []; try { pedidas = JSON.parse((ficha.despues || {}).abre || "[]"); } catch (e) {}
      const bloqueada = pedidas.find((x) => x.bloqueada && x.url);
      diag.pestanas = { nueva: nueva ? (nueva.url || nueva.pendingUrl || "(sin dirección todavía)").slice(0, 160) : "", pedidasPorLofty: pedidas };
      if (!nueva && bloqueada) { nueva = await chrome.tabs.create({ url: new URL(bloqueada.url, "https://crm.lofty.com/").href, windowId: t.windowId, active: true }); diag.pestanas.abiertaPorCemi = true; }
      const tid = nueva ? nueva.id : t.id; diag.asistenteEnPestanaNueva = !!nueva;
      for (let k = 0; k < 12; k++) { // el vigía de palomitas entra lo antes posible (se reintenta mientras la página arranca)
        try { await chrome.scripting.executeScript({ target: { tabId: tid }, func: vigilaBuild, injectImmediately: true }); break; } catch (e) { await sleep(400); }
      }
      if (nueva) await chrome.tabs.update(tid, { active: true }).catch(() => {});
      for (let v = 0; v < 4; v++) { // si la página se recarga entre pasos, se vuelve a mirar desde donde quedó
        try { const [r2] = await chrome.scripting.executeScript({ target: { tabId: tid }, func: sondaAsistente }); if (r2 && r2.result) { diag.asistente.push(...r2.result.pantallas); break; } }
        catch (e) { diag.asistente.push({ recarga: e.message }); await sleep(5000); }
      }
      // Paso Estimate (costos en 0): se entra por dirección. Se prueba step3 y, si no es, step4 y step2.
      const cmaUrl = (await chrome.tabs.get(tid).catch(() => ({}))).url || "", m = cmaUrl.match(/^(.*\/cma\/guide\/)step\d+(\?id=[^&#]+)/);
      diag.estimate = [];
      const sinPalomitas = false;
      if (m && !sinPalomitas) for (const n of [3, 4, 2]) {
        await chrome.tabs.update(tid, { url: `${m[1]}step${n}${m[2]}` }); await sleep(4000);
        try { const [r3] = await chrome.scripting.executeScript({ target: { tabId: tid }, func: sondaEstimate }); const e = (r3 && r3.result) || {}; diag.estimate.push({ paso: n, ...e }); if (e.esEstimate) break; }
        catch (e) { diag.estimate.push({ paso: n, error: e.message }); }
      }
    }
    $("diag").textContent = JSON.stringify(diag, null, 2); $("diagCaja").hidden = false;
    await chrome.storage.local.set({ cmDiag: { t: Date.now(), ...diag } });
    decir(diag.bloqueo ? `Cemi (prueba): ${diag.bloqueo}. Abre Lofty en Brave con la cuenta correcta y vuelve a probar.` : `Cemi (prueba): listo, no mandé nada${ficha.nota ? ` (${ficha.nota})` : ""}. Copia lo que vi (botón “Copiar”) y pásaselo a Claude. Dejé la pestaña abierta: ciérrala sin mandar.`, diag.bloqueo ? "error" : undefined);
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
