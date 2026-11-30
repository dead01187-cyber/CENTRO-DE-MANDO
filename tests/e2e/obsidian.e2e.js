// =====================================================================
// Obsidian de punta a punta: pantalla Puente (extensión real) ↔ puente real ↔ una bóveda de prueba en disco.
// Se conecta la bóveda, se copian las guías y Capi busca y lee una nota de su carpeta (y nada de afuera).
// =====================================================================
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { abrir } = require("./ambiente");
const { apagar } = require("./procesos");

const RAIZ = path.resolve(__dirname, "../..");
const PY = ["python3", "python"].find((p) => spawnSync(p, ["--version"]).status === 0);
const esperar = async (fn, ms = 20000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error("se acabó el tiempo"); await new Promise((r) => setTimeout(r, 250)); } };

test("Obsidian: se conecta la bóveda, se copian las guías y Capi lee solo su carpeta", { skip: !PY && "no hay python3" }, async () => {
  const casa = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "obsidian-e2e-"))), home = path.join(casa, ".navi"), bov = path.join(casa, "Documents", "Mi Boveda");
  fs.mkdirSync(home); fs.mkdirSync(path.join(bov, ".obsidian"), { recursive: true }); fs.mkdirSync(path.join(bov, "Capi")); fs.mkdirSync(path.join(bov, "Privado"));
  fs.writeFileSync(path.join(bov, "Capi", "Guion de llamada.md"), "# Guion\nSaluda como Mark de The Irvine Realtors y pregunta por su casa.\n");
  fs.writeFileSync(path.join(bov, "Privado", "Banco.md"), "clave secreta 1234");
  const amb = await abrir({ permitir: ["http://127.0.0.1:8765/"] });
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ extension_id: amb.id, cdp_url: "http://127.0.0.1:9", llavero: "archivo" }));
  const puente = spawn(PY, [path.join(RAIZ, "puente", "puente.py")], { env: { ...process.env, HOME: casa, NAVI_HOME: home, NAVI_SIN_LOG: "1" }, stdio: "ignore" });
  try {
    const token = await esperar(() => { try { return fs.readFileSync(path.join(home, "token"), "utf8").trim(); } catch (e) { return ""; } });
    await esperar(async () => (await fetch("http://127.0.0.1:8765/salud", { headers: { "X-Navi-Token": token } }).catch(() => ({}))).status === 200);
    await amb.sw.evaluate((t) => chrome.storage.local.set({ nvToken: t }), token);
    const sp = await amb.pagina("sp.html");
    await sp.waitForFunction(() => /Sin conectar/.test(document.getElementById("obsEstado").textContent), null, { timeout: 15000 });
    // una carpeta que no es bóveda se rechaza con un mensaje claro
    await sp.fill("#obsBoveda", path.join(casa, "Documents")); await sp.click("#obsGuardar");
    await sp.waitForFunction(() => /no es una bóveda de Obsidian/.test(document.getElementById("obsEstado").textContent), null, { timeout: 10000 });
    // la bóveda buena: conecta y copia las guías sola
    await sp.fill("#obsBoveda", bov); await sp.click("#obsGuardar");
    await sp.waitForFunction(() => /Capi puede leer 1 nota\(s\) de “Capi”\. Guías copiadas: [1-9]\d*/.test(document.getElementById("obsEstado").textContent), null, { timeout: 20000 });
    const guias = path.join(bov, "Centro de Mando (guías)"), lista = JSON.parse(fs.readFileSync(path.join(RAIZ, "docs", "lista.json"), "utf8"));
    assert.deepEqual(fs.readdirSync(guias).filter((f) => f !== "Índice.md").sort(), lista.slice().sort());
    assert.match(fs.readFileSync(path.join(guias, "CEMI.md"), "utf8"), /^<!-- Centro de Mando: guía generada automáticamente/);
    assert.match(fs.readFileSync(path.join(guias, "Índice.md"), "utf8"), /\[\[CEMI\]\]/);
    assert.equal(fs.readFileSync(path.join(bov, "Capi", "Guion de llamada.md"), "utf8").startsWith("# Guion"), true, "las notas del jefe no se tocan");

    // Capi: busca y lee en su carpeta; lo privado no existe para él
    const sv = await amb.pagina("sv.html");
    const r = await sv.evaluate(async () => ({ b: await obsidian("/obsidian/buscar", { consulta: "guion llamada" }), l: await obsidian("/obsidian/leer", { nota: "Guion de llamada" }),
      nada: await obsidian("/obsidian/buscar", { consulta: "clave secreta" }), fuera: await obsidian("/obsidian/leer", { nota: "../Privado/Banco.md" }) }));
    assert.equal(r.b.resultados[0].nota, "Guion de llamada.md"); assert.match(r.l.texto, /Mark de The Irvine Realtors/);
    assert.deepEqual(r.nada.resultados, []); assert.match(r.fuera.error, /no es válida/);
    assert.deepEqual(amb.errores, []);
  } finally { await apagar(puente); await amb.cerrar(); fs.rmSync(casa, { recursive: true, force: true }); }
});
