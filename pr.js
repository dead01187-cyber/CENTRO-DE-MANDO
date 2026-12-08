// =====================================================================
// Prope: hipotecas inversas en ejecución en Orange County, desde el REGISTRO DEL CONDADO (v1.119.0).
// · Fuente: Clerk-Recorder de Orange County (cr.occlerkrecorder.gov, el registro oficial y gratis del condado).
//   Ya NO usa Properant.
// · Lee los avisos grabados en los últimos N días: Notice of Default, Notice of Trustee Sale y Notice of Sale.
// · Dueño = el nombre del AVISO (así lo indexa el registro: APELLIDO NOMBRE). Se saltan compañías, bancos y HOAs.
// · Busca a cada dueño en el registro y se queda con los que tienen hipoteca inversa (trust deed a favor de HUD
//   "U S A HOUSING & URBAN DEV" o de un lender de hipotecas inversas) SIN reconveyance después (registro-oc.js).
// · Si el aviso es de un HOA, no es de la hipoteca inversa: se marca "otro acreedor".
// · Sucesión: solo cuentan documentos de muerte/probate POSTERIORES a la hipoteca inversa y el Estate a nombre
//   del dueño (los anteriores son del cónyuge que murió antes).
// · El registro no da el domicilio: Heri lo busca (BeenVerified) cuando recibe el caso.
// · Todo a ritmo humano (pausa entre consultas). Comparte con Heri la memoria de dueños ya revisados (hrRec, 30 días).
// · Guarda en prCasos y le pide a Heri que los procese. Heri es el único que escribe hrCasos.
// =====================================================================
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ver = (t) => { $("status").textContent = t; };
const decir = (t, nivel) => { ver(t); window.svLog && svLog(t, nivel); };
const { REC_URL, TIPOS_AVISO, hrRecPedir, fecha, tokens, EMPRESA, nombreDueno, clasificar } = window.RegOC; // registro-oc.js
const LECTURA = 3;       // v3 = registro del condado (v2 era Properant)
const CADA_DIAS = 3;     // "Buscar solo" cada 3 días
const REC_VIGENCIA = 30 * 864e5; // un dueño ya revisado en el registro no se vuelve a buscar en 30 días (misma memoria que Heri)
const HORA = 3600e3;
const HOA = /HOMEOWNERS|\bHOA\b|OWNERS ASS(OCIATION|N)|COMMUNITY ASS(OCIATION|N)|MAINTENANCE ASS|CONDOMINIUM|LAGUNA (HILLS|WOODS) MUTUAL/i;
let cfg = { dias: 30, max: 60, pausa: 4, pasarHeri: true, auto: false }, corriendo = false, parar = false;

async function cargarCfg() {
  const { prConfig = {} } = await chrome.storage.local.get("prConfig");
  cfg = { ...cfg, ...prConfig };
  if (!prConfig.registro) cfg = { ...cfg, max: 60, pausa: 4 }; // venía de Properant: valores del registro
  $("dias").value = cfg.dias; $("max").value = cfg.max; $("pausa").value = cfg.pausa; $("pasarHeri").checked = cfg.pasarHeri !== false; $("auto").checked = !!cfg.auto;
}
function guardarCfg() {
  cfg = { registro: true, dias: Math.max(7, Math.min(120, parseInt($("dias").value, 10) || 30)), max: Math.max(1, Math.min(200, parseInt($("max").value, 10) || 60)),
    pausa: Math.max(2, Math.min(30, parseInt($("pausa").value, 10) || 4)), pasarHeri: $("pasarHeri").checked, auto: $("auto").checked };
  $("dias").value = cfg.dias; $("max").value = cfg.max; $("pausa").value = cfg.pausa;
  chrome.storage.local.set({ prConfig: cfg });
}
["dias", "max", "pausa", "pasarHeri", "auto"].forEach((id) => ($(id).onchange = () => { guardarCfg(); pintar(); }));

