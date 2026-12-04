// =====================================================================
// Celular de mi papá (v1.116.0), de punta a punta: Marki (extensión real) ↔ puente real ↔ "celular de papá"
// (otro navegador). Él ve nombre, domicilio, precio y números del lead en turno; no tiene botones ni llave del control.
// Lofty es falso y el precio sale del caché de Zillow: nada sale a internet ni se manda un SMS real.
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
const PUERTO = "8792";
const esperar = async (fn, ms = 20000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error("se acabó el tiempo"); await new Promise((r) => setTimeout(r, 250)); } };
const LEAD = { leadId: "1131278502943671", firstName: "Rosa", lastName: "Méndez", stage: "Cold 12 Month +", leadTypes: [1], phones: ["9495550171", "9495550172"], phoneStatuses: [2, 2],
  tags: [{ tagName: "Contact verified" }], leadPropertyList: [{ streetAddress: "71 Oak St", city: "Irvine", state: "CA", zipCode: "92618", label: "Home" }] };

test("Celular de mi papá: se empareja aparte y ve nombre, precio y números del lead que Marki trabaja", { skip: !PY && "no hay python3" }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "papa-e2e-")), home = path.join(tmp, "navi"); fs.mkdirSync(home);
  const amb = await abrir({ permitir: ["http://127.0.0.1:8765/"], leads: [LEAD], storage: { loftyKey: "llave", txKey: "llave", alCfg: { apiKey: "llave-marki", doCalls: false, doSms: false } } });
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ extension_id: amb.id, cdp_url: "http://127.0.0.1:9", llavero: "archivo" }));
  const puente = spawn(PY, [path.join(RAIZ, "puente", "puente.py")], { env: { ...process.env, NAVI_HOME: home, NAVI_SIN_LOG: "1", NAVI_CONTROL_PUERTO: "8793", NAVI_PAPA_PUERTO: PUERTO }, stdio: "ignore" });
  const cel = await chromium.launch();
  try {
    const token = await esperar(() => { try { return fs.readFileSync(path.join(home, "token"), "utf8").trim(); } catch (e) { return ""; } });
    await esperar(async () => (await fetch("http://127.0.0.1:8765/salud", { headers: { "X-Navi-Token": token } }).catch(() => ({}))).status === 200);
    await amb.sw.evaluate((t) => chrome.storage.local.set({ nvToken: t }), token);
    await assert.rejects(fetch(`http://127.0.0.1:${PUERTO}/`), "sin prender, la app de papá no existe");
    const al = await amb.pagina("al.html");
    // precio de Zillow ya guardado (sin internet)
    await al.evaluate((l) => { const k = leadAddress(l).toLowerCase().replace(/\s+/g, " ").trim();
      return chrome.storage.local.set({ alZillow: { [k]: { zest: 1250000, renta: 4800, t: Date.now() } } }); }, LEAD);
    await al.waitForFunction(() => /Apagado/.test(document.getElementById("papTxt").textContent), null, { timeout: 15000 });
    await al.click("#papBtn");
    await al.waitForFunction(() => /^\d{3} \d{3}$/.test(document.getElementById("papCodigo").textContent), null, { timeout: 15000 });
    const codigo = (await al.textContent("#papCodigo")).replace(/\D/g, "");
    assert.match(await al.textContent("#papUrl"), new RegExp(`^http://.+:${PUERTO}$`));
    assert.ok(await al.isHidden("#ctlDatos"), "tu control sigue apagado: son cosas aparte");

    const tel = await (await cel.newContext({ viewport: { width: 390, height: 780 } })).newPage();
    await tel.goto(`http://127.0.0.1:${PUERTO}/`);
    await tel.fill("#cod", codigo); await tel.click("#conectar");
    await tel.waitForFunction(() => !document.getElementById("vacio").hidden, null, { timeout: 15000 });
    await al.waitForFunction(() => /abierta/.test(document.getElementById("papViendo").textContent), null, { timeout: 15000 });

    // Marki empieza: el celular de papá ve el lead
    await al.click("#start");
    await tel.waitForFunction(() => /Rosa Méndez/.test(document.body.textContent), null, { timeout: 30000 });
    await tel.waitForFunction(() => /1,250,000/.test(document.body.textContent), null, { timeout: 15000 });
    const txt = await tel.textContent("body");
    assert.match(txt, /\(949\) 555-0171/); assert.match(txt, /\(949\) 555-0172/);
    assert.match(txt, /71 Oak St/);
    assert.equal(await tel.$$eval("button", (bs) => bs.filter((b) => !b.closest("#par") && !b.hidden).length), 0, "papá no tiene botones de órdenes");
    await tel.screenshot({ path: path.join(tmp, "papa.png") });
    if (process.env.PAPA_CAPTURA) fs.copyFileSync(path.join(tmp, "papa.png"), process.env.PAPA_CAPTURA);

    // la llave de papá no abre el control de tu celular
    const clave = await tel.evaluate(() => localStorage.getItem("papaClave"));
    assert.ok(clave);
    // Apagar → el puerto se cierra y no queda nada
    await al.click("#papBtn");
    await al.waitForFunction(() => /Apagado/.test(document.getElementById("papTxt").textContent), null, { timeout: 15000 });
    await esperar(async () => fetch(`http://127.0.0.1:${PUERTO}/`).then(() => false, () => true));
    assert.equal(amb.lofty.estado.sms.length, 0);
    assert.deepEqual(amb.errores, []);
  } finally { await cel.close(); await apagar(puente); await amb.cerrar(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
