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
// CANDADO: "Empezar" y "Mandar solo a 1 lead" quedan apagados hasta que un ENSAYO (todo el recorrido, cancelando al
// final) salga completo en este Lofty. Si algún paso no se ve exactamente como se espera, el lead se omite: no se improvisa.
// =====================================================================
const K = window.CEMI_CORE;
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ver = (t) => { $("status").textContent = t; };
const decir = (t, nivel) => { ver(t); window.svLog && svLog(t, nivel); };
const fecha = (ms) => (ms ? new Date(ms).toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "2-digit" }) : "nunca");
const NOMBRE = "Cemi";
let cfg = { etapa: "Warm", tipo: "", cuenta: "txKey", dias: 30, auto: false, calibrado: false, ritmo: "normal" };
// Pausa entre un lead y el siguiente, además del tiempo en la pantalla de Lofty (~35–45 s por lead)
const CALIBRADO = 2; // sube cuando cambia la forma de recorrer Lofty: obliga a repetir el ensayo
const RITMOS = { calmado: { nombre: "calmado", min: 45, max: 90 }, normal: { nombre: "normal", min: 20, max: 40 }, rapido: { nombre: "rápido", min: 8, max: 18 } };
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
  cfg = { ...cfg, ...(st.cmConfig || {}) };
  if (cfg.calibrado && cfg.calibrado !== CALIBRADO) cfg.calibrado = false; // v1.105: Cemi ahora espera "lo justo" en cada pantalla → pide un ensayo nuevo cola = st.cmCola || cola; registro = st.cmRegistro || {};
  $("etapa").value = cfg.etapa; $("tipo").value = cfg.tipo || ""; $("cuenta").value = cfg.cuenta; $("dias").value = cfg.dias; $("auto").checked = !!cfg.auto; $("ritmo").value = RITMOS[cfg.ritmo] ? cfg.ritmo : "normal";
  $("smsTxt").textContent = `${K.TEXTO}\n[enlace al CMA de su casa, lo pone Lofty]\n\n(Cabe en 1 SMS. El texto que propone Lofty es más largo y ocupa 2; Cemi lo cambia por este.)`;
  $("cuentaTxt").textContent = st[cfg.cuenta] ? "Cuenta conectada. Ojo: Brave debe tener abierta la sesión de Lofty de ESTA misma cuenta." : "Falta la API key de esa cuenta (ponla en la pestaña de Texi o de Texi 2).";
  pintar();
}
function guardarCfg() {
  cfg = { ...cfg, etapa: $("etapa").value.trim() || "Warm", tipo: $("tipo").value, cuenta: $("cuenta").value, dias: Math.min(120, Math.max(7, parseInt($("dias").value, 10) || 30)), auto: $("auto").checked, ritmo: RITMOS[$("ritmo").value] ? $("ritmo").value : "normal" };
  return chrome.storage.local.set({ cmConfig: cfg });
}
["etapa", "tipo", "cuenta", "dias", "auto", "ritmo"].forEach((id) => ($(id).onchange = async () => { await guardarCfg(); cargar(); }));
const guardarRegistro = () => chrome.storage.local.set({ cmRegistro: registro });
async function anotar(id, estado, motivo = "", extra = {}) {
  registro[String(id)] = { t: Date.now(), estado, motivo, ...extra };
  const n = K.resumen(registro, cola.ids, { dias: cfg.dias });
  await chrome.storage.local.set({ cmRegistro: registro, cmRes: { t: Date.now(), ...n, corriendo } });
}

function pintar() {
  const n = K.resumen(registro, cola.ids, { dias: cfg.dias });
  $("nFaltan").textContent = n.faltan; $("nEnv").textContent = n.enviados; $("nOmi").textContent = n.omitidos + n.errores; $("nInc").textContent = n.inciertos;
  $("candado").hidden = !!cfg.calibrado; $("run").disabled = $("uno").disabled = corriendo || !cfg.calibrado || !cola.ids.length;
  document.querySelectorAll(".vistas button").forEach((b) => b.classList.toggle("on", b.dataset.v === vista));
  const ahora = Date.now(), fresco = (r) => r && ahora - r.t < cfg.dias * K.DIA;
  const de = (id) => { const r = registro[id]; return !fresco(r) ? "faltan" : r.estado === "enviado" ? "enviado" : r.estado === "incierto" || r.estado === "enviando" ? "incierto" : "omitido"; };
  const ids = cola.ids.filter((id) => de(id) === vista);
  $("lista").innerHTML = ids.length ? ids.slice(0, 200).map((id) => { const l = cola.leads[id] || {}, r = registro[id];
    return `<li><div class="addr"><b>${esc(l.nombre || id)}</b> <small>${esc(l.calle || "sin domicilio")} · Last Touch: ${fecha(l.toque)}</small>${fresco(r) && r.motivo ? `<small>${esc(r.motivo)}</small>` : ""}
      <a class="hint" target="_blank" rel="noopener" href="https://crm.lofty.com/admin/home/detail?leadId=${encodeURIComponent(id)}">Abrir en Lofty</a></div></li>`; }).join("") + (ids.length > 200 ? `<li class="empty">…y ${ids.length - 200} más.</li>` : "")
    : `<li class="empty">${cola.ids.length ? "Nadie en este grupo." : "Dale “Armar la lista” para ver a quién le toca."}</li>`;
  $("avance").textContent = cola.t ? `Lista armada el ${new Date(cola.t).toLocaleString("es-MX")} · ${cola.ids.length} lead(s)${cola.tipo ? " " + K.TIPOS[cola.tipo] : ""} en “${cola.etapa || cfg.etapa}”.` : "";
  // si cambió la etapa o el tipo después de armar la lista, hay que armarla otra vez
  const vieja = cola.t && ((cola.tipo || "") !== (cfg.tipo || "") || String(cola.etapa || "").toLowerCase() !== String(cfg.etapa || "").toLowerCase());
  if (vieja) { $("avance").textContent += " ⚠ Cambiaste la etapa o el tipo: dale “Armar la lista” otra vez."; $("run").disabled = $("uno").disabled = true; }
}
document.querySelectorAll(".vistas button").forEach((b) => (b.onclick = () => { vista = b.dataset.v; pintar(); }));

