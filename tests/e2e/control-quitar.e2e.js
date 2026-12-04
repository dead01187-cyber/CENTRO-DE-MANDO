// =====================================================================
// v1.117.0 · Control de Marki en el iPhone: quitar un número malo del lead en turno y "Mover a No Active Plans".
// Marki real + puente real + "celular" (otro navegador). Lofty falso. El celular solo ve los últimos 4 dígitos.
// =====================================================================
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { chromium } = require("playwright");
const { abrir } = require("./ambiente");
const { apagar } = require("./procesos");

const RAIZ = path.resolve(__dirname, "../..");
const PY = ["python3", "python"].find((p) => spawnSync(p, ["--version"]).status === 0);
const PUERTO = "8794";
const esperar = async (fn, ms = 20000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error("se acabó el tiempo"); await new Promise((r) => setTimeout(r, 250)); } };
const LEAD = { leadId: "1131278502943681", firstName: "Rosa", lastName: "Méndez", stage: "Cold 12 Month +", leadTypes: [1], phones: ["9495550181", "9495550182"], phoneStatuses: [2, 2],
  tags: [{ tagName: "Contact verified" }], leadPropertyList: [{ streetAddress: "81 Oak St", city: "Irvine", state: "CA", label: "Home" }] };

test("Control en el iPhone: quitar un número malo y mover a No Active Plans", { skip: !PY && "no hay python3" }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "quitar-e2e-")), home = path.join(tmp, "navi"); fs.mkdirSync(home);
  const amb = await abrir({ permitir: ["http://127.0.0.1:8765/"], leads: [LEAD], storage: { loftyKey: "llave", txKey: "llave", alCfg: { apiKey: "llave-marki", doCalls: false, doSms: false } } });
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ extension_id: amb.id, cdp_url: "http://127.0.0.1:9", llavero: "archivo" }));
  const puente = spawn(PY, [path.join(RAIZ, "puente", "puente.py")], { env: { ...process.env, NAVI_HOME: home, NAVI_SIN_LOG: "1", NAVI_CONTROL_PUERTO: PUERTO, NAVI_PAPA_PUERTO: "8795" }, stdio: "ignore" });
  const cel = await chromium.launch();
  try {
    const token = await esperar(() => { try { return fs.readFileSync(path.join(home, "token"), "utf8").trim(); } catch (e) { return ""; } });
    await esperar(async () => (await fetch("http://127.0.0.1:8765/salud", { headers: { "X-Navi-Token": token } }).catch(() => ({}))).status === 200);
    await amb.sw.evaluate((t) => chrome.storage.local.set({ nvToken: t }), token);
    const al = await amb.pagina("al.html");
    await al.waitForFunction(() => /Apagado/.test(document.getElementById("ctlTxt").textContent), null, { timeout: 15000 });
    await al.click("#ctlBtn");
    await al.waitForFunction(() => /^\d{3} \d{3}$/.test(document.getElementById("ctlCodigo").textContent), null, { timeout: 15000 });
    const codigo = (await al.textContent("#ctlCodigo")).replace(/\D/g, "");
    const tel = await (await cel.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage();
    await tel.goto(`http://127.0.0.1:${PUERTO}/`);
    await tel.fill("#cod", codigo); await tel.click("#conectar");
    await tel.waitForFunction(() => /En espera/.test(document.getElementById("sub").textContent), null, { timeout: 15000 });
    assert.equal(await tel.textContent("#noactive"), "Mover a No Active Plans");
    assert.equal(await tel.$("#contesto"), null, "ya no hay botón Contestó");

    // Marki con Rosa en pantalla, marcando (lo dejamos fijo para la prueba: sin llamadas reales)
    await al.evaluate((l) => { running = true; setRunningUI(true); setCurrent(l); pintarTels(l); }, LEAD);
    await tel.waitForFunction(() => document.querySelectorAll("#tels .t").length === 2, null, { timeout: 15000 });
    const txt = await tel.textContent("#tels");
    assert.match(txt, /•••-0181/); assert.match(txt, /•••-0182/);
    assert.ok(!(await tel.textContent("body")).includes("9495550182"), "el número completo nunca llega al celular");
    await tel.screenshot({ path: path.join(tmp, "quitar.png") });
    if (process.env.QUITAR_CAPTURA) fs.copyFileSync(path.join(tmp, "quitar.png"), process.env.QUITAR_CAPTURA);

    // Quitar el 0182 (pregunta antes)
    tel.once("dialog", (d) => { assert.match(d.message(), /0182/); d.accept(); });
    await tel.click("#tels .t:nth-child(2) button");
    await esperar(() => amb.lofty.estado.cambios.some((c) => c.leadId === LEAD.leadId && JSON.stringify(c.body.phones) === JSON.stringify(["9495550181"])));
    await al.waitForFunction(() => /Orden del celular: quitar el número •••-0182/.test(document.getElementById("log").textContent) && /Borré/.test(document.getElementById("log").textContent), null, { timeout: 15000 });
    await tel.waitForFunction(() => document.querySelectorAll("#tels .t").length === 1, null, { timeout: 15000 });
    assert.equal(await al.evaluate(() => borrados.has("9495550182")), true, "ya no se le marca ni manda SMS");

    // Mover a No Active Plans (pregunta antes)
    tel.once("dialog", (d) => { assert.match(d.message(), /No Active Plans/); d.accept(); });
    await tel.click("#noactive");
    await al.waitForFunction(() => answeredFlag && etapaForzada === "No Active Plans", null, { timeout: 15000 });
    assert.match(await al.textContent("#log"), /Orden del celular: mover a No Active Plans/);
    await al.evaluate(() => { running = false; setRunningUI(false); });
    assert.equal(amb.lofty.estado.sms.length, 0);
    assert.deepEqual(amb.errores, []);
  } finally { await cel.close(); await apagar(puente); await amb.cerrar(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
