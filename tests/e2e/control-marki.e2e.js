// =====================================================================
// Control de Marki desde el celular, de punta a punta: Marki (extensión real) ↔ puente real ↔ "celular"
// (un navegador aparte que abre la página de la WiFi). Lofty es falso: nada sale a internet ni se manda un SMS real.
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
const PUERTO = "8791";
const esperar = async (fn, ms = 20000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error("se acabó el tiempo"); await new Promise((r) => setTimeout(r, 250)); } };
const lead = (leadId) => ({ leadId, firstName: "Lead" + leadId, lastName: "Prueba", stage: "Cold 12 Month +", leadTypes: [1], phones: ["94955501" + String(leadId).slice(-2)], phoneStatuses: [2],
  tags: [{ tagName: "Contact verified" }], leadPropertyList: [{ streetAddress: `${leadId} Oak St`, city: "Irvine", label: "Home" }] });

test("Control de Marki: se empareja con el código, el celular ve nombre y avance, y sus botones mandan en Marki", { skip: !PY && "no hay python3" }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "control-e2e-")), home = path.join(tmp, "navi"); fs.mkdirSync(home);
  const amb = await abrir({ permitir: ["http://127.0.0.1:8765/"], leads: [lead(61), lead(62), lead(63)], storage: { loftyKey: "llave", txKey: "llave", alCfg: { apiKey: "llave-marki", doCalls: false, doSms: false } } });
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ extension_id: amb.id, cdp_url: "http://127.0.0.1:9", llavero: "archivo" }));
  const puente = spawn(PY, [path.join(RAIZ, "puente", "puente.py")], { env: { ...process.env, NAVI_HOME: home, NAVI_SIN_LOG: "1", NAVI_CONTROL_PUERTO: PUERTO }, stdio: "ignore" });
  const cel = await chromium.launch();
  try {
    const token = await esperar(() => { try { return fs.readFileSync(path.join(home, "token"), "utf8").trim(); } catch (e) { return ""; } });
    await esperar(async () => (await fetch("http://127.0.0.1:8765/salud", { headers: { "X-Navi-Token": token } }).catch(() => ({}))).status === 200);
    await amb.sw.evaluate((t) => chrome.storage.local.set({ nvToken: t }), token);
    // apagado: el puerto de la WiFi ni siquiera escucha
    await assert.rejects(fetch(`http://127.0.0.1:${PUERTO}/`), "sin prender, el control no existe");
    const al = await amb.pagina("al.html");
    await al.waitForFunction(() => /Apagado/.test(document.getElementById("ctlTxt").textContent), null, { timeout: 15000 });
    await al.click("#ctlBtn");
    await al.waitForFunction(() => /^\d{3} \d{3}$/.test(document.getElementById("ctlCodigo").textContent), null, { timeout: 15000 });
    const codigo = (await al.textContent("#ctlCodigo")).replace(/\D/g, "");
    assert.match(await al.textContent("#ctlUrl"), new RegExp(`^http://.+:${PUERTO}$`));

    // el "celular": sin llave no ve nada; se empareja con el código
    const tel = await (await cel.newContext({ viewport: { width: 390, height: 780 } })).newPage();
    assert.equal((await fetch(`http://127.0.0.1:${PUERTO}/estado`)).status, 401);
    await tel.goto(`http://127.0.0.1:${PUERTO}/`);
    await tel.fill("#cod", "000000" === codigo ? "111111" : "000000"); await tel.click("#conectar");
    await tel.waitForFunction(() => /no es o ya venció/.test(document.getElementById("parAviso").textContent), null, { timeout: 8000 });
    await tel.fill("#cod", codigo); await tel.click("#conectar");
    await tel.waitForFunction(() => /En espera/.test(document.getElementById("sub").textContent), null, { timeout: 15000 });
    assert.ok(await tel.isDisabled("#parar")); assert.ok(await tel.isEnabled("#iniciar"));

    // Iniciar desde el celular (con su confirmación) → Marki arranca solo, sin pedir nada en la Mac
    tel.once("dialog", (d) => d.accept());
    await tel.click("#iniciar");
    await al.waitForFunction(() => document.getElementById("start").disabled, null, { timeout: 15000 });
    assert.match(await al.textContent("#log"), /Orden del celular: iniciar/);
    // Marki termina los 3 leads (sin SMS ni llamadas en esta prueba) y el celular ve el avance
    await tel.waitForFunction(() => document.getElementById("n1").textContent === "3", null, { timeout: 60000 });
    // Marki se queda esperando leads nuevos: desde el celular se le dice Parar
    assert.ok(await tel.isEnabled("#parar"));
    await tel.click("#parar");
    await al.waitForFunction(() => !document.getElementById("start").disabled, null, { timeout: 30000 });
    assert.match(await al.textContent("#log"), /Orden del celular: parar/);
    await tel.waitForFunction(() => /En espera/.test(document.getElementById("sub").textContent), null, { timeout: 15000 });
    const visto = await (await fetch(`http://127.0.0.1:${PUERTO}/estado`, { headers: { "X-Control": await tel.evaluate(() => localStorage.getItem("markiClave")) } })).json();
    assert.ok(!JSON.stringify(visto).includes("949555"), "el teléfono del lead nunca sale al celular"); assert.ok(!JSON.stringify(visto).includes("Oak St"), "ni su domicilio");
    assert.equal(amb.lofty.estado.sms.length, 0);

    // "Desconectar celulares" en la Mac → este celular deja de servir
    await al.click("#ctlDesconectar");
    await tel.waitForFunction(() => !document.getElementById("par").hidden, null, { timeout: 15000 });
    // Apagar → el puerto se cierra
    await al.click("#ctlBtn");
    await al.waitForFunction(() => /Apagado/.test(document.getElementById("ctlTxt").textContent), null, { timeout: 15000 });
    await esperar(async () => fetch(`http://127.0.0.1:${PUERTO}/`).then(() => false, () => true));
    assert.deepEqual(amb.errores, []);
  } finally { await cel.close(); await apagar(puente); await amb.cerrar(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