// ---------- 1) Armar la lista (todos los de la etapa, del Last Touch más antiguo al más reciente) ----------
async function buscar() {
  if (corriendo) return false;
  await guardarCfg(); $("buscar").disabled = true;
  window.robot && robot.set("trabajando", "Armando la lista…");
  try {
    const todos = []; let otroTipo = 0;
    const quienes = cfg.tipo ? ` ${K.TIPOS[cfg.tipo]}` : "";
    for (let offset = 0; offset < 50000; ) {
      ver(`Leyendo “${cfg.etapa}” en Lofty… ${todos.length} lead(s)`);
      const d = await api(`/leads?limit=100&offset=${offset}&stage=${encodeURIComponent(cfg.etapa)}`), leads = d.leads || d.data || [];
      if (!leads.length) break;
      const deEtapa = leads.filter((l) => String(l.stage || "").trim().toLowerCase() === cfg.etapa.toLowerCase());
      otroTipo += deEtapa.filter((l) => !K.esDelTipo(l, cfg.tipo)).length;
      todos.push(...deEtapa.filter((l) => K.esDelTipo(l, cfg.tipo))); // solo Seller / solo Buyer si así se escogió
      offset += leads.length; if (leads.length < 100) break;
      await sleep(250);
    }
    const ord = K.ordenar(todos);
    cola = { t: Date.now(), etapa: cfg.etapa, tipo: cfg.tipo, ids: ord.map((l) => String(l.leadId)), leads: Object.fromEntries(ord.map((l) => { const d = K.domicilio(l);
      return [String(l.leadId), { nombre: `${l.firstName || ""} ${l.lastName || ""}`.trim(), toque: K.ultimoToque(l), calle: d.ok ? `${d.calle}${d.ciudad ? ", " + d.ciudad : ""}` : "" }]; })) };
    await chrome.storage.local.set({ cmCola: cola });
    const n = K.resumen(registro, cola.ids, { dias: cfg.dias });
    decir(`Cemi: ${cola.ids.length} lead(s)${quienes} en “${cfg.etapa}”${otroTipo ? ` (dejé fuera ${otroTipo} que no son${quienes})` : ""}, ordenados del Last Touch más antiguo al más reciente. Les toca CMA a ${n.faltan}; ${n.enviados} ya lo recibieron en los últimos ${cfg.dias} días.`);
    window.robot && robot.set("feliz", `${n.faltan} por mandar`);
    return true;
  } catch (e) { decir(`Cemi: no pude armar la lista: ${e.message}`, "error"); window.robot && robot.set("error", "No pude leer Lofty"); return false; }
  finally { $("buscar").disabled = false; pintar(); }
}

