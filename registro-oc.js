// =====================================================================
// Registro del condado de Orange (Clerk-Recorder, cr.occlerkrecorder.gov), compartido por Heri (hr.js) y Prope (pr.js).
// · hrRecPedir corre DENTRO de la página del registro (mundo de la página): una consulta y sus filas.
// · clasificar / probateDe: con el historial de un dueño, ¿tiene hipoteca inversa (HECM) sin pagar? ¿hay sucesión?
// Solo lee el registro público; no escribe nada en ningún lado.
// =====================================================================
(function (g) {
const REC_URL = "https://cr.occlerkrecorder.gov/RecorderWorksInternet/";
// Documentos de muerte/sucesión: el dueño murió y la hipoteca inversa venció, aunque todavía no haya NOD (llegar antes que todos)
const TIPOS_MUERTE = [[34, "AFFIDAVIT", "MUERTE"], [489, "LETTERS REP", "MUERTE"], [488, "LETTER ADMN", "MUERTE"], [313, "DEATH REPORT", "MUERTE"]];
const TIPOS_AVISO = [[19, "NOTICE DEFAULT", "NOD"], [210, "NT TRUSTEE SALE", "NTS"], [87, "NOTICE SALE", "NTS"]];

// ---------- Corre en la página del registro (mundo de la página): una consulta y sus filas ----------
async function hrRecPedir(body) {
  const esp = (ms) => new Promise((r) => setTimeout(r, ms));
  const listo = () => typeof global !== "undefined" && global && typeof global.SendAjaxRequest === "function";
  for (let i = 0; i < 50 && !listo(); i++) await esp(300);
  if (!listo()) return { error: "no cargó el buscador del registro" };
  if (!window.__hrRecListo) { // la página se recarga sola por inactividad; aquí no
    window.__hrRecListo = true;
    try { global.RefreshPage = function () {}; } catch (e) {}
    const hi = setTimeout(() => {}, 0); for (let i = 0; i <= hi; i++) { clearTimeout(i); clearInterval(i); }
  }
  const h = await new Promise((res) => {
    let ok = false; setTimeout(() => { if (!ok) res(null); }, 30000);
    try { global.SendAjaxRequest("POST", "Presentors/AjaxPresentor.aspx", body, (m) => { ok = true; res(String(m)); }); } catch (e) { res(null); }
  });
  if (h == null) return { error: "el registro no respondió" };
  const d = new DOMParser().parseFromString(h, "text/html");
  const txt = (e) => (e ? e.textContent.replace(/\s+/g, " ").trim() : "");
  const filas = [...d.querySelectorAll("tr")].filter((r) => r.cells.length > 3 && /^\d{13}$/.test(txt(r.cells[1]))).map((r) => ({
    doc: txt(r.cells[1]),
    gr: [...r.cells[2].querySelectorAll(".GrtContainer p")].map(txt).filter(Boolean),
    ge: [...r.cells[2].querySelectorAll(".GrteeContainer p")].map(txt).filter(Boolean),
    ty: [...r.cells[2].querySelectorAll(".DocTypeContainer p")].map(txt).filter(Boolean).join("/"),
    dt: txt(r.cells[3]) }));
  return { filas };
}

// ---------- Clasificar lo que salió del registro para un dueño ----------
const HUD = /HOUSING\s*&?\s*URBAN|URBAN DEV|\bHUD\b|SECRETARY OF HOUSING/i;
const HUD_HECM = /\bU\s*S\s*A\s+HOUSING/i; // así indexa el registro el 2º trust deed de una HECM (beneficiario HUD)
const REV = /REVERSE|AMERICAN ADVISORS|LONGBRIDGE|LIBERTY HOME EQUITY|URBAN FINANCIAL|GENERATION MORTGAGE|MUTUAL OF OMAHA MORTGAGE|SECURITY ONE LENDING|HIGHLANDS RESIDENTIAL|SENIOR LENDING|CELINK|COMPU[\s-]*LINK/i;
const fecha = (s) => { const [m, d, y] = String(s).split("/"); return new Date(+y, m - 1, +d); };
const tokens = (s) => String(s || "").toUpperCase().replace(/[^A-Z ]/g, " ").split(/\s+/).filter((t) => t.length > 1);
const EMPRESA = /\b(LLC|INC|CORP|CORPORATION|COMPANY|CO|BANK|N A|NA|ASSN|ASSOCIATION|ASSOC|SERVICES|SERVICING|TRUSTEE|FINANCIAL|MORTGAGE|LENDING|FUND|PARTNERS|LP|LTD|HOA|HOMEOWNERS|COUNTY|CITY|STATE)\b/i;
function nombreDueno(gr) {
  const p = (gr || []).find((g) => !EMPRESA.test(g)) || "";
  return p.replace(/\s+(TR|TRS|TRUSTEE|TRUST|ETAL|ET AL|EST OF.*|ESTATE OF.*)$/i, "").replace(/\s+/g, " ").trim();
}
function esDe(dueno, nombres) { // "JOHNSON ANNA L" ~ "JOHNSON ANNA L" / "JOHNSON ANNA LOUISE"
  const [ap, nom] = tokens(dueno);
  return (nombres || []).some((n) => { const t = tokens(n); return t[0] === ap && (!nom || t[1] === nom); });
}
// ---------- Probate / herederos con lo que ya trae el registro (gratis) ----------
// Tipos del registro de OC: LETTER ADMN / LETTERS REP (cartas de administrador o representante del probate),
// ORDER (órdenes de la corte), AFFIDAVIT (p. ej. muerte de joint tenant o de trustee), NT DEATH/TR CTF,
// CTF OF TRUSTEE (certificación de trust), APPOINT TRUSTEE (nombramiento de sucesor).
const RE_PROBATE = /^(LETTER ADMN|LETTERS REP|ORDER|AMEND ORDER|NOTICE OF ORDER|AFFIDAVIT$|AFFIDAVIT\/|NT DEATH|DEATH REPORT|CTF OF TRUSTEE|APPOINT TRUSTEE|RESIGN TRUSTEE)/;
const RE_REPRESENTANTE = /^(LETTER ADMN|LETTERS REP|CTF OF TRUSTEE|APPOINT TRUSTEE|NT DEATH|AFFIDAVIT)/;
function probateDe(dueno, filas) {
  const [ap, nom] = tokens(dueno);
  if (!ap) return { docs: [], representantes: [], familia: [], abierto: false };
  const esDueno = (n) => { const t = tokens(n); return t[0] === ap && (!nom || t[1] === nom); };
  const persona = (n) => n && !EMPRESA.test(n) && !HUD.test(n) && !REV.test(n);
  const mio = (x) => [...x.gr, ...x.ge].some((n) => tokens(n)[0] === ap);
  const docs = filas.filter((x) => RE_PROBATE.test(x.ty) && mio(x)).sort((a, b) => fecha(b.dt) - fecha(a.dt));
  const representantes = [...new Set(docs.filter((x) => RE_REPRESENTANTE.test(x.ty)).flatMap((x) => [...x.gr, ...x.ge]).filter((n) => persona(n) && !esDueno(n)))].slice(0, 6);
  // Familia: otras personas con el mismo apellido que firman documentos con el dueño (últimos 15 años)
  const desde = new Date(); desde.setFullYear(desde.getFullYear() - 15);
  // Segundos nombres del propio dueño ("GERSTMEIER FRANCES TIFFANY" → TIFFANY): "GERSTMEIER TIFFANY" es ella misma, no un familiar
  const propios = new Set(filas.flatMap((x) => [...x.gr, ...x.ge]).filter(esDueno).flatMap((n) => tokens(n).slice(2)));
  const esOtra = (n) => { const t = tokens(n); return !propios.has(t[1]) && !(nom && t[1] && nom.startsWith(t[1]) && t[1].length === 1); };
  const familia = [...new Set(filas.filter((x) => fecha(x.dt) >= desde && [...x.gr, ...x.ge].some(esDueno)).flatMap((x) => [...x.gr, ...x.ge])
    .filter((n) => persona(n) && tokens(n)[0] === ap && !esDueno(n) && esOtra(n) && !/\bEST(ATE)?\b/.test(n)))].filter((n) => !representantes.includes(n)).slice(0, 6);
  return { docs: docs.slice(0, 6).map((x) => ({ doc: x.doc, ty: x.ty, dt: x.dt, partes: [...x.gr, ...x.ge].filter((n) => !esDueno(n)).slice(0, 4) })),
    representantes, familia, abierto: docs.some((x) => /^(LETTER ADMN|LETTERS REP)/.test(x.ty) || (/ORDER/.test(x.ty) && [...x.gr, ...x.ge].some((n) => /\bEST(ATE)?\b/.test(n)))),
    estado: filas.some((x) => [...x.gr, ...x.ge].some((n) => tokens(n)[0] === ap && /\bEST(ATE)?( OF)?\b/.test(n))) };
}
function clasificar(dueno, filas) {
  const td = filas.filter((x) => /^TRUST DEED/.test(x.ty) && esDe(dueno, x.gr));
  const hud = td.filter((x) => x.ge.some((g) => HUD_HECM.test(g)));
  const rev = td.filter((x) => x.ge.some((g) => REV.test(g)));
  const hecm = [...hud, ...rev].sort((a, b) => fecha(b.dt) - fecha(a.dt));
  if (!hecm.length) return null;
  const ultima = fecha(hecm[0].dt);
  const recon = filas.filter((x) => /RECONVEY/.test(x.ty) && fecha(x.dt) > ultima && (esDe(dueno, x.ge) || !x.ge.length));
  const asgt = filas.filter((x) => /ASGT TRUST DEED/.test(x.ty) && x.ge.some((g) => HUD.test(g)) && fecha(x.dt) >= ultima);
  const subst = filas.filter((x) => /SUBSTITUTION/.test(x.ty) && fecha(x.dt) >= ultima);
  const celink = filas.filter((x) => [...x.gr, ...x.ge].some((g) => RE_HECM.test(g)));
  const lender = (rev[0] && rev[0].ge.find((g) => REV.test(g))) || "HECM (beneficiario HUD)";
  return { origen: hecm[hecm.length - 1].dt, fechasHecm: [...new Set(hecm.map((x) => x.dt))], lender: lender.replace(/\s+BFC$/, ""), docHecm: hecm.map((x) => x.doc),
    asignadaHud: asgt.length ? asgt[0].dt : "", recon: recon.map((x) => x.dt), subst: subst.map((x) => `${x.doc} (${x.dt})`),
    celink: celink.length > 0, celinkDocs: celink.map((x) => `${x.doc} ${x.ty}`).slice(0, 3), probate: probateDe(dueno, filas) };
}

g.RegOC = { REC_URL, TIPOS_MUERTE, TIPOS_AVISO, hrRecPedir, HUD, HUD_HECM, REV, fecha, tokens, EMPRESA, nombreDueno, esDe, RE_PROBATE, RE_REPRESENTANTE, probateDe, clasificar };
})(typeof window !== "undefined" ? window : globalThis);
