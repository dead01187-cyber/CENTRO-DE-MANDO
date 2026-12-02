// Cemi: continuidad (no para entre grupos), omitir y seguir, nunca reenviar, y detenerse solo por bloqueo general.
// El paso de pantalla ("Send CMA") se sustituye por uno falso: aquí se prueba el motor, no los clics de Lofty.
const test = require("node:test");
const assert = require("node:assert/strict");
const { abrir } = require("./ambiente");

const lead = (leadId, dia, x = {}) => ({ leadId, firstName: "L" + leadId, lastName: "P", stage: "Warm", phones: ["94955501" + String(leadId).slice(-2)], phoneStatuses: [2],
  lastTouch: `2025-12-${String(dia).padStart(2, "0")}T10:00:00GMT`, leadPropertyList: [{ id: leadId, label: "Home", streetAddress: `${leadId} Oak St`, city: "Irvine" }], ...x });
const fin = (p, re = /terminé la lista|DETUVO|detenido por ti/) => p.waitForFunction((s) => new RegExp(s).test(document.getElementById("status").textContent), re.source, { timeout: 90000 });
// envío falso: anota a quién "mandó" y, según el caso, hace que aparezca (o no) el SMS en el historial de Lofty
const falso = (p) => p.evaluate(() => { window.mandados = []; window.Cemi.pausaMs = () => 0;
  window.Cemi.enviar = async (l) => { window.mandados.push(l.leadId); const c = window.casos[l.leadId] || "ok";
    if (c === "cloud") return { estado: "omitido", motivo: "solo aparece Cloud CMA", esperaMs: 0 };
    if (c === "incierto") return { estado: "incierto", motivo: "no vi la confirmación", esperaMs: 0 };
    if (c === "sesion") return { estado: "bloqueo", motivo: "la sesión de Lofty está cerrada" };
    await fetch("https://api.lofty.com/prueba/salio?leadId=" + l.leadId); return { estado: "enviado", esperaMs: 0 }; }; });