// ---------- El recorrido en la pantalla de Lofty (visto y medido en el Lofty real, 29-nov-2026) ----------
// 1) FICHA: Properties → ⋯ (More Action) de la casa → Send CMA → opción "Send CMA" → letrero con 3 palomitas
//    (ul.quick-cma-steps: Retrieving Property Information · Finding Nearby Comps · Generating Reports). Al terminar,
//    Lofty pide abrir /admin/home/cma/guide/step5?id=… en otra pestaña; Brave la bloquea y Cemi usa esa dirección.
// 2) ESTIMATE (…/step3?id=…): todos los costos en 0 y "Estimated Seller Cost $0" → Continue.
// 3) PRESENTATION (…/step4): botón principal para publicar.
// 4) PUBLICADO (…/step5): globito de texto → ventana "Comparative Market Analysis" → se cambia el texto → Send.
// Cada paso corre DENTRO de la página y devuelve lo que vio; si algo no es exactamente lo esperado, el lead se omite.
function pasoFicha(calle) {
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
      const est = lis.map((li) => { const r = li.querySelector(".right"), gira = !!r.querySelector("svg.pending"); return { paso: txt(li.querySelector(".center")), hecho: !!r.querySelector("[class*=icon-success]"), gira,
        fallo: /\bfail/i.test(txt(r)) || !!r.querySelector("[class*=fail], [class*=error], [class*=icon-close], [class*=icon-cancel]") }; }); // "Fail ⊗" en rojo: Lofty no pudo crear el CMA
      const roto = est.find((x) => x.fallo); if (roto && !build.fallo) build.fallo = roto.paso || "un paso";
      const hechos = est.filter((x) => x.hecho).length;
      build.pasos = Math.max(build.pasos, lis.length); build.hechos = Math.max(build.hechos, hechos);
      if (lis.length >= 3 && hechos === lis.length) build.completo = true;
      const foto = JSON.stringify(est);
      if (foto !== build.ult && build.vistas.length < 12) { build.ult = foto; build.vistas.push({ ms: Date.now() - build.t0, pasos: est, html: build.vistas.length < 6 ? (lis[0].parentElement || lis[0]).outerHTML.replace(/\s+/g, " ").replace(/ data-v-[a-z0-9]+(="")?/g, "").replace(/ style="[^"]*"/g, "").slice(0, 1600) : undefined }); }
    };
    const esperarBuild = async () => { // hasta 2 minutos: 3 palomitas vistas, o Lofty ya pidió abrir el CMA y el letrero se fue
      for (let k = 0; k < 800; k++) {
        const abierto = !!document.documentElement.dataset.cemiAbre, letrero = [...document.querySelectorAll("li.step")].some(visible);
        if (build.fallo) break; // Lofty marcó "Fail": no hay CMA que mandar
        if (build.completo && (abierto || k > 40)) break;
        if (abierto && !letrero && k > 10) break;
        await espera(150);
      }
      await espera(600);
    };
    const hasta = async (fn, ms, paso = 150) => { for (let t = 0; t < ms && !fn(); t += paso) await espera(paso); return fn(); }; // espera lo justo, no un tiempo fijo
    const out = { fase: "ficha", url: location.href.slice(0, 140), pasos: [] };
    for (let i = 0; i < 60 && txt(document.body).length < 200; i++) await espera(500);
    await hasta(() => hojas(/^properties(\s*\d+)?$/i).length, 6000); await espera(300);
    if (/login|signin/i.test(location.href) || document.querySelector("input[type=password]")) return { ...out, bloqueo: "la sesión de Lofty está cerrada" };
    const tab = hojas(/^properties(\s*\d+)?$/i)[0];
    if (!tab) return { ...out, nota: "no encontré la pestaña Properties", pestanas: hojas(/^(overview|searches|transactions|documents|automations)(\s*\d+)?$/i).map(pinta) };
    clic(tab); await espera(500); out.pasos.push("clic en la pestaña Properties");
    const palabras = String(calle || "").split(/\s+/).slice(0, 2).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
    // la casa se busca DENTRO de las tarjetas de Owned Properties (el domicilio también sale en otros lados de la ficha)
    await hasta(() => [...document.querySelectorAll(".lead-properties-card")].some(visible) || hojas(/^no properties\.?$/i).length, 12000, 250); await espera(300); // la lista de casas puede tardar en pintar
    const tarjetas = [...document.querySelectorAll(".lead-properties-card")].filter(visible);
    const laTarjeta = palabras ? tarjetas.find((c) => new RegExp(palabras, "i").test(txt(c.querySelector(".full-address") || c))) : null;
    const dir = laTarjeta ? laTarjeta.querySelector(".full-address") || laTarjeta : null;
    out.propiedades = hojas(/\b[A-Z]{2}\s+\d{5}\b/).slice(0, 6).map((e) => txt(e).slice(0, 90));
    if (!tarjetas.length && hojas(/^no properties\.?$/i).length) return { ...out, nota: "este lead no tiene ninguna casa en Owned Properties (Lofty dice “No Properties”)" };
    if (!dir) return { ...out, nota: `no encontré la casa del lead en Owned Properties (hay ${tarjetas.length} tarjeta(s): ${tarjetas.map((c) => txt(c.querySelector(".full-address") || c).slice(0, 50)).join(" | ") || "ninguna"})`,
      loQueHay: tarjetas.length ? undefined : { titulos: hojas(/^(owned properties|properties|inquir\w*|saved\w*|favorit\w*|no (data|propert\w*).*)$/i).map(pinta).slice(0, 8), texto: txt(document.querySelector(".data-container") || document.body).slice(0, 300) } };
    let tarjeta = dir; for (let k = 0; k < 6 && tarjeta.parentElement && txt(tarjeta.parentElement).length < 400; k++) tarjeta = tarjeta.parentElement;
    out.tarjeta = { texto: txt(tarjeta).slice(0, 300), html: tarjeta.outerHTML.replace(/\s+/g, " ").replace(/ data-v-[a-z0-9]+(="")?/g, "").slice(0, 1800) };
    // Selectores vistos en el Lofty real (29-nov-2026): la tarjeta es .lead-properties-card; el "⋯" es
    // .property-action .more-action-icon; adentro, "Send CMA" es un selector .cma-select-wrapper con sus opciones.
    const card = dir.closest(".lead-properties-card, .property-item") || tarjeta;
    const puntos = card.querySelector(".property-action .more-action-icon") || card.querySelector(".more-action-icon, .icon-more_01");
    if (!puntos) return { ...out, nota: "no encontré el botón ⋯ (More Action) de la casa" };
    const limpio = (e) => e.outerHTML.replace(/\s+/g, " ").replace(/ data-v-[a-z0-9]+(="")?/g, "").replace(/ data-(dark-mod|placement|max-width|max-height|font-size|offset|show-tip|delay|is-show|manual|extra-class|wrapper-max-width)="[^"]*"/g, "");
    const menuAbierto = () => [...document.querySelectorAll(".lead-property-action-dropdown-box")].some(visible);
    clic(puntos); await hasta(menuAbierto, 3000); await espera(200); out.pasos.push("clic en ⋯ (More Action)");
    const caja = card.querySelector(".lead-property-action-dropdown-box") || document.querySelector(".lead-property-action-dropdown-box");
    if (!caja || !visible(caja)) { const ic = card.querySelector(".property-action .com-dropdown-body"); if (ic) { clic(ic); await hasta(menuAbierto, 3000); out.pasos.push("segundo intento sobre el contenedor del ⋯"); } }
    const menu = [...document.querySelectorAll(".lead-property-action-dropdown-box")].find(visible);
    if (!menu) return { ...out, nota: "di clic en ⋯ pero el menú no se abrió", menuHtml: caja ? limpio(caja).slice(0, 3500) : "" };
    out.menu = [...menu.querySelectorAll("[data-tip], li, .com-dropdown-label, [class*=item]")].filter(visible).map(pinta).slice(0, 12);
    const etiqueta = menu.querySelector(".cma-select-wrapper .com-dropdown-label") || hojas(/^send cma$/i)[0];
    if (!etiqueta) return { ...out, nota: "se abrió el ⋯ pero no vi “Send CMA”", menuHtml: limpio(menu).slice(0, 3500) };
    const sel = etiqueta.closest(".cma-select-wrapper") || etiqueta.parentElement;
    for (const t of ["mouseenter", "mouseover", "mousemove"]) { sel.dispatchEvent(new MouseEvent(t, { bubbles: true })); etiqueta.dispatchEvent(new MouseEvent(t, { bubbles: true })); }
    await espera(500);
    // las opciones viven en el .com-dropdown que es HIJO directo del selector (no confundir con el menú de afuera)
    const lista = () => [...sel.children].find((c) => c.classList.contains("com-dropdown")) || [...document.querySelectorAll(".com-dropdown")].filter(visible).find((d) => !d.contains(sel) && !sel.contains(d) && /cma/i.test(txt(d)));
    const opciones = () => { const d = lista(); return d && visible(d) ? [...d.querySelectorAll("li, [class*=option], [class*=item], [data-tip], span, div")].filter(visible).filter((e) => txt(e) && txt(e).length < 40 && e !== etiqueta && ![...e.children].some((c) => txt(c) === txt(e))) : []; };
    if (!opciones().length) { clic(etiqueta); await hasta(() => opciones().length, 3000); out.pasos.push("clic en Send CMA para abrir sus opciones"); }
    // el submenú entra con animación y las opciones aparecen de una en una: se espera a que estén "Send CMA" o a que la
    // lista deje de cambiar (misma cantidad durante 600 ms), hasta 3 s
    { let antes = -1, quieto = 0; for (let t = 0; t < 3000; t += 150) { const o = opciones(); if (o.some((e) => /^send cma$/i.test(txt(e)))) break;
        quieto = o.length && o.length === antes ? quieto + 150 : 0; antes = o.length; if (quieto >= 600) break; await espera(150); } }
    await espera(200);
    const ops = opciones();
    out.submenu = ops.map(pinta); out.selectorHtml = limpio(sel).slice(0, 3000);
    if (!ops.length) return { ...out, nota: "abrí Send CMA pero no vi sus opciones: no di clic en nada más" };
    // Opciones reales (29-nov-2026): "Send CMA", "Send Listing Presentation" y "Cloud CMA" (.com-select-item-text).
    // Solo vale la que dice exactamente "Send CMA". Si no está (o solo hay Cloud CMA), ese lead se omite.
    const buena = ops.filter((e) => /^send cma$/i.test(txt(e)));
    if (buena.length !== 1) return { ...out, nota: ops.some((e) => /cloud/i.test(txt(e))) ? "en el menú no está “Send CMA” (solo Cloud CMA u otras): no di clic" : "no encontré la opción “Send CMA”: no di clic" };
    build.t0 = Date.now(); const reloj = setInterval(mirarBuild, 60); // empieza a vigilar ANTES del clic
    const ojo = new MutationObserver(mirarBuild); ojo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] }); // y en cada cambio de la pantalla
    clic(buena[0].closest("li, [class*=select-item]") || buena[0]); out.pasos.push("clic en la opción “Send CMA”");
    await esperarBuild(); clearInterval(reloj); ojo.disconnect(); delete build.ult;
    out.buildCma = { ...build, segundos: Math.round((Date.now() - build.t0) / 100) / 10,
      resumen: build.fallo ? `Lofty marcó “Fail” en “${build.fallo}”` : build.completo ? `vi las ${build.pasos} palomitas` : build.aparecio ? `el letrero salió pero solo alcancé a ver ${build.hechos} de ${build.pasos} palomita(s) antes de que Lofty abriera el CMA` : "no vi el letrero de Build CMA" };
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
// 2) Estimate: costos en 0 y Continue.
function pasoCostos() {
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const txt = (e) => (e.innerText || e.textContent || "").replace(/\s+/g, " ").trim();
  const num = (v) => Number(String(v == null ? "" : v).replace(/[^0-9.]/g, "")) || 0;
  return (async () => {
    let caja = null;
    for (let i = 0; i < 60 && !(caja = document.querySelector(".step3-commission-left")); i++) await espera(500);
    if (!caja) return { ok: false, motivo: "no llegué al paso Estimate del CMA", url: location.href.slice(0, 140) };
    const totalYa = () => [...document.querySelectorAll("*")].some((e) => visible(e) && /^estimated seller cost\s*-?\$[\d,.]+$/i.test(txt(e)));
    for (let t = 0; t < 8000 && !(totalYa() && caja.querySelector("input.net-list-item-ipt")); t += 200) await espera(200); // a que Lofty termine de calcular
    await espera(600);
    const mas = caja.querySelector(".step3-commission-showmore"); if (mas && /show more/i.test(txt(mas))) { mas.click(); await espera(500); }
    const campos = () => [...caja.querySelectorAll("input.commission-rate-num-ipt, input.net-list-item-ipt")];
    const nombre = (e) => txt((e.closest("li") || e.parentElement).querySelector(".step3-netsheet-title") || e).slice(0, 30);
    const total = () => [...document.querySelectorAll("*")].filter(visible).map(txt).filter((t) => /^estimated seller cost\s*-?\$[\d,.]+$/i.test(t)).sort((a, b) => a.length - b.length)[0] || "";
    const antes = campos().map((e) => `${nombre(e)}=${e.value}`), totalAntes = total();
    const poner = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    for (const e of campos()) {
      if (num(e.value) === 0) continue;
      e.scrollIntoView({ block: "center" }); e.focus(); e.select && e.select();
      poner.call(e, "0"); e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "0" })); e.dispatchEvent(new Event("change", { bubbles: true }));
      e.blur(); e.dispatchEvent(new Event("blur", { bubbles: true })); await espera(350);
    }
    for (let t = 0; t < 4000 && !/\$\s*0(\.0+)?$/.test(total()); t += 200) await espera(200); // a que el total baje a $0
    await espera(300);
    const despues = campos().map((e) => `${nombre(e)}=${e.value}`), totalDespues = total();
    const comision = [...caja.querySelectorAll(".commission-num")].map(txt);
    const enCero = campos().every((e) => num(e.value) === 0) && comision.every((c) => num(c) === 0) && /\$\s*0(\.0+)?$/.test(totalDespues);
    const info = { antes, totalAntes, despues, totalDespues, comision };
    if (!enCero) return { ok: false, motivo: `no pude dejar los costos en 0 (${totalDespues || "no pude leer Estimated Seller Cost"})`, ...info };
    const cont = [...document.querySelectorAll(".step-control button.chime-btn.primary")].filter(visible).find((b) => /^continue$/i.test(txt(b)));
    if (!cont || cont.disabled) return { ok: false, motivo: "no encontré el botón Continue del paso Estimate", ...info };
    cont.click();
    return { ok: true, ...info };
  })();
}
// 3) Presentation: un solo clic en el botón principal, y solo si se llama como se espera.
function pasoPresentacion() {
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const txt = (e) => (e.innerText || e.textContent || "").replace(/\s+/g, " ").trim();
  return (async () => {
    for (let i = 0; i < 40 && !document.querySelector(".step-control"); i++) await espera(500);
    for (let t = 0; t < 6000 && !/has been published/i.test(txt(document.body)) && ![...document.querySelectorAll(".step-control button.chime-btn.primary")].some(visible); t += 200) await espera(200);
    await espera(700);
    if (/has been published/i.test(txt(document.body))) return { ok: true, yaPublicado: true };
    const bots = [...document.querySelectorAll(".step-control button")].filter(visible), nombres = bots.map(txt);
    const b = bots.find((x) => /chime-btn/.test(x.className) && /primary/.test(x.className) && /^(continue|publish|publish report|publish cma|next|finish|generate|generate report|save (&|and) publish)$/i.test(txt(x)));
    if (!b || b.disabled) return { ok: false, motivo: `en Presentation no reconocí el botón para publicar (vi: ${nombres.join(" | ") || "ninguno"})`, botones: nombres };
    b.click();
    return { ok: true, clic: txt(b), botones: nombres };
  })();
}
// 4a) Publicado: abre la ventana del SMS y dice qué trae. No escribe ni manda.
function pasoSmsAbrir() {
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const txt = (e) => (e ? e.innerText || e.textContent || "" : "").replace(/\s+/g, " ").trim();
  const ventana = () => [...document.querySelectorAll(".pop-container")].filter(visible).find((p) => /^comparative market analysis$/i.test(txt(p.querySelector(".pop-title .title"))));
  return (async () => {
    for (let i = 0; i < 60 && !/has been published/i.test(txt(document.body)); i++) await espera(500);
    if (!/has been published/i.test(txt(document.body))) return { ok: false, motivo: "el CMA no llegó a “has been published”", url: location.href.slice(0, 140) };
    for (let t = 0; t < 5000 && !(document.querySelector(".opt .icon-chat_01") && visible(document.querySelector(".opt .icon-chat_01"))); t += 200) await espera(200);
    await espera(400);
    const globo = document.querySelector(".opt .icon-chat_01");
    if (!globo || !visible(globo)) return { ok: false, motivo: "no encontré el globito de texto en la pantalla del CMA publicado" };
    for (const b of [globo, globo.parentElement]) { if (ventana()) break; b.scrollIntoView({ block: "center" }); b.click(); for (let k = 0; k < 16 && !ventana(); k++) await espera(500); }
    const v = ventana();
    if (!v) return { ok: false, motivo: "di clic en el globito pero no se abrió la ventana del SMS" };
    const listoMsj = () => { const c = v.querySelector(".chime-input.textarea textarea, textarea") || v.querySelector("[contenteditable=true], [contenteditable='']"); return c && /lofty\.com\/api\/cma\/report\//i.test(c.value !== undefined ? c.value : c.innerText); };
    for (let t = 0; t < 5000 && !listoMsj(); t += 200) await espera(200); // a que Lofty ponga el texto con el enlace
    await espera(300);
    const campo = v.querySelector(".chime-input.textarea textarea, textarea") || v.querySelector("[contenteditable=true], [contenteditable='']");
    return { ok: true, de: txt(v.querySelector(".call-id-number .number")), para: txt(v.querySelector(".send-to .crm-com-select-phone-text")), aviso: [...v.querySelectorAll(".state-tip")].filter(visible).map(txt).join(" "),
      mensaje: campo ? (campo.value !== undefined ? campo.value : campo.innerText) : "", campo: campo ? (campo.tagName === "TEXTAREA" ? "textarea" : "editable") : "" };
  })();
}
// 4b) Escribe el texto corto y, solo si mandar === true, da clic en Send. Si no, cierra con Cancel.
function pasoSmsEscribir(sms, mandar) {
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const txt = (e) => (e ? e.innerText || e.textContent || "" : "").replace(/\s+/g, " ").trim();
  const ventana = () => [...document.querySelectorAll(".pop-container")].filter(visible).find((p) => /^comparative market analysis$/i.test(txt(p.querySelector(".pop-title .title"))));
  const plano = (t) => String(t || "").replace(/\s+/g, " ").trim();
  return (async () => {
    const v = ventana(); if (!v) return { ok: false, motivo: "la ventana del SMS ya no estaba abierta" };
    const campo = v.querySelector(".chime-input.textarea textarea, textarea") || v.querySelector("[contenteditable=true], [contenteditable='']");
    if (!campo) return { ok: false, motivo: "no encontré el cuadro del mensaje" };
    const leer = () => (campo.value !== undefined ? campo.value : campo.innerText);
    campo.focus();
    if (campo.tagName === "TEXTAREA") { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(campo, sms); campo.dispatchEvent(new Event("input", { bubbles: true })); campo.dispatchEvent(new Event("change", { bubbles: true })); }
    else { const sel = getSelection(), r = document.createRange(); r.selectNodeContents(campo); sel.removeAllRanges(); sel.addRange(r); document.execCommand("insertText", false, sms); campo.dispatchEvent(new Event("input", { bubbles: true })); }
    await espera(500);
    const quedo = leer(), cuenta = (txt(v).match(/(\d+)\s*\/\s*160/) || [])[1] || "";
    const cerrar = () => { const c = [...v.querySelectorAll("button.chime-btn")].filter(visible).find((b) => /^cancel$/i.test(txt(b))); if (c) c.click(); return !!c; };
    if (plano(quedo) !== plano(sms)) { cerrar(); return { ok: false, motivo: "Lofty no aceptó el texto corto en el cuadro del mensaje; cerré sin mandar", quedo: quedo.slice(0, 200) }; }
    if ([...v.querySelectorAll(".state-tip")].filter(visible).length) { const a = [...v.querySelectorAll(".state-tip")].map(txt).join(" "); cerrar(); return { ok: false, motivo: `Lofty avisa: ${a}`, quedo }; }
    if (mandar !== true) { const c = cerrar(); await espera(800); return { ok: true, ensayo: true, quedo, cuenta, cerrada: c }; }
    const send = [...v.querySelectorAll("button.chime-btn.primary")].filter(visible).find((b) => /^send$/i.test(txt(b)));
    if (!send || send.disabled) { cerrar(); return { ok: false, motivo: "el botón Send no estaba disponible; cerré sin mandar", quedo }; }
    send.click();
    for (let k = 0; k < 40 && ventana(); k++) await espera(500);
    const avisos = [...document.querySelectorAll("[class*=toast], [class*=message-box], [class*=notify], .el-message")].filter(visible).map(txt).filter(Boolean).slice(0, 3);
    return { ok: true, clicEnSend: true, cerro: !ventana(), quedo, cuenta, avisos };
  })();
}

// Orquesta el recorrido. Devuelve { estado: "enviado" | "omitido" | "incierto" | "bloqueo" | "ensayo", motivo, traza }.
// ensayo:true hace TODO (crea el CMA, pone costos en 0, publica, escribe el texto) pero cierra con Cancel: no manda.
async function enviarEnLofty(lead, dom, { ensayo = false } = {}) {
  const traza = { lead: String(lead.leadId), domicilio: dom.calle, pasos: [] };
  const sale = (estado, motivo) => ({ estado, motivo, traza });
  const enPagina = async (tabId, func, args = []) => { const [r] = await chrome.scripting.executeScript({ target: { tabId }, func, args }); return (r && r.result) || {}; };
  const esperarUrl = async (tabId, re, seg) => { for (let k = 0; k < seg * 2; k++) { const x = await chrome.tabs.get(tabId).catch(() => null); if (!x) return ""; if (re.test(x.url || "")) return x.url; await sleep(500); } return ""; };
  let t = null, toco = false;
  try {
    t = await abrirPestana(`https://crm.lofty.com/admin/home/detail?leadId=${lead.leadId}&type=all`, "nuevos");
    const antes = new Set((await chrome.tabs.query({})).map((x) => x.id));
    await chrome.scripting.executeScript({ target: { tabId: t.id }, world: "MAIN", func: vigilaAbrir }).catch(() => {});
    // 1) ficha → Send CMA → 3 palomitas. Antes: que la pestaña termine de cargar y no cambie de dirección (Lofty a veces
    //    redirige o recarga la ficha al abrir; si eso pasa a media lectura, Chrome dice "Frame with ID 0 was removed").
    const quieta = async () => { let u = "", igual = 0; for (let k = 0; k < 40 && igual < 3; k++) { const x = await chrome.tabs.get(t.id).catch(() => null); if (!x) return;
      igual = x.status === "complete" && x.url === u ? igual + 1 : 0; u = x.url; await sleep(400); } };
    await quieta();
    let f;
    for (let intento = 1; ; intento++) {
      try { f = await enPagina(t.id, pasoFicha, [dom.calle]); break; }
      catch (e) {
        // solo se reintenta si se cayó ANTES del clic en "Send CMA" (no hay CMA creado); después de eso, no
        const abrio = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: () => !!document.documentElement.dataset.cemiAbre }).then((x) => x[0] && x[0].result).catch(() => false);
        if (intento >= 2 || abrio || !/frame|removed|navigat|context/i.test(e.message)) throw e;
        traza.reintento = `la ficha se recargó mientras la leía (${e.message}); lo intento otra vez`;
        await sleep(1500); await quieta();
        await chrome.scripting.executeScript({ target: { tabId: t.id }, world: "MAIN", func: vigilaAbrir }).catch(() => {});
      }
    }
    traza.ficha = { pasos: f.pasos, nota: f.nota, loQueHay: f.loQueHay, build: f.buildCma && { resumen: f.buildCma.resumen, segundos: f.buildCma.segundos, vistas: (f.buildCma.vistas || []).map((v) => v.pasos.map((p) => (p.hecho ? "✓" : p.gira ? "…" : "·")).join("")) } };
    if (f.bloqueo) return sale("bloqueo", f.bloqueo);
    if (f.nota) return sale("omitido", f.nota);
    let pedidas = []; try { pedidas = JSON.parse((f.despues || {}).abre || "[]"); } catch (e) {}
    const nueva = (await chrome.tabs.query({})).find((x) => !antes.has(x.id)); // por si Brave SÍ dejó abrir la pestaña
    const direccion = (pedidas.find((x) => /\/cma\/guide\/step\d+\?id=/.test(x.url || "")) || {}).url || (nueva && (nueva.url || nueva.pendingUrl)) || "";
    if (nueva) await chrome.tabs.remove(nueva.id).catch(() => {});
    const b = f.buildCma || {};
    if (b.fallo) { // el letrero "Creating CMA…" dijo Fail: se cierra y se pasa al siguiente lead
      await enPagina(t.id, () => { const x = [...document.querySelectorAll(".icon-cancel_bold, .icon-close, [class*=close]")].find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && /creating cma/i.test((e.closest("[class*=dialog], [class*=modal], [class*=pop]") || {}).innerText || ""); }); if (x) x.click(); }).catch(() => {});
      return sale("omitido", `Lofty no pudo crear el CMA (“Fail” en “${b.fallo}”)`);
    }
    // Las 3 palomitas: o se vieron las 3, o se vieron 2 con la tercera girando y Lofty mismo dio por terminado el CMA
    // (pidió abrirlo): Lofty quita el letrero en el mismo instante en que pone la tercera.
    const listo = b.completo || (b.pasos >= 3 && b.hechos >= 2 && /step\d+\?id=/.test(direccion));
    if (!listo) return sale("omitido", `error al crear el CMA: ${b.resumen || "no vi el letrero Build CMA"}`);
    const m = new URL(direccion, "https://crm.lofty.com/").href.match(/^(.*\/cma\/guide\/)step\d+(\?id=[^&#]+)/);
    if (!m) return sale("omitido", "Lofty no dio la dirección del CMA");
    traza.cma = m[2];
    // 2) Estimate: costos en 0
    await chrome.tabs.update(t.id, { url: `${m[1]}step3${m[2]}`, active: true }); await sleep(1200);
    const c = await enPagina(t.id, pasoCostos); traza.costos = c;
    if (!c.ok) return sale("omitido", c.motivo);
    // 3) Presentation → publicar
    if (!(await esperarUrl(t.id, /\/cma\/guide\/step[45]\?/, 40))) return sale("omitido", "después de Continue el CMA no pasó a Presentation");
    await sleep(600);
    const p = await enPagina(t.id, pasoPresentacion); traza.presentacion = p;
    if (!p.ok) return sale("omitido", p.motivo);
    if (!(await esperarUrl(t.id, /\/cma\/guide\/step5\?/, 60))) return sale("omitido", "el CMA no se volvió a publicar después de poner los costos en 0");
    await sleep(600);
    // 4) SMS
    const a = await enPagina(t.id, pasoSmsAbrir); traza.sms = a;
    if (!a.ok) return sale("omitido", a.motivo);
    const cancelar = () => enPagina(t.id, () => { const b = [...document.querySelectorAll(".pop-container button.chime-btn")].find((x) => /^cancel$/i.test((x.innerText || "").trim())); if (b) b.click(); }).catch(() => {});
    if (K.numeroMalo(a.aviso)) { await cancelar(); return sale("omitido", `Lofty dice que el teléfono no sirve (${a.aviso.slice(0, 80)})`); }
    if (a.aviso) { await cancelar(); return sale("omitido", `Lofty avisa en la ventana del SMS: ${a.aviso.slice(0, 100)}`); }
    if (!K.paraOk(a.para, lead.phones || [])) { await cancelar(); return sale("omitido", `el destinatario de la ventana (${a.para || "vacío"}) no es un teléfono de este lead`); }
    if (!SMS.esCA(a.para)) { await cancelar(); return sale("omitido", "el teléfono que escogió Lofty no es de California"); }
    const sms = K.armarSms(a.mensaje);
    if (!sms) { await cancelar(); return sale("omitido", "el mensaje de Lofty no trae (un solo) enlace del CMA"); }
    traza.smsFinal = sms;
    toco = !ensayo; // a partir de aquí un fallo ya no se puede dar por "no mandado"
    const e = await enPagina(t.id, pasoSmsEscribir, [sms, !ensayo]); traza.envio = e;
    if (!e.ok) { toco = false; return sale("omitido", e.motivo); }
    if (e.ensayo) return sale("ensayo", `ensayo completo: costos en $0, CMA publicado y texto listo (${e.cuenta || "?"}/160). Cerré con Cancel: NO se mandó.`);
    return e.cerro ? sale("enviado", "") : sale("incierto", "di clic en Send pero la ventana no se cerró");
  } catch (err) {
    return sale(toco ? "incierto" : "omitido", `${toco ? "error justo al mandar" : "error en la pantalla de Lofty"}: ${err.message}`);
  } finally { if (t && !ensayo) await chrome.tabs.remove(t.id).catch(() => {}); }
}

// ---------- Ensayo con 1 lead (NO manda): hace todo el recorrido y cancela al final ----------
async function probar() {
  if (corriendo) return;
  await guardarCfg(); $("probar").disabled = true;
  try {
    if (!cola.ids.length && !(await buscar())) return;
    const intentos = []; let listo = false, n = 0, creados = 0;
    for (const id of cola.ids) {
      if (creados >= 3 || n >= 8) break; // como mucho 3 CMA creados en Lofty (los leads sin casa o sin "Send CMA" no crean nada)
      const d = await api(`/leads/${encodeURIComponent(id)}`), l = d.lead || d.data || d;
      const rev = K.revisar(l, { etapa: cfg.etapa, tipo: cfg.tipo, dias: cfg.dias, registro, esCA: SMS.esCA });
      if (!rev.ok) { await sleep(300); continue; }
      if (K.cmaReciente(await historial(id), Date.now(), cfg.dias)) { await sleep(300); continue; } // ya le llegó un CMA este mes: no se le crea otro
      n++; ver(`Ensayo (lead ${n}, CMA creados ${creados} de 3) con ${l.firstName || ""} ${l.lastName || ""}: creo el CMA, pongo costos en 0, publico y preparo el SMS. NO mando (tarda 1–2 minutos, no toques esa pestaña)…`);
      const r = await enviarEnLofty(l, rev.domicilio, { ensayo: true });
      intentos.push({ nombre: `${l.firstName || ""} ${l.lastName || ""}`.trim(), estado: r.estado, motivo: r.motivo, ...r.traza });
      if (r.traza && r.traza.cma) creados++;
      if (r.estado === "ensayo") { listo = true; break; }
      if (r.estado === "bloqueo") break;
    }
    const diag = { version: chrome.runtime.getManifest().version, resultado: listo ? "ENSAYO COMPLETO" : "el ensayo no llegó al final", intentos };
    $("diag").textContent = JSON.stringify(diag, null, 2); $("diagCaja").hidden = false;
    await chrome.storage.local.set({ cmDiag: { t: Date.now(), ...diag } });
    if (listo) { cfg.calibrado = CALIBRADO; await chrome.storage.local.set({ cmConfig: cfg }); pintar(); }
    const u = intentos[intentos.length - 1] || {};
    decir(listo ? `Cemi (ensayo): salió completo con ${u.nombre}: costos en $0, CMA publicado y texto corto listo. NO se mandó nada. Ya puedes usar “Mandar solo a 1 lead” para ver el SMS real.`
      : `Cemi (ensayo): no llegó al final (${u.motivo || "sin leads que probar"}). No se mandó nada. Copia lo que vi y pásaselo a Claude.`, listo ? undefined : "error");
  } catch (e) { decir(`Cemi (ensayo): no pude hacerlo: ${e.message}`, "error"); }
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
async function correr({ max = 0 } = {}) {
  if (corriendo) return;
  let intentados = 0;
  await guardarCfg();
  if (!cfg.calibrado) { decir("Cemi: falta la prueba de 1 lead; todavía no puedo mandar."); return; }
  if (!cola.ids.length && !(await buscar())) return;
  corriendo = true; parar = false; pintar();
  let enviados = 0, omitidos = 0, inciertos = 0, seguidas = 0, bloqueado = false, yaTenian = 0;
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
      // omitido por algo de la pantalla de Lofty (Bad Number, sin Send CMA…): no se reintenta en 7 días, para no crear un CMA diario
      if (previo && previo.estado === "omitido" && previo.pantalla && Date.now() - previo.t < 7 * K.DIA) continue;
      if (!(await esperarHorario())) break;
      { const q = await SMS.cuota(CUENTA()); if (q.lleno && q.detener) { await bloqueoGeneral(`la cuenta de ${CUENTA() === "t2" ? "Texi 2" : "Texi"} ya usó sus ${q.limite.toLocaleString("en-US")} SMS de este mes`, i); bloqueado = true; break; } }
      ver(`Lead ${i + 1} de ${cola.ids.length} · grupo ${K.grupoDe(i)} · ${(cola.leads[id] || {}).nombre || id}`);
      try {
        const d = await api(`/leads/${encodeURIComponent(id)}`), lead = d.lead || d.data || d;
        seguidas = 0;
        const rev = K.revisar(lead, { etapa: cfg.etapa, tipo: cfg.tipo, dias: cfg.dias, registro, esCA: SMS.esCA });
        if (!rev.ok) { await anotar(id, "omitido", rev.motivo); omitidos++; continue; }
        // ¿Ya le llegó un CMA este mes por otro lado (una persona desde Lofty, otra computadora)? Se revisa su historial de SMS.
        const previo = K.cmaReciente(await historial(id), Date.now(), cfg.dias);
        if (previo) { registro[id] = { t: previo, estado: "enviado", motivo: `ya tenía su CMA: le llegó el ${new Date(previo).toLocaleDateString("es-MX", { day: "numeric", month: "short" })} (desde Lofty)`, previo: true };
          await guardarRegistro(); yaTenian++; continue; }
        const cb = await Cerebro.puedo({ leadId: id, canal: "sms", robot: NOMBRE, llave: cfg.cuenta });
        if (!cb.ok) { if (cb.codigo === "error") throw Object.assign(new Error(cb.motivo), { status: cb.status, sinKey: cb.sinKey }); await anotar(id, "omitido", "Cerebro: " + cb.motivo); omitidos++; continue; }
        const t0 = Date.now();
        await anotar(id, "enviando");
        let r; try { r = await window.Cemi.enviar(lead, rev.domicilio); } catch (e) { r = { estado: "incierto", motivo: "error a medio envío: " + e.message }; }
        if (r.estado === "bloqueo") { delete registro[id]; await guardarRegistro(); await bloqueoGeneral(r.motivo, i); bloqueado = true; break; }
        if (r.estado === "omitido") { await anotar(id, "omitido", r.motivo, { pantalla: true }); omitidos++; }
        else {
          // enviado o incierto: una sola revisión del historial, hecha DENTRO de la pausa entre leads (no suma tiempo)
          const pausa = window.Cemi.pausaMs(), tPausa = Date.now(), espHist = r.esperaMs == null ? 12000 : r.esperaMs;
          let salio = false; try { for (let t = 0; t < espHist && !parar; t += 500) await sleep(Math.min(500, espHist - t)); /* Lofty tarda unos segundos en enseñar el SMS */ salio = K.salioCma(await historial(id), t0); } catch (e) {}
          if (salio) { await anotar(id, "enviado", `CMA de ${rev.domicilio.calle}`); enviados++; await SMS.contar(CUENTA(), K.TEXTO + " " + "x".repeat(118)); /* 1 SMS del paquete mensual */ await Cerebro.anotar({ leadId: id, canal: "sms", robot: NOMBRE, tel: (lead.phones || [])[0] || "" }); }
          intentados++;
          if (!salio) { await anotar(id, "incierto", (r.motivo || "no vi el SMS con el enlace del CMA en el historial") + "; no lo repito"); inciertos++; }
          const ms = Math.max(0, pausa - (Date.now() - tPausa)); // lo que falta de la pausa (ritmo humano)
          if (ms > 1000) ver(`Pausa de ${Math.round(pausa / 1000)} s antes del siguiente lead (ritmo ${(RITMOS[cfg.ritmo] || RITMOS.normal).nombre})…`);
          for (let t = 0; t < ms && !parar; t += 500) await sleep(Math.min(500, ms - t));
        }
      } catch (e) {
        seguidas++;
        if (e.sinKey || e.status === 401 || e.status === 403 || seguidas >= 3) { await bloqueoGeneral(e.sinKey || e.status === 401 || e.status === 403 ? e.message : `Lofty falló 3 veces seguidas (${e.message})`, i); bloqueado = true; break; }
        await anotar(id, "error", e.message); omitidos++;
      }
      if (i % 5 === 0) pintar();
      if (max && intentados >= max) { parar = true; break; } // "Mandar solo a 1 lead"
    }
    if (!bloqueado) {
      const n = K.resumen(registro, cola.ids, { dias: cfg.dias });
      const txt = `Cemi: ${parar ? "detenido por ti" : "terminé la lista"}. En esta corrida: ${enviados} CMA enviados, ${omitidos} omitidos, ${inciertos} inciertos${yaTenian ? `, ${yaTenian} ya tenían su CMA del mes` : ""}. Faltan ${n.faltan} de ${n.total}.`;
      decir(txt); window.robot && robot.set(parar ? "pausa" : "feliz", parar ? "Detenido" : `Lista terminada · ${n.enviados} con CMA este mes`);
      await chrome.storage.local.remove("cmBloqueo");
    }
  } finally { corriendo = false; const n = K.resumen(registro, cola.ids, { dias: cfg.dias }); await chrome.storage.local.set({ cmRes: { t: Date.now(), ...n, corriendo: false } }); pintar(); }
}

$("buscar").onclick = buscar; $("probar").onclick = probar; $("run").onclick = () => correr();
$("uno").onclick = () => correr({ max: 1 });
$("stop").onclick = () => { parar = true; ver("Parando al terminar este lead…"); };
window.Cemi = { enviar: enviarEnLofty, pausaMs: () => { const r = RITMOS[cfg.ritmo] || RITMOS.normal; return (r.min + Math.random() * (r.max - r.min)) * 1000; }, buscar, correr, probar };
// "Seguir solo": cada hora revisa si hay leads a los que ya les toca (rearmando la lista una vez al día)
setInterval(async () => {
  if (!cfg.auto || !cfg.calibrado || corriendo) return;
  if ((await chrome.storage.local.get("cmBloqueo")).cmBloqueo) return; // un bloqueo general lo levanta el jefe
  if (Date.now() - (cola.t || 0) > K.DIA && !(await buscar())) return;
  if (K.resumen(registro, cola.ids, { dias: cfg.dias }).faltan) correr();
}, 3600e3);
window.Tareas && Tareas.atender("armar", async () => { await buscar(); return $("status").textContent.trim(); });
cargar();
