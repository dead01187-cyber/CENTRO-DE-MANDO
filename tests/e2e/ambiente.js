// Ambiente de prueba (Fase 6): Chromium aislado + la extensión + Lofty falso + reloj fijo.
// Bloquea TODO lo que no sea la propia extensión o el Lofty falso: nada sale a internet.
const path = require("path"), fs = require("fs"), os = require("os");
const { chromium } = require("playwright");
const loftyFalso = require("./lofty-falso");
const EXT = path.resolve(__dirname, "../..");

// horaCA: "2026-01-15T10:00" = 10:00 hora de California
const aUTC = (horaCA) => { const d = new Date(horaCA + ":00Z"); const off = new Date(d.toLocaleString("en-US", { timeZone: "America/Los_Angeles" })) - new Date(d.toLocaleString("en-US", { timeZone: "UTC" })); return new Date(d.getTime() - off); };

// permitir: prefijos de URL que sí se dejan pasar (Fase 7: el puente local de Navi en 127.0.0.1:8765)
async function abrir({ leads = [], fallar = {}, storage = {}, horaCA = "2026-01-15T10:00", textos = {}, pool = [], claude = null, citas = {}, correos = {}, permitir = [], sinViewport = false, cuentas = null } = {}) {
  const perfil = fs.mkdtempSync(path.join(os.tmpdir(), "geo-prueba-"));
  const ctx = await chromium.launchPersistentContext(perfil, { headless: true, ...(sinViewport ? { viewport: null } : {}), channel: "chromium", args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] });
  const lofty = loftyFalso({ leads, fallar, textos, pool, citas, correos, cuentas });
  await ctx.route("**/*", (r) => { const u = r.request().url(); return u.startsWith("chrome-extension://") || permitir.some((p) => u.startsWith(p)) ? r.continue() : r.abort(); });
  await ctx.route("https://api.lofty.com/**", lofty.atender);
  // Claude falso (opcional): claude(cuerpoDeLaPeticion) → texto que "contesta" Claude
  const claudeLlamadas = [];
  if (claude) await ctx.route("https://api.anthropic.com/**", (r) => { const b = JSON.parse(r.request().postData() || "{}"); claudeLlamadas.push(b);
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ content: [{ type: "text", text: claude(b) }], usage: { input_tokens: 100, output_tokens: 50 } }) }); });
  await ctx.clock.setFixedTime(aUTC(horaCA));
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 20000 });
  const id = sw.url().split("/")[2];
  await sw.evaluate((s) => chrome.storage.local.set(s), storage);
  const errores = [];
  const pagina = async (p) => { const pg = await ctx.newPage(); pg.on("pageerror", (e) => errores.push(`${p}: ${e.message}`)); await pg.goto(`chrome-extension://${id}/${p}`); return pg; };
  const leer = (k) => sw.evaluate((k) => chrome.storage.local.get(k), k);
  const cerrar = async () => { await ctx.close(); fs.rmSync(perfil, { recursive: true, force: true }); };
  return { ctx, sw, id, lofty, pagina, leer, errores, cerrar, claudeLlamadas };
}
module.exports = { abrir, aUTC };
