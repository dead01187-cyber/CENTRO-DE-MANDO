// =====================================================================
// Regresión de punta a punta (Fase 6). Corre la extensión de verdad en un
// Chromium aislado, contra un Lofty FALSO y con reloj fijo. Nada sale a
// internet y no se manda ningún SMS real.   node --test tests/e2e/
// =====================================================================
const test = require("node:test");
const assert = require("node:assert/strict");
const { abrir } = require("./ambiente");

const lead = (leadId, tel, extra = {}) => ({ leadId, firstName: "Lead" + leadId, lastName: "Prueba", stage: "Warm", leadTypes: [1], phones: [tel], phoneStatuses: [2], phoneConsentStates: [], leadPropertyList: [{ streetAddress: `${leadId} Oak St`, city: "Irvine" }], ...extra });
const LEADS = [
  lead(101, "9493728811"),                                        // sí se le puede mandar
  lead(102, "9493728822", { phoneConsentStates: ["Do Not Text"] }), // opt-out en Lofty
  lead(103, "9493728833"),                                        // baja permanente local
  lead(104, "2125551234"),                                        // no es de California
];
const PLANTILLA = { txPlantillas: [{ id: "p1", nombre: "Prueba", texto: "Hola {nombre}, prueba." }], txConfig: { plantilla: "p1" } };
const BAJA_103 = { smsBajas: { tels: { "9493728833": { t: 1, motivo: "baja", fuente: "Resi" } }, leads: {} } };

async function texiMandar(amb, pagina = "tx.html") {
  const tx = await amb.pagina(pagina);
  await tx.fill("#etapa", "Warm"); await tx.click("#buscar");
  await tx.waitForFunction(() => !document.getElementById("buscar").disabled && /encontr|lista|lead/i.test(document.getElementById("status").textContent), null, { timeout: 20000 });
  await tx.click("#mandar"); await tx.click("#si");
  await tx.waitForFunction(() => /^(Listo|Detenido|Me detengo|No pude)/.test(document.getElementById("status").textContent.trim()), null, { timeout: 60000 });
  return (await tx.textContent("#status")).trim();
}