// ---------- Pestaña del registro (ventana del brazo HECM; la suya, aparte de la de Heri) ----------
const corre = async (tab, func, args = [], world = "MAIN") => { const [r] = await chrome.scripting.executeScript({ target: { tabId: tab }, func, args, world }); return r && r.result; };
async function esperarCarga(id) { await sleep(700); for (let i = 0; i < 60; i++) { const x = await chrome.tabs.get(id).catch(() => null); if (!x || x.status === "complete") break; await sleep(400); } await sleep(1500); }
async function pestanaRec() {
  const { prRecTab } = await chrome.storage.local.get("prRecTab");
  const vid = await ventanaTrabajo("hecm");
  if (prRecTab) {
    const t = await chrome.tabs.get(prRecTab).catch(() => null);
    if (t) {
      if (t.windowId !== vid) await chrome.tabs.move(t.id, { windowId: vid, index: -1 }).catch(() => {});
      if (/cr\.occlerkrecorder\.gov\/RecorderWorksInternet/i.test(t.url || "")) return t.id;
      await chrome.tabs.update(t.id, { url: REC_URL }); await esperarCarga(t.id); return t.id; // se le acabó la sesión
    }
  }
  const t = await abrirPestana(REC_URL, "hecm");
  await chrome.storage.local.set({ prRecTab: t.id }); await sleep(2000);
  return t.id;
}
async function recPedir(body) {
  for (let intento = 0; intento < 2; intento++) {
    const tab = await pestanaRec();
    const r = await corre(tab, hrRecPedir, [body]).catch((e) => ({ error: e.message }));
    if (r && r.filas) return r.filas;
    await sleep(4000);
  }
  throw new Error("el registro del condado no responde");
}
const mdy = (d) => `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}`;
async function pausa() { const fin = Date.now() + cfg.pausa * 1000 * (1 + Math.random()); while (Date.now() < fin && !parar) await sleep(250); } // ritmo humano
const NOMBRE_AVISO = { NOD: "Notice of Default", NTS: "Notice of Trustee Sale" };

// Avisos de ejecución grabados en el registro entre dos fechas
async function avisos(desde, hasta) {
  const out = [];
  for (const [id, nombre, corto] of TIPOS_AVISO) {
    const base = `&FromDate=${desde}&ToDate=${hasta}&DocumentTypes=${id},&DocumentNames=${nombre},&ERetrievalGroup=1&SearchMode=3`;
    const vistos = new Set();
    for (let p = 1; p <= 60 && !parar; p++) {
      ver(`Leyendo en el registro: ${corto === "NOD" ? "Notice of Default" : "avisos de remate (" + nombre + ")"}, página ${p}…`);
      const filas = await recPedir(p === 1 ? base + "&IsNewSearch=true" : `PageNum=${p}` + base);
      const nuevas = filas.filter((f) => !vistos.has(f.doc));
      nuevas.forEach((f) => { vistos.add(f.doc); out.push({ ...f, tipo: corto }); });
      if (nuevas.length < 20) break;
      await pausa();
    }
    if (parar) break;
    await pausa();
  }
  return out;
}
// Historial de un dueño en el registro (hasta 5 páginas)
async function historial(dueno, hasta) {
  const filas = [];
  for (let p = 1; p <= 5 && !parar; p++) {
    const base = `&PartyType=0&NameForSearch=${encodeURIComponent(dueno)}&AllowPartial=true&FromDate=01/01/1995&ToDate=${hasta}&ERetrievalGroup=1&SearchMode=1`;
    const r = await recPedir(p === 1 ? base + "&IsNewSearch=true" : `PageNum=${p}` + base);
    filas.push(...r);
    if (r.length < 20) break;
    await pausa();
  }
  return filas;
}
// Sucesión: documentos de muerte/probate POSTERIORES a la hipoteca inversa, o Estate a nombre del dueño
function sucesion(res) {
  const pb = (res && res.probate) || { docs: [], representantes: [], familia: [] };
  const origen = res && res.origen ? fecha(res.origen) : null;
  const despues = (pb.docs || []).filter((d) => !origen || fecha(d.dt) > origen);
  const fallecido = !!(pb.abierto || pb.estado || despues.length);
  return { fallecido, en: despues.map((d) => `${d.ty} ${d.dt}`).slice(0, 3).concat(pb.estado ? ["Estate a su nombre"] : []), herederos: [...(pb.representantes || []), ...(pb.familia || [])].slice(0, 4) };
}
const idDe = (dueno) => "oc:" + tokens(dueno).join("-");
const isoDe = (s) => { const [m, d, y] = String(s).split("/"); return y ? `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` : ""; };

