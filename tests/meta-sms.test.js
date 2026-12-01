// Meta de envío de SMS: "200 SMS en 4 horas" reparte los envíos parejo y se detiene al cumplirla
const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../meta-sms-core.js");
const CA = (h) => Date.parse("2026-01-15T08:00:00Z") + h * 3600e3; // hora h del 15 de enero en California (enero: UTC-8)
const H = 3600e3;

test("200 SMS en 4 horas → uno cada 72 segundos, y se va ajustando", () => {
  const e = M.nueva({ activa: true, n: 200, duracion: 4, unidad: "horas" }, CA(10));
  assert.equal(e.fin, CA(14));
  const p = M.plan({ estado: e, ahora: CA(10) });
  assert.deepEqual([p.restan, p.ritmoSeg, p.apretado], [200, 72, false]);
  // a la mitad del tiempo con la mitad mandada: mismo ritmo
  assert.equal(M.plan({ estado: { ...e, enviados: 100 }, ahora: CA(12) }).ritmoSeg, 72);
  // atrasado (solo 50 a la mitad): acelera
  const atras = M.plan({ estado: { ...e, enviados: 50 }, ahora: CA(12) });
  assert.equal(atras.ritmoSeg, 48); assert.ok(atras.adelanto < 0);
  // adelantado (150 a la mitad): se espera más
  assert.equal(M.plan({ estado: { ...e, enviados: 150 }, ahora: CA(12) }).ritmoSeg, 144);
});

test("al llegar a la meta se detiene; si se acaba el tiempo, también", () => {
  const e = M.nueva({ activa: true, n: 3, duracion: 1, unidad: "horas" }, CA(10));
  assert.equal(M.plan({ estado: { ...e, enviados: 3 }, ahora: CA(10) + 1000 }).alcanzada, true);
  assert.equal(M.plan({ estado: { ...e, enviados: 1 }, ahora: CA(11) + 1 }).vencida, true);
  assert.equal(M.vigente({ ...e, enviados: 1 }, { activa: true, n: 3, duracion: 1, unidad: "horas" }, CA(10) + 60e3), true);
  assert.equal(M.vigente({ ...e, enviados: 3 }, { activa: true, n: 3, duracion: 1, unidad: "horas" }, CA(10) + 60e3), false, "ya cumplida");
  assert.equal(M.vigente({ ...e, enviados: 1 }, { activa: true, n: 5, duracion: 1, unidad: "horas" }, CA(10) + 60e3), false, "cambió la meta");
});

test("nunca más rápido que el ritmo humano (6 s): avisa cuántos sí alcanzan", () => {
  const p = M.previa({ activa: true, n: 2000, duracion: 1, unidad: "horas" }, CA(10));
  assert.equal(p.ritmoSeg, 6); assert.equal(p.apretado, true); assert.equal(p.noAlcanza, 600);
  for (const a of [0, .5, 1]) assert.ok(M.conAzar(6000, a) >= 6000);
  assert.ok(M.conAzar(72000, 0) < 72000 && M.conAzar(72000, 1) > 72000);
});

test("solo cuenta las horas en que se puede mandar (8:00–21:00 de California)", () => {
  // 4 horas empezando a las 19:00: solo 2 son útiles → va al doble de rápido
  const tarde = M.previa({ activa: true, n: 100, duracion: 4, unidad: "horas" }, CA(19));
  assert.equal(tarde.horasUtiles, 2); assert.equal(tarde.ritmoSeg, 72);
  // con el horario apagado cuentan las 4
  assert.equal(M.previa({ activa: true, n: 100, duracion: 4, unidad: "horas" }, CA(19), { sinHorario: true }).ritmoSeg, 144);
  // 2 días desde las 10:00: 11 h + 13 h + 2 h = 26 horas útiles
  const dias = M.previa({ activa: true, n: 1300, duracion: 2, unidad: "dias" }, CA(10));
  assert.equal(dias.horasUtiles, 26); assert.equal(dias.ritmoSeg, 72);
  // de noche no es horario: el plan lo dice para que el robot espere
  assert.equal(M.plan({ estado: M.nueva({ activa: true, n: 10, duracion: 1, unidad: "dias" }, CA(22)), ahora: CA(22) }).enHorario, false);
});

test("limpia: valores raros no rompen nada", () => {
  assert.equal(M.limpia({ activa: true, n: 0, duracion: 4 }).activa, false);
  assert.equal(M.limpia({ activa: true, n: 50, duracion: 0 }).activa, false);
  assert.deepEqual(M.limpia({ activa: true, n: "200", duracion: "4", unidad: "x" }), { activa: true, n: 200, duracion: 4, unidad: "horas" });
  assert.equal(M.limpia({ activa: true, n: 9e9, duracion: 999, unidad: "dias" }).duracion, 31);
});
