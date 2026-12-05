// =====================================================================
// App de mi papá en Netlify (v1.118.0), de punta a punta: Marki (extensión real) → puente real → "Netlify" (la función
// real, papa-netlify/logica.mjs, servida en 127.0.0.1 con un almacén en memoria) → celular de papá (otro navegador).
// Lofty falso y precio del caché de Zillow: nada sale a internet.
// =====================================================================
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { chromium } = require("playwright");
const { abrir } = require("./ambiente");
const { apagar } = require("./procesos");

const RAIZ = path.resolve(__dirname, "../..");
const PY = ["python3", "python"].find((p) => spawnSync(p, ["--version"]).status === 0);
const esperar = async (fn, ms = 20000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error("se acabó el tiempo"); await new Promise((r) => setTimeout(r, 250)); } };
const LEAD = { leadId: "1131278502943691", firstName: "Rosa", lastName: "Méndez", stage: "Cold 12 Month +", leadTypes: [1], phones: ["9495550191", "9495550192"], phoneStatuses: [2, 2],
  tags: [{ tagName: "Contact verified" }], leadPropertyList: [{ streetAddress: "91 Oak St", city: "Irvine", state: "CA", zipCode: "92618", label: "Home" }] };

async function netlifyFalso() {
  const { manejar } = await import(path.join(RAIZ, "papa-netlify/logica.mjs"));
  const m = new Map(), store = { get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null), setJSON: async (k, v) => { m.set(k, JSON.stringify(v)); } };
  const nf = { llave: "", m, llamadas: 0 };
  const html = fs.readFileSync(path.join(RAIZ, "papa-netlify/public/index.html"));
  nf.srv = http.createServer(async (req, res) => {
    if (!req.url.startsWith("/api/")) { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return res.end(html); }
    nf.llamadas++;
    const trozos = []; for await (const c of req) trozos.push(c);
    const r = await manejar(new Request("http://x" + req.url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(trozos) }), { store, llave: nf.llave });
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise((ok) => nf.srv.listen(0, "127.0.0.1", ok));
  nf.url = `http://127.0.0.1:${nf.srv.address().port}`;
  return nf;
}

test("App de mi papá en Netlify: la Mac sube, papá se empareja en Netlify y ve nombre, precio y números", { skip: !PY && "no hay python3" }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "papa-netlify-e2e-")), home = path.join(tmp, "navi"); fs.mkdirSync(home);
  const nf = await netlifyFalso();
  const amb = await abrir({ permitir: ["http://127.0.0.1:8765/"], leads: [LEAD], storage: { loftyKey: "llave", txKey: "llave", alCfg: { apiKey: "llave-marki", doCalls: false, doSms: false } } });
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ extension_id: amb.id, cdp_url: "http://127.0.0.1:9", llavero: "archivo" }));
  const puente = spawn(PY, [path.join(RAIZ, "puente", "puente.py")], { env: { ...process.env, NAVI_HOME: home, NAVI_SIN_LOG: "1", NAVI_CONTROL_PUERTO: "8796", NAVI_PAPA_PUERTO: "8797" }, stdio: "ignore" });
  const cel = await chromium.launch();
  try {
    const token = await esperar(() => { try { return fs.readFileSync(path.join(home, "token"), "utf8").trim(); } catch (e) { return ""; } });
    await esperar(async () => (await fetch("http://127.0.0.1:8765/salud", { headers: { "X-Navi-Token": token } }).catch(() => ({}))).status === 200);
    await amb.sw.evaluate((t) => chrome.storage.local.set({ nvToken: t }), token);
    const al = await amb.pagina("al.html");
    await al.evaluate((l) => chrome.storage.local.set({ alZillow: { [leadAddress(l).toLowerCase().replace(/\s+/g, " ").trim()]: { zest: 1250000, renta: 4800, t: Date.now() } } }), LEAD);
    await al.waitForFunction(() => /Apagado/.test(document.getElementById("papTxt").textContent), null, { timeout: 15000 });
    await al.click("#papBtn");
    await al.waitForFunction(() => /^\d{3} \d{3}$/.test(document.getElementById("papCodigo").textContent), null, { timeout: 15000 });

    // dirección mala: se avisa
    await al.fill("#papNube", "http://no-sirve.com"); await al.click("#papNubeGuardar");
    await al.waitForFunction(() => /no sirve/.test(document.getElementById("papNubeTxt").textContent), null, { timeout: 10000 });
    // la buena; Netlify todavía no tiene la llave → avisa que falta PAPA_LLAVE
    await al.fill("#papNube", nf.url); await al.click("#papNubeGuardar");
    await al.waitForFunction(() => /PAPA_LLAVE/.test(document.getElementById("papNubeTxt").textContent) && /⚠/.test(document.getElementById("papNubeTxt").textContent), null, { timeout: 15000 });
    assert.equal(await al.textContent("#papUrl"), nf.url, "a tu papá se le da la dirección de Netlify");
    // "Copiar llave para Netlify" y pegarla en Netlify (aquí: el puente la da por 127.0.0.1 con el token)
    nf.llave = (await (await fetch("http://127.0.0.1:8765/papa/nube/llave", { method: "POST", headers: { "X-Navi-Token": token, "Content-Type": "application/json" }, body: "{}" })).json()).llave;
    assert.ok(nf.llave.length >= 32);
    await al.click("#papNubeProbar");
    await al.waitForFunction(() => /✓ Netlify recibe/.test(document.getElementById("papNubeTxt").textContent), null, { timeout: 15000 });
    const codigo = (await al.textContent("#papCodigo")).replace(/\D/g, "");

    // papá abre Netlify (no la WiFi), se empareja
    const tel = await (await cel.newContext({ viewport: { width: 390, height: 780 } })).newPage();
    await tel.goto(nf.url + "/");
    await tel.fill("#cod", codigo); await tel.click("#conectar");
    await tel.waitForFunction(() => !document.getElementById("ver").hidden, null, { timeout: 15000 });
    await al.waitForFunction(() => /^—$|^$/.test(document.getElementById("papCodigo").textContent) || /ya se usó/.test(document.getElementById("papSeg").textContent), null, { timeout: 40000 });

    await al.click("#start");
    await tel.waitForFunction(() => /Rosa Méndez/.test(document.body.textContent) && /1,250,000/.test(document.body.textContent), null, { timeout: 30000 });
    const txt = await tel.textContent("body");
    assert.match(txt, /\(949\) 555-0191/); assert.match(txt, /\(949\) 555-0192/); assert.match(txt, /91 Oak St/);
    assert.ok(!nf.m.get("estado").includes(nf.llave), "Netlify no guarda la llave de la Mac");
    await tel.screenshot({ path: path.join(tmp, "n.png") });
    if (process.env.PAPA_NETLIFY_CAPTURA) fs.copyFileSync(path.join(tmp, "n.png"), process.env.PAPA_NETLIFY_CAPTURA);

    // Apagar en la Mac → Netlify borra la llamada
    await al.click("#stop").catch(() => {});
    await al.click("#papBtn");
    await al.waitForFunction(() => /Apagado/.test(document.getElementById("papTxt").textContent), null, { timeout: 15000 });
    await tel.waitForFunction(() => /no está trabajando/.test(document.getElementById("sub").textContent), null, { timeout: 15000 });
    assert.ok(!nf.m.get("estado").includes("Rosa"), "al apagar, Netlify ya no tiene al lead");
    assert.equal(amb.lofty.estado.sms.length, 0);
    assert.deepEqual(amb.errores, []);
  } finally { await cel.close(); await apagar(puente); await amb.cerrar(); nf.srv.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