test("Texi: solo le manda al que se puede (opt-out, baja permanente y fuera de CA se saltan) y queda registrado", async () => {
  const amb = await abrir({ leads: LEADS, storage: { txKey: "llave-falsa", ...PLANTILLA, ...BAJA_103 }, horaCA: "2026-01-15T10:00" });
  try {
    const fin = await texiMandar(amb);
    assert.deepEqual(amb.lofty.estado.sms.map((s) => s.phoneNumber), ["9493728811"], fin);
    const { smsRegistro = [] } = await amb.leer("smsRegistro");
    assert.ok(smsRegistro.some((e) => e.estado === "enviado" && e.tel === "9493728811"));
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Texi: si Lofty falla al revisar el opt-out, NO manda (falla cerrada)", async () => {
  const amb = await abrir({ leads: LEADS.slice(0, 1), fallar: { "GET /leads/101": { status: 500 } }, storage: { txKey: "llave-falsa", ...PLANTILLA }, horaCA: "2026-01-15T10:00" });
  try {
    const fin = await texiMandar(amb);
    assert.equal(amb.lofty.estado.sms.length, 0);
    const { txLista = [] } = await amb.leer("txLista");
    const x = txLista.find((l) => l.id === "101");
    assert.ok(x, "el lead 101 debe estar en la lista: " + fin);
    assert.equal(x.estado, "error"); assert.match(x.detalle, /no pude revisar/);
  } finally { await amb.cerrar(); }
});

test("Texi: fuera de horario (22:30 en California) no manda nada y se detiene", async () => {
  const amb = await abrir({ leads: LEADS.slice(0, 1), storage: { txKey: "llave-falsa", ...PLANTILLA }, horaCA: "2026-01-15T22:30" });
  try {
    const fin = await texiMandar(amb);
    assert.equal(amb.lofty.estado.sms.length, 0, fin);
    const { smsRegistro = [] } = await amb.leer("smsRegistro");
    assert.ok(smsRegistro.some((e) => e.estado === "bloqueado" && /horario/.test(e.motivo)));
  } finally { await amb.cerrar(); }
});

const LOTE = { lote: [{ owner: "Ana Ruiz", address: "1 Oak St, Irvine, CA 92618", phones: [{ num: "(949) 372-8811" }, { num: "(800) 372-8811" }, { num: "(949) 372-8844", dnc: true }] }] };

test("Lofti: no sube solo por defecto; al subir con tu OK quita el 800 (Vali) y el DNC", async () => {
  const amb = await abrir({ storage: { loftyKey: "llave-falsa", ...LOTE } });
  try {
    const lf = await amb.pagina("lofty.html");
    await lf.waitForTimeout(4000);
    assert.equal(amb.lofty.estado.creados.length, 0, "no debe subir nada sin tu OK");
    await lf.click("#send"); await lf.waitForSelector("#go", { timeout: 10000 }); await lf.click("#go");
    await lf.waitForFunction(() => /Enviados a Lofty/.test(document.getElementById("smsg").textContent), null, { timeout: 20000 });
    assert.equal(amb.lofty.estado.creados.length, 1);
    assert.deepEqual(amb.lofty.estado.creados[0].phones, ["+19493728811"]);
  } finally { await amb.cerrar(); }
});

test("Lofti: con subida automática, un lead que Lofty rechaza NO se reenvía en bucle", async () => {
  const amb = await abrir({ fallar: { "POST /leads": { status: 400, mensaje: "dato inválido" } }, storage: { loftyKey: "llave-falsa", loftyAuto: true, ...LOTE } });
  try {
    await amb.pagina("lofty.html");
    await new Promise((r) => setTimeout(r, 12000)); // antes: un POST nuevo cada ~2 s
    const posts = amb.lofty.estado.llamadas.filter((l) => l.metodo === "POST" && l.ruta === "/leads").length;
    assert.equal(posts, 1, `hubo ${posts} intentos`);
  } finally { await amb.cerrar(); }
});

test("Marki: con SMS prendidos pide confirmación; al cancelar no hace nada", async () => {
  const amb = await abrir({ leads: LEADS.slice(0, 1).map((l) => ({ ...l, stage: "Cold 12 Month +", tags: [{ tagName: "Contact verified" }] })), storage: { alCfg: { apiKey: "llave-falsa", doSms: true } } });
  try {
    const al = await amb.pagina("al.html");
    await al.waitForTimeout(1000); await al.click("#start");
    await al.waitForSelector("[data-pregunta]", { timeout: 10000 });
    await al.click("[data-pregunta] .no"); await al.waitForTimeout(1500);
    assert.equal(amb.lofty.estado.sms.length, 0); assert.equal(amb.lofty.estado.cambios.length, 0);
  } finally { await amb.cerrar(); }
});

test("Capi: subir a Lofty deja una tarea que solo el jefe aprueba; si la rechaza, no sube", async () => {
  const amb = await abrir({ storage: { loftyKey: "llave-falsa", loftyListos: 3 } });
  try {
    const sv = await amb.pagina("sv.html"); await sv.waitForTimeout(1200);
    assert.match(await sv.evaluate(() => ejecutar("subir_leads", {})), /aprobación del jefe/);
    await sv.waitForSelector("#chat .aviso button", { timeout: 10000 }); // tarjeta Aprobar / Rechazar
    await sv.evaluate(() => [...document.querySelectorAll("#chat .aviso button")].find((b) => b.textContent === "Rechazar").click());
    await sv.waitForTimeout(800);
    const t = (await sv.evaluate(() => Tareas.listar())).find((x) => x.robot === "lf");
    assert.equal(t.estado, "rechazada"); assert.equal(amb.lofty.estado.creados.length, 0);
  } finally { await amb.cerrar(); }
});

test("Lofti por el bus: aprobada por el jefe, sube (sin volver a preguntar) y quita el 800 y el DNC", async () => {
  const amb = await abrir({ storage: { loftyKey: "llave-falsa", ...LOTE } });
  try {
    const sv = await amb.pagina("sv.html"); await amb.pagina("lofty.html"); await sv.waitForTimeout(3000);
    const t = await sv.evaluate(() => Tareas.crear("lf", "subir", { origen: "capi" }));
    assert.equal(t.estado, "aprobacion");
    await sv.evaluate((id) => Tareas.aprobar(id), t.id);
    const fin = await sv.evaluate((id) => Tareas.esperar(id, 30000), t.id);
    assert.equal(fin.estado, "hecha", fin.error);
    assert.equal(amb.lofty.estado.creados.length, 1); assert.deepEqual(amb.lofty.estado.creados[0].phones, ["+19493728811"]);
  } finally { await amb.cerrar(); }
});

test("Bus: una tarea pedida con la página cerrada se hace sola al abrirla", async () => {
  const amb = await abrir({ storage: { loftyKey: "llave-falsa" } });
  try {
    const sv = await amb.pagina("sv.html"); await sv.waitForTimeout(800);
    const t = await sv.evaluate(() => Tareas.crear("ch", "revisar"));
    assert.equal(t.estado, "pendiente");
    await amb.pagina("ch.html");
    const fin = await sv.evaluate((id) => Tareas.esperar(id, 30000), t.id);
    assert.equal(fin.estado, "hecha");
  } finally { await amb.cerrar(); }
});

test("Tablero: pasar a la etapa 1 (con confirmación) apaga a los que escriben, gastan o contactan", async () => {
  const amb = await abrir({});
  try {
    const tb = await amb.pagina("tablero.html"); await tb.waitForTimeout(2000);
    await tb.click("#etapas button >> nth=0"); // etapa 1
    await tb.waitForSelector("[data-pregunta]"); await tb.click("[data-pregunta] .si"); await tb.waitForTimeout(800);
    const { robotsApagados = {} } = await amb.leer("robotsApagados");
    for (const id of ["tx", "rs", "al", "ti", "lf", "ac", "li", "bv", "wb3"]) assert.equal(robotsApagados[id], true, id);
    for (const id of ["ch", "cu", "qa", "pw"]) assert.ok(!robotsApagados[id], id);
    assert.ok(!robotsApagados.sv);
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Misión por el bus: pide Propi → Veri → espera tu OK, y al pausar cancela lo que pidió", async () => {
  const amb = await abrir({ storage: { loftyKey: "llave-falsa", chActivo: true } });
  try {
    const sv = await amb.pagina("sv.html"); await sv.waitForTimeout(1200);
    await sv.evaluate(() => ejecutar("iniciar_mision", { zona: "Irvine", meta: 2 }));
    await sv.waitForTimeout(5000);
    let ts = await sv.evaluate(() => Tareas.listar());
    const pw = ts.find((t) => t.robot === "pw" && t.accion === "buscar");
    assert.ok(pw, "pidió a Propi"); assert.equal(pw.entrada.zona, "Irvine"); assert.equal(pw.entrada.paginas, 1);
    assert.ok(ts.some((t) => t.robot === "ow" && t.accion === "leer"), "pidió a Owny leer en vivo");
    // Simular que Propi terminó y dejó 3 domicilios que Chequi ya aprobó
    await amb.sw.evaluate(async (id) => {
      await BUS.reclamar("pw", "simulado"); await BUS.terminar(id, "simulado", { ok: true, resultado: "Listo: recorrí 1 página" });
      const a = (s) => ({ street: s, city: "Irvine", zip: "92618", state: "CA", lofty: "no", via: "bv", found: Date.now() });
      await chrome.storage.local.set({ addresses: { k1: a("1 Oak St"), k2: a("2 Oak St"), k3: a("3 Oak St") } });
    }, pw.id);
    await sv.waitForTimeout(7000);
    ts = await sv.evaluate(() => Tareas.listar());
    const bv = ts.find((t) => t.robot === "bv" && t.accion === "ciclo");
    assert.ok(bv && bv.estado === "pendiente", "pidió a Veri un ciclo");
    // Llegar a la meta sin subida automática → espera el OK del jefe
    await amb.sw.evaluate(() => chrome.storage.local.set({ loftyListos: 2 }));
    await sv.waitForTimeout(5000);
    assert.equal((await amb.leer("mision")).mision.estado, "esperando_ok");
    ts = await sv.evaluate(() => Tareas.listar());
    assert.equal(ts.find((t) => t.id === bv.id).estado, "cancelada", "al llegar a la meta se cancela el ciclo de Veri");
    assert.equal(amb.lofty.estado.creados.length, 0, "no sube nada sin tu OK");
    // Seguir y pausar: cancela lo que pidió la misión
    await sv.evaluate(() => ejecutar("cambiar_meta", { meta: 50 })); await sv.waitForTimeout(5000);
    await sv.evaluate(() => ejecutar("pausar_mision", {}));
    await sv.waitForTimeout(1000);
    ts = await sv.evaluate(() => Tareas.listar({ vivas: true }));
    assert.ok(!ts.some((t) => ["pw", "bv"].includes(t.robot) && /misión/.test(t.origen)), JSON.stringify(ts.map((t) => [t.robot, t.estado])));
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Tablero: rechazar una aprobación desde la pantalla", async () => {
  const amb = await abrir({});
  try {
    await amb.sw.evaluate(() => BUS.crear({ robot: "li", accion: "limpiar", origen: "capi" }));
    const tb = await amb.pagina("tablero.html"); await tb.waitForTimeout(2500);
    await tb.click("#aprob button:has-text('Rechazar')"); await tb.waitForTimeout(800);
    assert.equal((await amb.sw.evaluate(() => BUS.listar())).find((t) => t.robot === "li").estado, "rechazada");
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Fondo propio: subir una imagen la pone de fondo, sigue al recargar y al borrarla regresa el de siempre", async () => {
  const amb = await abrir({});
  try {
    const m = await amb.pagina("mando.html"); await m.waitForTimeout(1500);
    const fondo = () => m.evaluate(() => getComputedStyle(document.querySelector(".rejilla")).backgroundImage);
    assert.match(await fondo(), /fondo-mando\.jpg/);
    // una imagen PNG chiquita hecha en el momento (azul)
    const png = Buffer.from(await m.evaluate(async () => {
      const c = new OffscreenCanvas(64, 40); const g = c.getContext("2d"); g.fillStyle = "#2563eb"; g.fillRect(0, 0, 64, 40);
      return [...new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer())];
    }));
    await m.click("#b-fondo");
    assert.equal(await m.isVisible("#fondoPanel"), true);
    await m.setInputFiles("#fondoArchivo", { name: "mi-fondo.png", mimeType: "image/png", buffer: png });
    await m.waitForFunction(() => document.querySelectorAll("#fondoLista .fondo-mini").length === 2, null, { timeout: 10000 });
    assert.match(await fondo(), /blob:/);
    const { mandoFondo } = await amb.leer("mandoFondo"); assert.ok(mandoFondo);
    // un texto que no es imagen se rechaza con aviso
    await m.setInputFiles("#fondoArchivo", { name: "notas.txt", mimeType: "text/plain", buffer: Buffer.from("hola") });
    await m.waitForFunction(() => /no es una imagen/.test(document.getElementById("fondoAviso").textContent));
    // oscurecer
    await m.fill("#fondoVelo", "50"); await m.dispatchEvent("#fondoVelo", "input"); await m.waitForTimeout(300);
    assert.equal((await amb.leer("mandoFondoVelo")).mandoFondoVelo, 0.5);
    // sigue al recargar
    await m.reload(); await m.waitForTimeout(1500);
    assert.match(await fondo(), /blob:/);
    // borrar → regresa el de siempre
    await m.click("#b-fondo");
    m.once("dialog", (d) => d.accept());
    await m.hover("#fondoLista .fondo-mini:nth-child(2)");
    await m.click("#fondoLista .fondo-mini:nth-child(2) .fondo-quitar");
    await m.waitForFunction(() => document.querySelectorAll("#fondoLista .fondo-mini").length === 1);
    assert.match(await fondo(), /fondo-mando\.jpg/);
    assert.equal((await amb.leer("mandoFondo")).mandoFondo, "");
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Sonidos relajantes: solo abrir agente y SMS; suenan sin saturar, el botón los prende y el volumen se guarda", async () => {
  const amb = await abrir({});
  try {
    const m = await amb.pagina("mando.html"); await m.waitForTimeout(1500);
    const picos = await m.evaluate(async () => {
      const out = {};
      for (const n of Sonidos.NOMBRES) {
        const c = new OfflineAudioContext(2, 44100 * 3, 44100); Sonidos.renderizar(c, n);
        const d = (await c.startRendering()).getChannelData(0); let p = 0; for (const x of d) p = Math.max(p, Math.abs(x)); out[n] = p;
      }
      return out;
    });
    assert.deepEqual(Object.keys(picos).sort(), ["abrir", "sms"]);
    for (const [n, p] of Object.entries(picos)) { assert.ok(p > 0.02, `${n} casi no suena (${p})`); assert.ok(p < 0.9, `${n} satura (${p})`); }
    assert.equal(await m.isVisible("#volSonido"), false);
    await m.click("#b-sonido");
    assert.equal((await m.textContent("#b-sonido")).trim(), "Sonido: sí");
    assert.equal(await m.isVisible("#volSonido"), true);
    assert.equal(await m.evaluate(() => Sonidos.activo), true);
    await m.fill("#volSonido", "30"); await m.dispatchEvent("#volSonido", "input"); await m.waitForTimeout(200);
    assert.equal((await amb.leer("mandoVolumen")).mandoVolumen, 0.3);
    await m.evaluate(() => { for (const n of Sonidos.NOMBRES) Sonidos.tocar(n); });
    await m.click("#b-sonido");
    assert.equal(await m.evaluate(() => Sonidos.activo), false);
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Datos: descargar respaldo, importar solo llaves y restaurar todo (con respaldo previo y confirmación)", async () => {
  const fs = require("fs"), os = require("os"), path = require("path");
  const amb = await abrir({ storage: { loftyKey: "vieja", mandoFondoVelo: 0.4, txPlantillas: [{ id: "a", nombre: "Mía" }] } });
  try {
    const m = await amb.pagina("mando.html"); await m.waitForTimeout(1200);
    await m.click("#b-datos"); assert.equal(await m.isVisible("#datosPanel"), true);
    // 1) descargar
    const [d1] = await Promise.all([m.waitForEvent("download"), m.click("#datosBajar")]);
    const r1 = JSON.parse(fs.readFileSync(await d1.path(), "utf8"));
    assert.equal(r1.storage.loftyKey, "vieja"); assert.match(d1.suggestedFilename(), /^respaldo-geo-farming-/);
    // un respaldo "viejo" con otras llaves y otros datos
    const arch = path.join(os.tmpdir(), "resp-prueba.json");
    fs.writeFileSync(arch, JSON.stringify({ creado: "2026-11-01T10:00:00Z", version: "1.70.0", storage: { loftyKey: "L2", txKey: "T2", svKey: "S2", alCfg: { apiKey: "M2", otro: 1 }, txPlantillas: [{ id: "b", nombre: "Del respaldo" }] }, localStorage: {} }));
    // 2) importar solo llaves: las plantillas actuales se quedan
    const [fc] = await Promise.all([m.waitForEvent("filechooser"), m.click("#datosLlaves")]);
    await fc.setFiles(arch);
    await m.waitForFunction(() => /Llaves importadas/.test(document.getElementById("datosAviso").textContent));
    const st = await amb.leer(["loftyKey", "txKey", "svKey", "alCfg", "txPlantillas"]);
    assert.equal(st.loftyKey, "L2"); assert.equal(st.txKey, "T2"); assert.equal(st.svKey, "S2"); assert.equal(st.alCfg.apiKey, "M2");
    assert.equal(st.alCfg.otro, undefined); assert.equal(st.txPlantillas[0].nombre, "Mía");
    // 3) restaurar: si no escribe RESTAURAR, no pasa nada
    m.once("dialog", (dg) => dg.accept("no")); const [fc2] = await Promise.all([m.waitForEvent("filechooser"), m.click("#datosRestaurar")]); await fc2.setFiles(arch);
    await m.waitForFunction(() => /No se restauró/.test(document.getElementById("datosAviso").textContent));
    assert.equal((await amb.leer("txPlantillas")).txPlantillas[0].nombre, "Mía");
    // con RESTAURAR: primero baja "antes-de-restaurar" y luego reemplaza todo
    m.once("dialog", (dg) => dg.accept("RESTAURAR"));
    const [fc3] = await Promise.all([m.waitForEvent("filechooser"), m.click("#datosRestaurar")]);
    const [d2] = await Promise.all([m.waitForEvent("download"), fc3.setFiles(arch)]);
    assert.match(d2.suggestedFilename(), /^antes-de-restaurar-/);
    assert.equal(JSON.parse(fs.readFileSync(await d2.path(), "utf8")).storage.txPlantillas[0].nombre, "Mía");
    await m.waitForTimeout(800);
    const fin = await amb.leer(null);
    assert.equal(fin.txPlantillas[0].nombre, "Del respaldo"); assert.equal(fin.mandoFondoVelo, undefined); assert.equal(fin.loftyKey, "L2");
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Datos: importa llaves también de un volcado directo o de datos dentro de otra sección; si no, dice qué trae", async () => {
  const fs = require("fs"), os = require("os"), path = require("path");
  const amb = await abrir({});
  try {
    const m = await amb.pagina("mando.html"); await m.waitForTimeout(1000);
    const probar = async (contenido) => {
      const arch = path.join(os.tmpdir(), "resp-" + Math.random().toString(36).slice(2) + ".json"); fs.writeFileSync(arch, JSON.stringify(contenido));
      if (!(await m.isVisible("#datosPanel"))) await m.click("#b-datos");
      await m.evaluate(() => { document.getElementById("datosAviso").textContent = ""; });
      const [fc] = await Promise.all([m.waitForEvent("filechooser"), m.click("#datosLlaves")]); await fc.setFiles(arch);
      await m.waitForFunction(() => document.getElementById("datosAviso").textContent.length > 0);
      return m.textContent("#datosAviso");
    };
    assert.match(await probar({ loftyKey: "D1", addresses: [] }), /Llaves importadas: Lofty/);
    assert.equal((await amb.leer("loftyKey")).loftyKey, "D1");
    assert.match(await probar({ fecha: "x", data: { svKey: "D2", tareas: {} } }), /Llaves importadas: Claude/);
    assert.equal((await amb.leer("svKey")).svKey, "D2");
    const t = await probar({ hola: 1, otra: [1, 2] });
    assert.match(t, /No reconozco.*Trae: hola, otra/);
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Apariencia: el control de vidrio cambia la intensidad al instante, en 0 quita el desenfoque y se guarda; el lienzo no se redibuja en reposo", async () => {
  const amb = await abrir({});
  try {
    const m = await amb.pagina("mando.html"); await m.waitForTimeout(2500);
    const blur = () => m.evaluate(() => getComputedStyle(document.querySelector(".arbol .estacion")).backdropFilter);
    // v1.124.0: de fábrica el vidrio viene apagado para ahorrar memoria.
    assert.equal(await blur(), "none");
    assert.equal(await m.evaluate(() => document.body.classList.contains("sin-vidrio")), true);
    await m.click("#b-fondo");
    await m.fill("#vidrioNivel", "45"); await m.dispatchEvent("#vidrioNivel", "input"); await m.waitForTimeout(400);
    assert.match(await blur(), /blur/);
    await m.fill("#vidrioNivel", "0"); await m.dispatchEvent("#vidrioNivel", "input"); await m.waitForTimeout(400);
    assert.equal(await blur(), "none");
    assert.equal(await m.evaluate(() => document.body.classList.contains("sin-vidrio")), true);
    assert.equal((await amb.leer("mandoVidrioNivel")).mandoVidrioNivel, 0);
    await m.fill("#vidrioNivel", "100"); await m.dispatchEvent("#vidrioNivel", "input"); await m.waitForTimeout(400);
    assert.match(await blur(), /blur\(26px\)/);
    await m.reload(); await m.waitForTimeout(2000);
    assert.match(await blur(), /blur\(26px\)/);
    const redibujos = await m.evaluate(async () => { let c = 0; const f = window.dibujarLazos; window.dibujarLazos = (t) => { c++; f(t); }; await new Promise((r) => setTimeout(r, 1500)); window.dibujarLazos = f; return c; });
    assert.ok(redibujos <= 2, `se redibujó ${redibujos} veces en reposo`);
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Compri: solo manda a leads Buyer, con la misma llave de Texi; y no repite el mismo día un número que ya recibió de Texi", async () => {
  const LEADS_C = [
    lead(201, "9495550201", { leadTypes: [2] }),          // Buyer: sí
    lead(202, "9495550202"),                              // Seller: no (es de Texi)
    lead(203, "9495550203", { leadTypes: [2, 1] }),       // Buyer y Seller: Texi le manda primero; Compri lo salta hoy
    lead(204, "9495550204", { leadTypes: [5] }),          // Renter: no
  ];
  const amb = await abrir({ leads: LEADS_C, storage: { txKey: "llave-falsa", ...PLANTILLA, cbPlantillas: [{ id: "c1", nombre: "Compradores", texto: "Hi {nombre}, buyer test." }], cbConfig: { plantilla: "c1" } }, horaCA: "2026-01-15T10:00" });
  try {
    const finTexi = await texiMandar(amb, "tx.html");
    assert.deepEqual(amb.lofty.estado.sms.map((x) => x.phoneNumber).sort(), ["9495550202", "9495550203"], finTexi);
    const finCompri = await texiMandar(amb, "cb.html");
    const deCompri = amb.lofty.estado.sms.slice(2).map((x) => x.phoneNumber);
    assert.deepEqual(deCompri, ["9495550201"], finCompri);
    assert.ok(amb.lofty.estado.sms.slice(2).every((x) => /buyer test/.test(x.content)));
    const st = await amb.leer(["cbLista", "cbHoy", "txHoy", "smsRegistro"]);
    assert.equal(st.cbHoy.n, 1); assert.equal(st.txHoy.n, 2);
    const salto = st.cbLista.find((x) => x.id === "203");
    assert.equal(salto.estado, "saltado"); assert.match(salto.detalle, /Cerebro: ya recibió un SMS hace \d+ min \(Texi\); máximo 1 cada 24 h/); // Fase Anna 1: lo frena el Cerebro
    assert.ok(st.smsRegistro.some((e) => e.fuente === "Compri" && e.estado === "enviado" && e.tel === "9495550201"));
    assert.ok(!st.cbLista.some((x) => x.id === "202" || x.id === "204"), "Seller y Renter no entran en la lista de Compri");
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Resi y Resi 2 (v1.110.0): Resi atiende Texi y Compri (Buyers con sus preguntas) con su cuenta; Resi 2 usa la cuenta de Texi 2; los casos viejos de Compri pasan a Resi", async () => {
  const ahora = Date.now();
  const caso = (id, nombre) => ({ leadId: id, nombre, apellido: "Prueba", estado: "abierto", categoria: "interesado", t: ahora - 3600e3, ultimoT: ahora - 3600e3, tels: [] });
  const amb = await abrir({
    leads: [lead(301, "9495550301", { leadTypes: [2] }), lead(302, "9495550302"), lead(303, "9495550303", { leadTypes: [2, 1] })],
    storage: { txKey: "llave-texi", t2Key: "llave-texi2", rsConfig: { auto: false }, rcConfig: { auto: false },
      rsCasos: { "302": caso("302", "Vendedor") },
      rcCasos: { "301": caso("301", "Comprador"), "303": caso("303", "Ambos") }, rcNoEscribir: { "303": { t: ahora, motivo: "baja" } }, // de antes: Resi 2 = Compri
      cbEnviados: { "303": { t: ahora - 7200e3 } }, txEnviados: { "303": { t: ahora - 9000e3 } } },
    horaCA: "2026-01-15T10:00" });
  try {
    const rs = await amb.pagina("rs.html"); await rs.waitForTimeout(1500);
    // los casos de Compri pasaron a Resi (una sola vez) y Resi 2 quedó limpio para la cuenta de Texi 2
    let st = await amb.leer(["rsCasos", "rcCasos", "rsNoEscribir", "rcNoEscribir", "resiCuentasV110"]);
    assert.deepEqual(Object.keys(st.rsCasos).sort(), ["301", "302", "303"]);
    assert.equal(st.rsCasos["301"].tipo, "buyer");
    assert.deepEqual(st.rcCasos, {}); assert.deepEqual(st.rcNoEscribir, {}); assert.ok(st.rsNoEscribir["303"], "las bajas se quedan con su cuenta");
    assert.equal(st.resiCuentasV110.pasados, 2);
    // v1.111.0: Resi (cuenta de Daniel) se presenta como Daniel
    assert.equal((await amb.leer("rsConfig")).rsConfig.nombre, "Daniel"); assert.equal(await rs.inputValue("#nombre"), "Daniel");
    await rs.click("#run");
    await rs.waitForFunction(() => !document.getElementById("run").disabled, null, { timeout: 30000 });
    await rs.waitForTimeout(800);
    st = await amb.leer(["rsCasos", "rcCasos", "smsDueno"]);
    assert.deepEqual(Object.keys(st.rsCasos).sort(), ["301", "302", "303"], "Resi se queda con Sellers y Buyers");
    assert.equal(st.smsDueno["301"], "cb"); assert.equal(st.smsDueno["302"], "tx");
    assert.match(await rs.textContent("body"), /Comprador Prueba/);
    assert.ok(amb.lofty.estado.llamadas.length && amb.lofty.estado.llamadas.every((l) => l.llave === "llave-texi"), "Resi solo usa la cuenta de Texi y Compri");
    // Resi 2: lee con la llave de Texi 2
    amb.lofty.estado.llamadas.length = 0;
    const rc = await amb.pagina("rc.html"); await rc.waitForTimeout(1200);
    await rc.click("#run");
    await rc.waitForFunction(() => !document.getElementById("run").disabled, null, { timeout: 30000 });
    assert.ok(amb.lofty.estado.llamadas.length, "Resi 2 sí revisó");
    assert.ok(amb.lofty.estado.llamadas.every((l) => l.llave === "llave-texi2"), "Resi 2 solo usa la cuenta de Texi 2");
    assert.match(await rc.textContent("body"), /Respuestas de Texi 2|Texi 2/);
    assert.equal(await rc.inputValue("#nombre"), "Mark", "Resi 2 (cuenta de Mark) se presenta como Mark");
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Texi 2: usa su propia llave (otra cuenta), solo Seller, y salta un teléfono que ya recibió hoy de Texi", async () => {
  const LEADS_2 = [lead(401, "9495550401"), lead(402, "9495550402", { leadTypes: [2] }), lead(403, "9495550403")];
  const hoyCA = Date.parse("2026-01-15T17:30:00Z"); // 9:30 am en California, el mismo día del reloj de la prueba
  const amb = await abrir({ leads: LEADS_2, horaCA: "2026-01-15T10:00",
    storage: { t2Key: "llave-de-la-otra-cuenta", t2Plantillas: [{ id: "p1", nombre: "Prueba", texto: "Hola {nombre}, Texi 2." }], t2Config: { plantilla: "p1" },
      smsRegistro: [{ t: hoyCA, fuente: "Texi", tel: "9495550403", estado: "enviado" }] } }); // sin txKey: Texi 2 no la necesita
  try {
    const fin = await texiMandar(amb, "t2.html");
    assert.deepEqual(amb.lofty.estado.sms.map((x) => x.phoneNumber), ["9495550401"], fin);
    const st = await amb.leer(["t2Lista", "t2Hoy", "smsRegistro", "txHoy"]);
    assert.equal(st.t2Hoy.n, 1); assert.equal(st.txHoy, undefined);
    assert.ok(!st.t2Lista.some((x) => x.id === "402"), "el Buyer no entra");
    assert.match(st.t2Lista.find((x) => x.id === "403").detalle, /ya recibió un SMS hoy/);
    assert.ok(st.smsRegistro.some((e) => e.fuente === "Texi 2" && e.estado === "enviado" && e.tel === "9495550401"));
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Marki: el filtro 'Tipo de lead' trabaja solo Buyer o solo Seller (pasando página si hace falta)", async () => {
  // 130 Sellers primero (más de una página de Lofty) y 2 Buyers al final, todos en la misma etapa
  const muchos = Array.from({ length: 130 }, (_, i) => lead(500 + i, "94955" + String(10000 + i)));
  const LEADS_M = [...muchos, lead(701, "9495550701", { leadTypes: [2] }), lead(702, "9495550702", { leadTypes: [1, 2] })];
  const amb = await abrir({ leads: LEADS_M, storage: { alCfg: { apiKey: "llave-marki", filterStage: "Warm", filterTag: "", filterTipo: "2", fase1: true } } });
  try {
    const p = await amb.pagina("al.html"); await p.waitForTimeout(1500);
    assert.equal(await p.inputValue("#filterTipo"), "2");
    const buyers = await p.evaluate(async () => (await fetchMatchingLeads(10)).leads.map((l) => l.leadId));
    assert.deepEqual(buyers, [701, 702]);
    await p.selectOption("#filterTipo", "1"); await p.evaluate(() => saveCfg());
    const sellers = await p.evaluate(async () => (await fetchMatchingLeads(200)).leads.length);
    assert.equal(sellers, 131); // los 130 Sellers + el que es Buyer y Seller
    await p.selectOption("#filterTipo", ""); await p.evaluate(() => saveCfg());
    assert.equal(await p.evaluate(async () => (await fetchMatchingLeads(1)).leads[0].leadId), 500);
    assert.equal((await amb.leer("alCfg")).alCfg.filterTipo, "");
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Cuenta de Mark (v1.113.0): Texi 2 manda con la llave de Mark, el cliente contesta en esa cuenta y Resi 2 lo recibe; Resi (Daniel) no lo ve", async () => {
  const gmt = (t) => new Date(t).toISOString();
  const amb = await abrir({ leads: [lead(801, "9495550801"), lead(802, "9495550802")], horaCA: "2026-01-15T10:00",
    cuentas: { "llave-mark": ["801"], "llave-daniel": ["802"] }, // dos cuentas de Lofty separadas
    storage: { txKey: "llave-daniel", t2Key: "llave-mark", t2Plantillas: [{ id: "p1", nombre: "Prueba", texto: "Hi {nombre}, it's Mark." }], t2Config: { plantilla: "p1" },
      rsConfig: { auto: false }, rcConfig: { auto: false }, resiCuentasV110: { t: 1 } } });
  try {
    // 1) Texi 2 manda con la cuenta de Mark: solo ve (y le escribe) al lead de Mark
    const fin = await texiMandar(amb, "t2.html");
    assert.deepEqual(amb.lofty.estado.sms.map((x) => x.phoneNumber), ["9495550801"], fin);
    assert.ok(amb.lofty.estado.llamadas.filter((l) => /sms\/send/.test(l.ruta)).every((l) => l.llave === "llave-mark"), "el SMS sale de la cuenta de Mark");
    // 2) Los clientes contestan: uno en la cuenta de Mark, otro en la de Daniel
    const ahora = Date.now();
    amb.lofty.estado.textos["801"] = [{ id: 1, direction: "Outbound", textType: "Manual", textTime: gmt(ahora - 3600e3), textContent: "Hi Lead801, it's Mark." },
      { id: 2, direction: "Inbound", textTime: gmt(ahora - 60e3), textContent: "Yes, I'm thinking about selling. What's it worth?" }];
    amb.lofty.estado.textos["802"] = [{ id: 3, direction: "Inbound", textTime: gmt(ahora - 120e3), textContent: "Who is this?" }];
    // 3) Resi 2 revisa con la llave de Mark y recibe la respuesta
    amb.lofty.estado.llamadas.length = 0;
    const rc = await amb.pagina("rc.html"); await rc.waitForTimeout(1200);
    await rc.click("#run");
    await rc.waitForFunction(() => !document.getElementById("run").disabled, null, { timeout: 30000 });
    const { rcCasos = {} } = await amb.leer("rcCasos");
    assert.deepEqual(Object.keys(rcCasos), ["801"], "Resi 2 recibe solo lo de la cuenta de Mark");
    assert.match(rcCasos["801"].ultimo, /thinking about selling/);
    assert.ok(rcCasos["801"].texi, "sabe que fue respuesta a un SMS de Texi 2");
    // "Probar cuenta": cuántos entraron con la llave de Mark y qué tiene Resi 2 de ellos
    await rc.click("#probar");
    await rc.waitForFunction(() => /entraron de 1 cliente\(s\)/.test(document.getElementById("status").textContent), null, { timeout: 15000 });
    assert.match(await rc.textContent("#status"), /Llave de Texi 2.*1 entraron de 1 cliente\(s\)\. Resi 2 tiene 1 de ellos/);
    assert.ok(amb.lofty.estado.llamadas.length && amb.lofty.estado.llamadas.every((l) => l.llave === "llave-mark"), "Resi 2 solo usa la cuenta de Mark: " + JSON.stringify(amb.lofty.estado.llamadas.filter((l) => l.llave !== "llave-mark").map((l) => [l.metodo, l.ruta, l.llave])));
    // 4) Resi (cuenta de Daniel) ve lo suyo y no lo de Mark
    const rs = await amb.pagina("rs.html"); await rs.waitForTimeout(1200);
    await rs.click("#run");
    await rs.waitForFunction(() => !document.getElementById("run").disabled, null, { timeout: 30000 });
    const { rsCasos = {} } = await amb.leer("rsCasos");
    assert.ok(rsCasos["802"] && !rsCasos["801"], Object.keys(rsCasos).join(","));
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Resi 2 plan B (v1.114.0): si Lofty no da la lista de entrantes, revisa también a los que textéo Marki con la llave de Mark", async () => {
  const gmt = (t) => new Date(t).toISOString(), ahora = Date.now();
  const amb = await abrir({ leads: [lead(811, "9495550811")], horaCA: "2026-01-15T10:00", fallar: { "GET /communication/agent": { status: 500 } },
    textos: { "811": [{ id: 9, direction: "Outbound", textTime: gmt(ahora - 3600e3), textContent: "Hi, this is Mark w/RRE." }, { id: 10, direction: "Inbound", textTime: gmt(ahora - 60e3), textContent: "Yes, call me please" }] },
    storage: { t2Key: "llave-mark", alCfg: { apiKey: "llave-mark", fase1: true }, rcConfig: { auto: false }, resiCuentasV110: { t: 1 },
      smsRegistro: [{ t: ahora - 3600e3, fuente: "Marki", leadId: 811, tel: "9495550811", estado: "enviado" }] } });
  try {
    const rc = await amb.pagina("rc.html"); await rc.waitForTimeout(1200);
    await rc.click("#run");
    await rc.waitForFunction(() => !document.getElementById("run").disabled, null, { timeout: 30000 });
    const { rcCasos = {} } = await amb.leer("rcCasos");
    assert.ok(rcCasos["811"], "encontró la respuesta al SMS de Marki"); assert.match(rcCasos["811"].ultimo, /call me/);
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});