// ---------- Trabajo ----------
async function trabajar(aMano) {
  if (corriendo) return;
  guardarCfg();
  corriendo = true; parar = false; $("run").disabled = true;
  window.robot && robot.set("trabajando", "Leyendo los avisos de ejecución en el registro de Orange County…");
  try {
    await chrome.storage.local.set({ prUltima: Date.now() });
    const hoyD = new Date(), desde = mdy(new Date(Date.now() - cfg.dias * 864e5)), hasta = mdy(hoyD);
    const lista = await avisos(desde, hasta);
    if (parar) { decir("Detenido mientras leía los avisos."); return; }
    // Un caso por dueño (el nombre del aviso). Compañías, bancos y HOAs no.
    const duenos = new Map();
    for (const a of lista) {
      const n = nombreDueno(a.gr); if (!n || tokens(n).length < 2 || EMPRESA.test(n)) continue;
      const w = duenos.get(n) || { dueno: n, todos: [...a.gr], avisos: [] };
      w.avisos.push(a); duenos.set(n, w);
    }
    const { prCasos = {}, hrRec = {} } = await chrome.storage.local.get(["prCasos", "hrRec"]);
    // Los de Properant ya no se actualizan: salen de la lista (Heri conserva lo que ya recibió)
    for (const c of Object.values(prCasos)) if (c.fuente !== "registro") c.activo = false;
    let revisados = 0, nuevosRegistro = 0;
    for (const w of duenos.values()) {
      if (parar) break;
      const prev = hrRec[w.dueno];
      let res = prev && Date.now() - prev.t < REC_VIGENCIA && !(prev.res && prev.res.probate === undefined) ? prev.res : undefined;
      if (res === undefined) {
        if (nuevosRegistro >= cfg.max) continue; // tope por vuelta: los demás en la próxima
        nuevosRegistro++;
        ver(`Revisando en el registro a ${w.dueno} (${nuevosRegistro} de hasta ${Math.min(cfg.max, duenos.size)})…`);
        window.robot && robot.set("trabajando", `Revisando en el registro a ${w.dueno}…`);
        res = clasificar(w.dueno, await historial(w.dueno, hasta));
        hrRec[w.dueno] = { t: Date.now(), res };
        const ks = Object.keys(hrRec); if (ks.length > 4000) ks.sort((a, b) => hrRec[a].t - hrRec[b].t).slice(0, ks.length - 4000).forEach((k) => delete hrRec[k]);
        await chrome.storage.local.set({ hrRec });
        await pausa();
      }
      revisados++;
      if (!res || (res.recon && res.recon.length)) continue; // sin hipoteca inversa, o ya pagada
      const id = idDe(w.dueno);
      const nod = w.avisos.filter((a) => a.tipo === "NOD").sort((a, b) => fecha(b.dt) - fecha(a.dt))[0];
      const nts = w.avisos.filter((a) => a.tipo === "NTS").sort((a, b) => fecha(b.dt) - fecha(a.dt))[0];
      const ultimo = nts || nod;
      const acreedor = [...new Set(w.avisos.flatMap((a) => a.ge))].join(" / ");
      const hoa = w.avisos.length && w.avisos.every((a) => a.ge.some((g) => HOA.test(g)));
      const su = sucesion(res);
      const c = prCasos[id] || { t: Date.now() };
      const etapa = NOMBRE_AVISO[ultimo.tipo];
      const cambio = c.v !== LECTURA || c.etapa !== etapa || c.aviso !== isoDe(ultimo.dt) || !!c.fallecido !== su.fallecido || c.hecm !== !hoa;
      Object.assign(c, { id, fuente: "registro", v: LECTURA, leida: Date.now(), activo: true, dueno: w.dueno, owner: w.dueno, todos: [...new Set(w.todos)].slice(0, 6),
        street: "", city: "", zip: "", etapa, aviso: isoDe(ultimo.dt), avisoMdy: ultimo.dt, subasta: "", subastaMdy: "",
        nodRec: nod ? `${nod.doc} (${nod.dt})` : "", ntsRec: nts ? `${nts.doc} (${nts.dt})` : "", fcLender: acreedor.slice(0, 120),
        hecm: !hoa, dudoso: false, motivo: hoa ? `el aviso es del HOA (${acreedor.slice(0, 60)}), no de la hipoteca inversa` : `hipoteca inversa sin pagar en el registro (${res.lender}, desde ${res.origen})`,
        lender: res.lender, pasoAHud: !!res.asignadaHud, herederos: su.herederos, senalesEn: su.en, fallecido: su.fallecido, fallecidoPor: su.fallecido ? su.en[0] || "" : "", publicAdmin: false });
      if (cambio) delete c.pasadoAHeri; // algo cambió: Heri lo vuelve a ver
      prCasos[id] = c;
      await chrome.storage.local.set({ prCasos });
      pintar();
    }
    const activos = Object.values(prCasos).filter((c) => c.activo !== false);
    const hecm = activos.filter((c) => c.hecm).length, her = activos.filter((c) => c.hecm && c.fallecido).length, ruido = activos.filter((c) => !c.hecm).length;
    const pendientes = [...duenos.keys()].filter((k) => !hrRec[k] || Date.now() - hrRec[k].t >= REC_VIGENCIA).length;
    await chrome.storage.local.set({ prCasos, prResumen: { t: Date.now(), fuente: "registro", avisos: lista.length, duenos: duenos.size, revisados, hecm, herederos: her, ruido, pendientes, dias: cfg.dias } });
    const nuevosHeri = activos.filter((c) => c.hecm && !c.pasadoAHeri).length;
    let txt = `${parar ? "Detenido. " : "Listo: "}en el registro hay ${lista.length} aviso(s) de ejecución de los últimos ${cfg.dias} días (${duenos.size} dueños). ${hecm} tienen hipoteca inversa sin pagar (${her} con señal de sucesión)${ruido ? ` y ${ruido} son avisos del HOA` : ""}.`;
    if (pendientes) txt += ` Me faltan ${pendientes} dueño(s) por revisar: siguen en la próxima vuelta.`;
    if (nuevosHeri) txt += cfg.pasarHeri ? ` Le paso ${nuevosHeri} a Heri (él busca el domicilio y a la familia).` : ` ${nuevosHeri} esperando a Heri (dale a Heri o prende "pasar a Heri").`;
    decir(txt);
    window.robot && robot.set(hecm ? "feliz" : "idle", txt);
    if (nuevosHeri && cfg.pasarHeri && !parar) pasarAHeri();
  } catch (e) {
    decir(`Prope falló: ${e.message}`, "error");
    window.robot && robot.set("error", e.message);
  } finally {
    corriendo = false; $("run").disabled = false;
    pintar();
  }
}
// Heri vive en otro marco (Centro de Mando o panel lateral): se le pide que procese solo lo de Prope
function pasarAHeri() {
  try {
    const f = window.parent && window.parent.document.getElementById("f-hr");
    const w = f && f.contentWindow;
    if (w && typeof w.hrTrabajar === "function") { w.hrTrabajar(true, { soloProp: true }); return true; }
  } catch (e) {}
  chrome.storage.local.set({ prPideHeri: Date.now() }); // si Heri no está a la mano, lo toma al abrirse
  return false;
}

