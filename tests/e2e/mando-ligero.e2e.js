// =====================================================================
// Centro de Mando ligero (v1.107.0): los robots que casi siempre están quietos no se cargan al abrir
// (menos RAM) y despiertan solos cuando hace falta: al abrirlos, con una tarea del bus o cuando les llega trabajo.
// =====================================================================
const test = require("node:test");
const assert = require("node:assert/strict");
const { abrir } = require("./ambiente");

const cargado = (m, id) => m.evaluate((id) => !!document.getElementById("f-" + id).getAttribute("src"), id);
async function esperaCargado(m, id, ms = 6000) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) { if (await cargado(m, id)) return true; await m.waitForTimeout(150); }
  return false;
}

test("Mando ligero: duermen al abrir, despiertan al abrirlos, con tarea del bus o cuando llega trabajo; Capi y Zeta siempre despiertos", async () => {
  const amb = await abrir({ storage: { rdConfig: { auto: false }, tiConfig: { auto: false } } });
  try {
    const m = await amb.pagina("mando.html"); await m.waitForTimeout(2500);
    const n = await m.evaluate(() => ({ total: document.querySelectorAll(".marcos iframe").length, cargados: [...document.querySelectorAll(".marcos iframe")].filter((f) => f.getAttribute("src")).length }));
    assert.ok(n.cargados <= n.total - 18, `al abrir se cargaron ${n.cargados} de ${n.total}`);
    for (const id of ["sv", "zb", "ry", "cm", "ac", "bv2"]) assert.ok(await cargado(m, id), `${id} debe estar despierto`);
    for (const id of ["va", "pu", "rd", "ti", "ch", "bv", "lf", "tx"]) assert.equal(await cargado(m, id), false, `${id} debería dormir`);
    // se ve "Dormido" en su tarjeta
    assert.equal((await m.textContent("#e-va .chip")).trim(), "Dormido");

    // 1) abrirlo en el cajón lo despierta y ya trabaja (su robotsito aparece)
    await m.click("#e-va"); assert.ok(await esperaCargado(m, "va"));
    await m.waitForTimeout(1200);
    assert.notEqual((await m.textContent("#e-va .chip")).trim(), "Dormido");

    // 2) una tarea del bus para un robot dormido lo despierta y la termina
    const t = await m.evaluate(() => Tareas.crear("pu", "puntuar", { origen: "jefe" }));
    assert.ok(await esperaCargado(m, "pu"));
    const fin = await m.evaluate((id) => Tareas.esperar(id, 30000), t.id);
    assert.ok(["hecha", "fallida"].includes(fin.estado), JSON.stringify(fin));

    // 3) llegan leads de zBuyer → despiertan Redi y Timi
    await m.evaluate(() => chrome.storage.local.set({ zbLeads: {} }));
    assert.ok(await esperaCargado(m, "rd")); assert.ok(await esperaCargado(m, "ti"));

    // 4) Propi junta domicilios → despierta toda la línea (Chequi, Veri, Owny, Lofti, Wibi)
    await m.evaluate(() => chrome.storage.local.set({ addresses: {} }));
    for (const id of ["ch", "bv", "ow", "lf", "wb"]) assert.ok(await esperaCargado(m, id), id);

    // 5) Capi puede leer una pestaña dormida: la despierta primero
    assert.equal(await cargado(m, "cu"), false);
    const txt = await m.evaluate(() => document.getElementById("f-sv").contentWindow.ejecutar("leer_modulo", { modulo: "cu" }));
    assert.ok(await cargado(m, "cu")); assert.ok(txt && txt.length > 20 && !/No encuentro/.test(txt), txt);

    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Mando ligero: un robot con su modo automático prendido despierta al abrir el Mando", async () => {
  const amb = await abrir({ storage: { tiConfig: { auto: true, activo: true } } });
  try {
    const m = await amb.pagina("mando.html");
    assert.ok(await esperaCargado(m, "ti"));
    assert.equal(await cargado(m, "rd"), false);
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});