test("Cemi: recorre TODA la lista sin parar entre grupos, del Last Touch más viejo al más nuevo; omite y sigue; no repite", async () => {
  const leads = [];
  for (let i = 1; i <= 25; i++) leads.push(lead(800 + i, 26 - i)); // el 825 es el más viejo
  Object.assign(leads[2], { cannotText: true });            // 803: Lofty no deja textear
  Object.assign(leads[4], { leadPropertyList: [] });        // 805: sin domicilio
  const amb = await abrir({ leads, storage: { txKey: "llave", cmConfig: { calibrado: 2 } } });
  // el Lofty falso muestra en el historial los SMS que el envío falso "mandó"
  await amb.ctx.route("https://api.lofty.com/prueba/salio**", (r) => { const id = new URL(r.request().url()).searchParams.get("leadId");
    (amb.lofty.estado.textos[id] = amb.lofty.estado.textos[id] || []).push({ direction: "Outbound", textType: "Manual", textTime: "2026-01-15T18:00:00GMT", textContent: "Hi! click on the link for your home value\nhttps://crm.lofty.com/api/cma/report/url/encrypt?path=abc" }); r.fulfill({ status: 200, body: "{}" }); });
  try {
    const p = await amb.pagina("cm.html");
    await p.evaluate(() => { window.casos = { 810: "cloud", 812: "incierto" }; }); await falso(p);
    await p.click("#buscar"); await p.waitForFunction(() => /25 lead\(s\) en “Warm”/.test(document.getElementById("status").textContent), null, { timeout: 20000 });
    await p.click("#run"); await fin(p);
    const mandados = await p.evaluate(() => window.mandados);
    assert.equal(mandados[0], 825, "empieza por el Last Touch más antiguo"); assert.equal(mandados[mandados.length - 1], 801);
    assert.equal(mandados.length, 23, "pasa por los 25 sin detenerse (2 se omiten antes de abrir Lofty)");
    assert.match(await p.textContent("#status"), /terminé la lista\. En esta corrida: 21 CMA enviados, 3 omitidos, 1 inciertos\. Faltan 0 de 25/);
    const { cmRegistro, svEventos, cerebroContactos } = await amb.leer(["cmRegistro", "svEventos", "cerebroContactos"]);
    assert.match(cmRegistro[803].motivo, /no se le puede textear/); assert.match(cmRegistro[805].motivo, /propiedad con domicilio/); assert.match(cmRegistro[810].motivo, /Cloud CMA/);
    assert.equal(cmRegistro[812].estado, "incierto");
    assert.ok(svEventos.some((e) => /grupo 1 terminado \(20 de 25\)\. Sigo con el siguiente/.test(e.texto)), "anota el grupo en la bitácora y sigue");
    assert.equal(cerebroContactos.filter((c) => c.robot === "Cemi").length, 21);
    // segunda corrida el mismo mes: no repite a los enviados NI al incierto
    await p.evaluate(() => { window.mandados = []; document.getElementById("status").textContent = ""; });
    await p.click("#run"); await fin(p);
    assert.deepEqual(await p.evaluate(() => window.mandados), [], "no repite a nadie: ni enviados, ni el incierto, ni el omitido por la pantalla (se reintenta hasta en 7 días)");
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Cemi: un bloqueo general detiene todo, dice dónde quedó y al retomar no repite; sin calibrar no manda", async () => {
  const leads = [lead(901, 5), lead(902, 4), lead(903, 3), lead(904, 2)];
  const amb = await abrir({ leads, storage: { txKey: "llave", cmConfig: { calibrado: 2 } } });
  await amb.ctx.route("https://api.lofty.com/prueba/salio**", (r) => { const id = new URL(r.request().url()).searchParams.get("leadId");
    (amb.lofty.estado.textos[id] = amb.lofty.estado.textos[id] || []).push({ direction: "Outbound", textType: "Manual", textTime: "2026-01-15T18:00:00GMT", textContent: "Hi! click on the link for your home value\nhttps://crm.lofty.com/api/cma/report/url/encrypt?path=abc" }); r.fulfill({ status: 200, body: "{}" }); });
  try {
    const p = await amb.pagina("cm.html");
    await p.evaluate(() => { window.casos = { 902: "sesion" }; }); await falso(p);
    await p.click("#buscar"); await p.waitForFunction(() => /4 lead\(s\)/.test(document.getElementById("status").textContent), null, { timeout: 20000 });
    await p.click("#run"); await fin(p);
    assert.match(await p.textContent("#status"), /DETUVO por un bloqueo general: la sesión de Lofty está cerrada\. Me quedé en el lead 3 de 4 \(L902 P\).*Faltan 2/);
    assert.deepEqual(await p.evaluate(() => window.mandados), [904, 903, 902]);
    assert.equal((await amb.leer("cmBloqueo")).cmBloqueo.i, 2);
    // se arregla la sesión y se retoma: sigue en el 902, no repite 904 ni 903
    await p.evaluate(() => { window.casos = {}; window.mandados = []; document.getElementById("status").textContent = ""; });
    await p.click("#run"); await fin(p);
    assert.deepEqual(await p.evaluate(() => window.mandados), [902, 901]);
    // sin calibrar: el botón está apagado y el paso real devuelve bloqueo
    const amb2p = await amb.pagina("cm.html");
    await amb.sw.evaluate(() => chrome.storage.local.set({ cmConfig: { calibrado: false } }));
    await amb2p.reload();
    assert.ok(await amb2p.isDisabled("#run")); assert.ok(await amb2p.isVisible("#candado"));
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Cemi: fuera de horario no manda; espera", async () => {
  const amb = await abrir({ leads: [lead(911, 5)], horaCA: "2026-01-15T22:30", storage: { txKey: "llave", cmConfig: { calibrado: 2 } } });
  try {
    const p = await amb.pagina("cm.html"); await p.evaluate(() => { window.casos = {}; }); await falso(p);
    await p.click("#buscar"); await p.waitForFunction(() => /1 lead\(s\)/.test(document.getElementById("status").textContent), null, { timeout: 20000 });
    await p.click("#run");
    await p.waitForFunction(() => /fuera de horario/.test(document.getElementById("status").textContent), null, { timeout: 20000 });
    assert.deepEqual(await p.evaluate(() => window.mandados), []);
    await p.click("#stop");
  } finally { await amb.cerrar(); }
});

test("Cemi: con “Solo Seller” la lista deja fuera a los Buyer, y si cambias el tipo pide armarla otra vez", async () => {
  const leads = [lead(921, 5, { leadTypes: [1] }), lead(922, 4, { leadTypes: [2] }), lead(923, 3, { leadTypes: [1, 2] }), lead(924, 2, { leadTypes: [2] })];
  const amb = await abrir({ leads, storage: { txKey: "llave", cmConfig: { calibrado: 2 } } });
  await amb.ctx.route("https://api.lofty.com/prueba/salio**", (r) => { const id = new URL(r.request().url()).searchParams.get("leadId");
    (amb.lofty.estado.textos[id] = amb.lofty.estado.textos[id] || []).push({ direction: "Outbound", textType: "Manual", textTime: "2026-01-15T18:00:00GMT", textContent: "Hi! click on the link for your home value https://crm.lofty.com/api/cma/report/url/encrypt?path=abc" }); r.fulfill({ status: 200, body: "{}" }); });
  try {
    const p = await amb.pagina("cm.html"); await p.evaluate(() => { window.casos = {}; }); await falso(p);
    await p.selectOption("#tipo", "1"); await p.click("#buscar");
    await p.waitForFunction(() => /2 lead\(s\) Seller en “Warm” \(dejé fuera 2 que no son Seller\)/.test(document.getElementById("status").textContent), null, { timeout: 20000 });
    await p.click("#run"); await fin(p);
    assert.deepEqual(await p.evaluate(() => window.mandados), [923, 921], "solo los Seller (el 923 es Seller y Buyer)");
    await p.selectOption("#tipo", "2");
    await p.waitForFunction(() => /dale “Armar la lista” otra vez/.test(document.getElementById("avance").textContent), null, { timeout: 5000 });
    assert.ok(await p.isDisabled("#run"), "no se puede empezar con una lista armada para otro tipo");
    await p.click("#buscar"); await p.waitForFunction(() => /3 lead\(s\) Buyer/.test(document.getElementById("status").textContent), null, { timeout: 20000 });
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Cemi: no le crea otro CMA a quien ya recibió uno este mes desde Lofty (lo mandara quien lo mandara)", async () => {
  const leads = [lead(931, 5), lead(932, 4)];
  const textos = { 931: [{ direction: "Outbound", textType: "Manual", textTime: "2026-01-08T19:00:00GMT", textContent: "Hi! click on the link for your home value\nhttps://crm.lofty.com/api/cma/report/url/encrypt?path=dan" }] };
  const amb = await abrir({ leads, textos, storage: { txKey: "llave", cmConfig: { calibrado: 2 } } });
  await amb.ctx.route("https://api.lofty.com/prueba/salio**", (r) => { const id = new URL(r.request().url()).searchParams.get("leadId");
    (amb.lofty.estado.textos[id] = amb.lofty.estado.textos[id] || []).push({ direction: "Outbound", textType: "Manual", textTime: "2026-01-15T18:00:00GMT", textContent: "Hi! click on the link for your home value https://crm.lofty.com/api/cma/report/url/encrypt?path=abc" }); r.fulfill({ status: 200, body: "{}" }); });
  try {
    const p = await amb.pagina("cm.html"); await p.evaluate(() => { window.casos = {}; }); await falso(p);
    await p.click("#buscar"); await p.waitForFunction(() => /2 lead\(s\)/.test(document.getElementById("status").textContent), null, { timeout: 20000 });
    await p.click("#run"); await fin(p);
    assert.deepEqual(await p.evaluate(() => window.mandados), [932], "al 931 ya le había llegado un CMA el 8 de enero");
    assert.match(await p.textContent("#status"), /1 CMA enviados, 0 omitidos, 0 inciertos, 1 ya tenían su CMA del mes/);
    const { cmRegistro } = await amb.leer("cmRegistro");
    assert.equal(cmRegistro[931].estado, "enviado"); assert.match(cmRegistro[931].motivo, /ya tenía su CMA/);
    assert.equal(cmRegistro[931].t, Date.parse("2026-01-08T19:00:00Z"), "le vuelve a tocar 30 días después de ESE envío");
  } finally { await amb.cerrar(); }
});
