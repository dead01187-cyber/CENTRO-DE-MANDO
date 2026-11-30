// Paquete mensual de SMS por cuenta de Lofty (Texi 30,000 · Texi 2 10,000)
const test = require("node:test");
const assert = require("node:assert/strict");
const mem = {}; let ahora = Date.parse("2026-11-15T18:00:00Z");
globalThis.chrome = { storage: { local: { get: async (k) => Object.fromEntries([].concat(k).map((x) => [x, mem[x]]).filter(([, v]) => v !== undefined)), set: async (o) => { Object.assign(mem, JSON.parse(JSON.stringify(o))); } } } };
const RealDate = Date; globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [ahora])); } static now() { return ahora; } };
require("../politica-sms.js"); const SMS = globalThis.SMS;

test("límites por defecto: la cuenta de Texi 30,000 y la de Texi 2 10,000", async () => {
  assert.deepEqual([(await SMS.cuota("tx")).limite, (await SMS.cuota("t2")).limite], [30000, 10000]);
  assert.equal((await SMS.cuota("tx")).quedan, 30000);
});

test("cada SMS mandado se cuenta en la cuenta correcta (Texi 2 aparte; todo lo demás en la de Texi) y por tramos de 160", async () => {
  assert.equal(SMS.segmentos("Hola"), 1); assert.equal(SMS.segmentos("a".repeat(160)), 1); assert.equal(SMS.segmentos("a".repeat(161)), 2); assert.equal(SMS.segmentos("a".repeat(307)), 3);
  assert.equal(SMS.segmentos("ñ" + "a".repeat(100)), 1); assert.equal(SMS.segmentos("😀" + "a".repeat(80)), 2, "con emoji el tramo es de 70");
  await SMS.anotar({ fuente: "Texi", estado: "enviado", tel: "9495550100", texto: "Hola" });
  await SMS.anotar({ fuente: "Compri", estado: "enviado", tel: "9495550101", texto: "a".repeat(200) });
  await SMS.anotar({ fuente: "Texi 2", estado: "enviado", tel: "9495550102", texto: "Hola" });
  await SMS.anotar({ fuente: "Texi", estado: "bloqueado", tel: "9495550103", motivo: "x" });
  assert.equal((await SMS.cuota("tx")).usados, 3, "1 de Texi + 2 tramos de Compri; el bloqueado no cuenta");
  assert.equal((await SMS.cuota("t2")).usados, 1);
  assert.equal((await SMS.cuota("tx")).quedan, 29997);
});

test("al llegar al límite puedeMandar dice que no (solo esa cuenta); con el freno apagado sí deja", async () => {
  await SMS.ponerCuota("t2", { usados: 10000 });
  const no = await SMS.puedeMandar({ tel: "9495550100", leadId: 1, cuenta: "t2", fuente: "Texi 2" });
  assert.equal(no.ok, false); assert.equal(no.tope, true); assert.match(no.motivo, /Texi 2 ya usó sus 10,000 SMS de este mes/);
  assert.equal((await SMS.puedeMandar({ tel: "9495550100", leadId: 1, cuenta: "tx", fuente: "Texi" })).ok, true, "la cuenta de Texi sigue con saldo");
  await SMS.ponerCuota("t2", { detener: false });
  assert.equal((await SMS.puedeMandar({ tel: "9495550100", leadId: 1, cuenta: "t2", fuente: "Texi 2" })).ok, true);
  await SMS.ponerCuota("t2", { detener: true });
});

test("“Ajustar” iguala con lo que diga Lofty, y el día 1 la cuenta empieza en cero", async () => {
  const q = await SMS.ponerCuota("tx", { usados: 24500, limite: 30000 });
  assert.deepEqual([q.usados, q.quedan, q.pct], [24500, 5500, 82]);
  ahora = Date.parse("2026-12-01T18:00:00Z"); // mes nuevo
  assert.equal((await SMS.cuota("tx")).usados, 0); assert.equal((await SMS.cuota("t2")).usados, 0);
  await SMS.contar("tx", "Hola");
  assert.deepEqual([(await SMS.cuota("tx")).usados, (await SMS.cuota("tx")).limite, (await SMS.cuota("t2")).limite], [1, 30000, 10000], "los límites se conservan");
});