// ---------- Pantalla ----------
async function pintar() {
  const { prCasos = {}, prResumen = {} } = await chrome.storage.local.get(["prCasos", "prResumen"]);
  const c = Object.values(prCasos).filter((x) => x.activo !== false)
    .sort((a, b) => (b.hecm - a.hecm) || (!!b.fallecido - !!a.fallecido) || String(b.aviso).localeCompare(String(a.aviso)));
  $("nTotal").textContent = prResumen.fuente === "registro" ? prResumen.avisos || 0 : 0;
  $("nRev").textContent = prResumen.fuente === "registro" ? `${prResumen.revisados || 0}/${prResumen.duenos || 0}` : "0";
  $("nHecm").textContent = c.filter((x) => x.hecm).length;
  $("nHer").textContent = c.filter((x) => x.hecm && x.fallecido).length;
  $("nRuido").textContent = c.filter((x) => !x.hecm).length;
  $("nHeri").textContent = c.filter((x) => x.pasadoAHeri).length;
  $("cupo").textContent = prResumen.pendientes ? `Faltan ${prResumen.pendientes} dueño(s) por revisar en el registro: siguen en la próxima vuelta.` : "";
  if (!c.length) { $("lista").innerHTML = `<li class="empty">Aquí salen las hipotecas inversas con aviso de ejecución que encuentre en el registro del condado.</li>`; return; }
  $("lista").innerHTML = c.map((x) => `<li style="${x.hecm ? "" : "opacity:.55"}"><b>${esc(x.dueno)}</b> ${x.hecm ? `<span class="tag">hipoteca inversa</span>` : `<span class="tag gris">HOA</span>`}${x.fallecido ? ` <span class="tag">sucesión</span>` : ""}${x.pasoAHud ? ` <span class="tag" title="la HECM pasó a HUD: Celink administra las de HUD">HUD → Celink</span>` : ""}${x.pasadoAHeri ? ` <span class="tag gris">con Heri</span>` : ""}
    <small>${esc(x.etapa)} ${esc(x.avisoMdy || "")} · ${esc([x.nodRec && "NOD " + x.nodRec, x.ntsRec && "NTS " + x.ntsRec].filter(Boolean).join(" · "))} · ${esc(x.motivo)}</small>
    <small>${esc([x.fcLender && "Aviso: " + x.fcLender, (x.senalesEn || []).join(" · "), (x.herederos || []).length && "Familia/representantes: " + x.herederos.join(", ")].filter(Boolean).join(" · "))}</small></li>`).join("");
}
$("run").onclick = () => trabajar(true);
$("stop").onclick = () => { parar = true; ver("Parando…"); };
$("olvidar").onclick = async () => {
  const { prCasos = {} } = await chrome.storage.local.get("prCasos");
  for (const c of Object.values(prCasos)) delete c.pasadoAHeri;
  await chrome.storage.local.set({ prCasos });
  ver("Listo: la próxima vez Heri vuelve a ver todos los casos de Prope."); pintar();
};
chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && (ch.prCasos || ch.prResumen)) pintar(); });
window.prTrabajar = trabajar; // Capi
const tocaAuto = async () => { const { prUltima = 0 } = await chrome.storage.local.get("prUltima"); return cfg.auto && !corriendo && Date.now() - prUltima > CADA_DIAS * 24 * HORA; };
setInterval(async () => { if (await tocaAuto()) trabajar(false); }, 30 * 60 * 1000);
(async () => {
  await cargarCfg();
  await pintar();
  if (await tocaAuto()) setTimeout(() => trabajar(false), 12000);
})();
