// =====================================================================
// Resi y Resi 2 en el celular (v1.109.0), de punta a punta: Resi (extensión real) ↔ puente real ↔ "celular"
// (un navegador aparte que abre la página del control). Lofty es falso: no sale ningún SMS real.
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
const T = Date.parse("2026-01-15T17:55:00Z");
const caso = (leadId, nombre, extra = {}) => ({ leadId, nombre, apellido: "Test", estado: "atender", categoria: "interesado", tels: ["9495550123", "7145550456"],
  conv: [{ dir: "out", texto: "Hi! It's Mark", t: T - 3600e3 }, { dir: "in", texto: "Yes, how much is my home worth?", t: T }], ultimoT: T, borrador: "Hi {nombre}!", domicilio: "3790 Fairmeade Rd", ...extra });

test("Resi en el celular: ve a quién contestar (sin números completos), contesta con las reglas de la Mac y cierra", { skip: !PY && "no hay python3" }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "resi-cel-")), home = path.join(tmp, "navi"); fs.mkdirSync(home);
  const leadL = (leadId, stage) => ({ leadId, firstName: "X", lastName: "Test", stage, leadTypes: [1], phones: ["9495550123"] });
  const amb = await abrir({ permitir: ["http://127.0.0.1:8765/"], leads: [leadL(501, "Cold"), leadL(502, "Warm")], storage: { txKey: "llave-texi", t2Key: "llave-texi2", resiCuentasV110: { t: 1 },
    rsCasos: { "501": caso("501", "Ana"), "502": caso("502", "Beto", { etapa: "Warm", etapaSugerida: "Hot" }), "503": caso("503", "Caro", { estado: "respondido" }) },
    rcCasos: { "1131278502943601": caso("1131278502943601", "Dani", { tels: ["7145550789"] }) } } });
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ extension_id: amb.id, cdp_url: "http://127.0.0.1:9", llavero: "archivo" }));
  const puente = spawn(PY, [path.join(RAIZ, "puente", "puente.py")], { env: { ...process.env, NAVI_HOME: home, NAVI_SIN_LOG: "1", NAVI_CONTROL_PUERTO: PUERTO }, stdio: "ignore" });
  const cel = await chromium.launch();
  try {
    const token = await esperar(() => { try { return fs.readFileSync(path.join(home, "token"), "utf8").trim(); } catch (e) { return ""; } });
    await esperar(async () => (await fetch("http://127.0.0.1:8765/salud", { headers: { "X-Navi-Token": token } }).catch(() => ({}))).status === 200);
    await amb.sw.evaluate((t) => chrome.storage.local.set({ nvToken: t }), token);
    const rs = await amb.pagina("rs.html"), rc = await amb.pagina("rc.html");
    // prender el control en Marki y emparejar el "celular"
    const al = await amb.pagina("al.html");
    await al.waitForFunction(() => /Apagado/.test(document.getElementById("ctlTxt").textContent), null, { timeout: 15000 });
    await al.click("#ctlBtn");
    await al.waitForFunction(() => /^\d{3} \d{3}$/.test(document.getElementById("ctlCodigo").textContent), null, { timeout: 15000 });
    const codigo = (await al.textContent("#ctlCodigo")).replace(/\D/g, "");
    const tel = await (await cel.newContext({ viewport: { width: 390, height: 780 } })).newPage();
    tel.on("dialog", (d) => d.accept());
    await tel.goto(`http://127.0.0.1:${PUERTO}/`);
    await tel.fill("#cod", codigo); await tel.click("#conectar");
    await tel.waitForSelector("#tabs:not([hidden])", { timeout: 15000 });
    // v1.113.0: Marki dice qué leads trabaja y qué hace; desde el celular se cambia (con Marki parada)
    await tel.waitForFunction(() => /Cold 12 Month \+ · Contact verified · Todos/.test(document.getElementById("ajLeads").textContent), null, { timeout: 15000 });
    assert.equal(await tel.textContent("#ajHace"), "Manda SMS");
    await tel.click("#ajCambiar");
    assert.ok((await tel.locator("#ajEtapa option").allTextContents()).includes("Hot 1-3 Months"));
    await tel.selectOption("#ajEtapa", "Hot 1-3 Months"); await tel.fill("#ajTag", "");
    await tel.click('#ajTipo button[data-v="1"]'); await tel.click('#ajHaceSeg button[data-v="ambos"]'); await tel.click("#ajGuardar");
    await esperar(async () => { const c = (await amb.leer("alCfg")).alCfg || {}; return c.filterStage === "Hot 1-3 Months" && c.filterTag === "" && c.filterTipo === "1" && c.doCalls && c.doSms; }, 20000);
    await tel.waitForFunction(() => document.getElementById("ajLeads").textContent === "Hot 1-3 Months · Sellers" && document.getElementById("ajHace").textContent === "Llama y manda SMS", null, { timeout: 15000 });
    assert.equal(await al.inputValue("#filterStage"), "Hot 1-3 Months");

    // Pestañas: Marki · Resi · Resi 2. Cada Resi en su pestaña con su cuenta (Caro ya estaba respondida: no sale)
    assert.deepEqual(await tel.locator("#tabs button").evaluateAll((b) => b.map((x) => x.dataset.t)), ["marki", "resi", "resi2"]);
    await tel.waitForFunction(() => document.getElementById("badge").textContent === "2" && document.getElementById("badge2").textContent === "1", null, { timeout: 30000 });
    await tel.click('#tabs button[data-t="resi2"]');
    await tel.waitForFunction(() => document.querySelectorAll("#resiLista .caso").length === 1 && /Dani Test/.test(document.getElementById("resiLista").textContent), null, { timeout: 15000 });
    assert.match(await tel.textContent("#sub"), /Texi 2 · cuenta de Mark/);
    await tel.waitForFunction(() => /24 h: \d+ respondieron/.test(document.getElementById("resiInfo").textContent), null, { timeout: 15000 });
    await tel.click('#tabs button[data-t="resi"]');
    await tel.waitForFunction(() => document.querySelectorAll("#resiLista .caso").length === 2, null, { timeout: 15000 });
    const txt = await tel.textContent("#resiLista");
    assert.match(txt, /Ana Test/); assert.match(txt, /Beto Test/); assert.doesNotMatch(txt, /Dani Test/); assert.doesNotMatch(txt, /Caro/);
    assert.match(txt, /Yes, how much is my home worth\?/);
    assert.match(await tel.textContent("#sub"), /Texi y Compri · cuenta de Daniel/);
    const clave = await tel.evaluate(() => localStorage.getItem("markiClave"));
    const visto = JSON.stringify(await (await fetch(`http://127.0.0.1:${PUERTO}/resi`, { headers: { "X-Control": clave } })).json());
    for (const s of ["9495550123", "7145550456", "7145550789", "Fairmeade", "llave-texi"]) assert.ok(!visto.includes(s), "no sale al celular: " + s);
    assert.match(visto, /•••0456/);

    // Contestar a Ana al segundo número, desde el celular → lo manda Resi en la Mac (Lofty falso)
    const ana = tel.locator(".caso", { hasText: "Ana Test" });
    await ana.locator("select.tel").selectOption("1");
    await ana.locator("textarea").fill("Hi {nombre}! Happy to send you a free home value report.");
    await ana.locator("button.mandar").click();
    await esperar(() => amb.lofty.estado.sms.length === 1, 30000);
    const sms = amb.lofty.estado.sms[0];
    assert.equal(sms.phoneNumber, "7145550456"); assert.equal(sms.leadId, 501);
    assert.match(sms.content, /^Hi Ana! Happy/);
    await tel.waitForFunction(() => /✓ Listo: le contesté a Ana Test/.test(document.getElementById("resiAviso").textContent), null, { timeout: 20000 });
    assert.equal((await amb.leer("rsCasos")).rsCasos["501"].estado, "respondido");
    await rs.waitForFunction(() => /Desde el celular/.test(document.body.textContent), null, { timeout: 10000 });

    // Mover la etapa de Beto desde el celular: botón de la etapa sugerida (con confirmación) → la Mac la cambia en Lofty y lo revisa
    const beto = tel.locator(".caso", { hasText: "Beto Test" });
    assert.match(await beto.textContent(), /Etapa en Lofty: Warm/);
    const opciones = await beto.locator("select.mover option").allTextContents();
    assert.ok(opciones.includes("Hot") && opciones.includes("No Active Plans") && opciones.includes("Otra etapa…") && !opciones.includes("Warm"), opciones.join(","));
    await beto.locator("button.sug").click();
    await esperar(() => amb.lofty.estado.cambios.some((x) => x.leadId === "502" && x.body.stage === "Hot"), 30000);
    await tel.waitForFunction(() => /✓ Listo: Beto Test quedó en “Hot”/.test(document.getElementById("resiAviso").textContent), null, { timeout: 20000 });
    const b2 = (await amb.leer("rsCasos")).rsCasos["502"];
    assert.equal(b2.etapa, "Hot"); assert.equal(b2.etapaSugerida, "");
    await esperar(() => amb.lofty.estado.notas.some((n) => /stage moved from "Warm" to "Hot" from the phone/.test(n.content)), 10000);
    await tel.waitForFunction(() => /Etapa en Lofty: Hot/.test(document.getElementById("resiLista").textContent), null, { timeout: 20000 });
    // "Ya lo atendí" en Resi 2 → Dani pasa a Cerrados, sin SMS
    await tel.waitForFunction(() => !/Ana Test/.test(document.getElementById("resiLista").textContent), null, { timeout: 20000 });
    await tel.click('#tabs button[data-t="resi2"]');
    await tel.locator(".caso", { hasText: "Dani Test" }).locator("button.cerrar").click();
    await esperar(async () => (await amb.leer("rcCasos")).rcCasos["1131278502943601"].estado === "descartado", 30000);
    await tel.waitForFunction(() => document.querySelectorAll("#resiLista .caso").length === 0 && document.getElementById("badge2").textContent === "", null, { timeout: 20000 });
    assert.equal(amb.lofty.estado.sms.length, 1, "cerrar no manda nada");

    // Un caso que ya no está por atender: el puente no acepta la orden
    const r = await fetch(`http://127.0.0.1:${PUERTO}/resi/orden`, { method: "POST", headers: { "X-Control": clave, "Content-Type": "application/json" }, body: JSON.stringify({ cuenta: "rs", tipo: "mandar", caso: "503", texto: "hola", tel: 0 }) });
    assert.equal(r.status, 400);
    // Apagar el control → el puerto se cierra
    await al.click("#ctlBtn");
    await al.waitForFunction(() => /Apagado/.test(document.getElementById("ctlTxt").textContent), null, { timeout: 15000 });
    await esperar(async () => fetch(`http://127.0.0.1:${PUERTO}/`).then(() => false, () => true));
    void rc;
    assert.deepEqual(amb.errores, []);
  } finally { await cel.close(); await apagar(puente); await amb.cerrar(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
