// Botón "Horario SMS" del Centro de Mando: apagado → los robots mandan a cualquier hora (con confirmación,
// botón en rojo y aviso en la bitácora); prendido → de 8:00 a 21:00 California como siempre.
const test = require("node:test");
const assert = require("node:assert/strict");
const { abrir } = require("./ambiente");

const lead = (leadId, tel) => ({ leadId, firstName: "Lead" + leadId, lastName: "Prueba", stage: "Warm", leadTypes: [1], phones: [tel], phoneStatuses: [2], phoneConsentStates: [],
  leadPropertyList: [{ streetAddress: `${leadId} Oak St`, city: "Irvine", label: "Home" }] });
const PLANTILLA = { txPlantillas: [{ id: "p1", nombre: "Prueba", texto: "Hola {nombre}." }], txConfig: { plantilla: "p1" } };
async function texiMandar(amb) {
  const tx = await amb.pagina("tx.html");
  await tx.fill("#etapa", "Warm"); await tx.click("#buscar");
  await tx.waitForFunction(() => !document.getElementById("buscar").disabled && /encontr|lista|lead/i.test(document.getElementById("status").textContent), null, { timeout: 20000 });
  await tx.click("#mandar"); await tx.click("#si");
  await tx.waitForFunction(() => /^(Listo|Detenido|Me detengo|No pude)/.test(document.getElementById("status").textContent.trim()), null, { timeout: 60000 });
  return (await tx.textContent("#status")).trim();
}

test("Horario SMS: el botón del Mando lo apaga (con confirmación) y Texi manda a las 22:30; al prenderlo vuelve a bloquear", async () => {
  const amb = await abrir({ horaCA: "2026-01-15T22:30", leads: [lead(951, "9495550951")], storage: { txKey: "llave-texi", ...PLANTILLA } });
  try {
    const m = await amb.pagina("mando.html");
    assert.equal((await m.textContent("#b-horario")).trim(), "Horario SMS: 8–21");
    // cancelar la confirmación no cambia nada
    m.once("dialog", (d) => d.dismiss());
    await m.click("#b-horario");
    await m.waitForTimeout(500);
    assert.notEqual(((await amb.leer("smsPolitica")).smsPolitica || {}).sinHorario, true);
    // aceptar → apagado, en rojo y en la bitácora
    m.once("dialog", (d) => { assert.match(d.message(), /TCPA/); d.accept(); });
    await m.click("#b-horario");
    await m.waitForFunction(() => document.getElementById("b-horario").textContent.includes("APAGADO"), null, { timeout: 5000 });
    assert.ok(await m.$eval("#b-horario", (b) => b.classList.contains("horario-apagado")));
    assert.equal((await amb.leer("smsPolitica")).smsPolitica.sinHorario, true);
    const { svEventos = [] } = await amb.leer("svEventos");
    assert.ok(svEventos.some((e) => /Horario de SMS APAGADO/.test(e.texto)));
    // Texi a las 22:30 sí manda
    await texiMandar(amb);
    assert.deepEqual(amb.lofty.estado.sms.map((x) => x.phoneNumber), ["9495550951"]);
    // prender otra vez (sin confirmación) → bloquea
    await m.click("#b-horario");
    await m.waitForFunction(() => document.getElementById("b-horario").textContent === "Horario SMS: 8–21", null, { timeout: 5000 });
    assert.equal((await amb.leer("smsPolitica")).smsPolitica.sinHorario, false);
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});

test("Meta de envío: Texi manda solo los de la meta, repartidos, y se detiene", async () => {
  const leads = [lead(961, "9495550961"), lead(962, "9495550962"), lead(963, "9495550963"), lead(964, "9495550964")];
  const amb = await abrir({ horaCA: "2026-01-15T10:00", leads, storage: { txKey: "llave-texi", ...PLANTILLA } });
  try {
    const tx = await amb.pagina("tx.html");
    await tx.evaluate(() => { window.esperas = []; const real = META_SMS.conAzar; META_SMS.conAzar = (ms) => { window.esperas.push(ms); return 30; }; }); // la prueba no espera los minutos de verdad
    await tx.check("#metaActiva"); await tx.fill("#metaN", "3"); await tx.fill("#metaDur", "2"); await tx.dispatchEvent("#metaDur", "change");
    assert.match(await tx.textContent("#metaTxt"), /Un SMS cada ~40 min/);
    await tx.fill("#etapa", "Warm"); await tx.click("#buscar");
    await tx.waitForFunction(() => !document.getElementById("buscar").disabled && /lead/i.test(document.getElementById("status").textContent), null, { timeout: 20000 });
    await tx.click("#mandar");
    assert.match(await tx.textContent("#confTxt"), /Meta de envío:.*3 SMS.*en 2 hora\(s\).*de los 4 marcados solo salen 3/);
    await tx.click("#si");
    await tx.waitForFunction(() => /^Meta cumplida \(3 SMS\)/.test(document.getElementById("status").textContent.trim()), null, { timeout: 60000 });
    assert.equal(amb.lofty.estado.sms.length, 3, "la meta eran 3 de 4");
    const esperas = await tx.evaluate(() => window.esperas);
    assert.deepEqual(esperas.map((ms) => Math.round(ms / 60e3)), [60, 120], "2 h entre los 2 que faltan = 60 min; luego 120 min para el último (el reloj de la prueba está fijo)");
    assert.equal((await amb.leer("txMetaEstado")).txMetaEstado.enviados, 3);
    assert.equal((await tx.textContent("#metaHechos")).trim(), "3");
    // el cuarto lead sigue en la lista, sin mandar
    const { txLista } = await amb.leer("txLista");
    assert.equal(txLista.find((x) => x.id === "964").estado, "");
    assert.deepEqual(amb.errores, []);
  } finally { await amb.cerrar(); }
});
