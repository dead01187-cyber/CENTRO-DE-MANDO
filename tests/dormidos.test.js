// Robots dormidos del Centro de Mando (v1.107.0): quién despierta y cuándo
const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../dormidos.js");
const orden = (a) => [...a].sort();

test("Capi, Zeta, Rayo, Cemi y los que corren solos nunca duermen", () => {
  for (const m of ["sv", "zb", "ry", "cm", "ac", "bv2", "ow2", "pw", "cp", "rs", "rc", "al", "qa", "nv", "sp", "tb"]) assert.ok(!D.DORMIBLES.includes(m), m);
});

test("llegan leads de zBuyer → despiertan Redi y Timi", () => {
  assert.deepEqual(orden(D.porLlaves(["zbLeads"])), ["rd", "ti"]);
});

test("Propi junta domicilios → despierta toda la línea (y la de HECM, que lee los mismos domicilios)", () => {
  assert.deepEqual(orden(D.porLlaves(["addresses"])), orden([...D.GRUPOS.geo, ...D.GRUPOS.hecm]));
  assert.deepEqual(orden(D.porLlaves(["hrCasos"])), orden(D.GRUPOS.hecm));
  assert.deepEqual(orden(D.porLlaves(["bvPendientes_hr"])), orden([...D.GRUPOS.geo, ...D.GRUPOS.hecm]));
});

test("cambios que no les tocan no despiertan a nadie", () => {
  assert.deepEqual(D.porLlaves(["mandoCam", "smsCuota", "rbEstado_tx", "tabActiva"]), []);
});

test("una tarea viva del bus despierta al robot (y a su línea); las terminadas no", () => {
  const t = { a: { robot: "va", estado: "pendiente" }, b: { robot: "ow", estado: "aprobacion" }, c: { robot: "tx", estado: "hecha" }, d: { robot: "sv", estado: "corriendo" } };
  assert.deepEqual(orden(D.porTareas(t)), orden(["va", ...D.GRUPOS.geo]));
});

test("al abrir el Mando: despierta a los que quedaron trabajando, a los automáticos y a los que tienen tarea", () => {
  const ahora = Date.parse("2026-01-15T18:00:00Z");
  const st = {
    tareas: { x: { robot: "an", estado: "pendiente" } },
    rbEstado_tx: { estado: "trabajando", t: ahora - 3600e3 },
    rbEstado_ml: { estado: "trabajando", t: ahora - 5 * 3600e3 }, // hace mucho: no
    rbEstado_rm: { estado: "feliz", t: ahora - 60e3 },             // ya terminó: no
    tiConfig: { auto: true }, rdConfig: { auto: false },
  };
  assert.deepEqual(orden(D.alIniciar(st, ahora)), ["an", "ti", "tx"]);
  assert.deepEqual(D.alIniciar({}, ahora), []);
});

// ---------- v1.122.0 ----------
test("Prope, Heri, Limpi y Radar duermen salvo con su automático prendido", () => {
  for (const m of ["pr", "hr", "li", "ra"]) assert.ok(D.DORMIBLES.includes(m), m);
  assert.deepEqual(D.alIniciar({}), []);
  assert.deepEqual(orden(D.alIniciar({ prConfig: { auto: true }, hrConfig: { auto: false }, liConfig: { auto: true }, radarCfg: { auto: true } })), ["li", "pr", "ra"]);
  assert.deepEqual(D.porLlaves(["prPideHeri"]), ["hr"], "Prope le deja casos a Heri: despierta");
});

test("vuelve a dormir tras 20 min sin hacer nada; si trabaja, tiene tarea, está abierto o es automático, no", () => {
  const AHORA = 10 * 3600e3, viejo = AHORA - 30 * 60e3, reciente = AHORA - 5 * 60e3;
  const base = { cargados: ["tx", "pr", "va"], ahora: AHORA, avisado: { tx: viejo, pr: viejo, va: viejo } };
  assert.deepEqual(orden(D.paraDormir({ ...base, st: {} })), ["pr", "tx", "va"]);
  assert.deepEqual(D.paraDormir({ ...base, st: {}, avisado: { tx: reciente, pr: viejo, va: viejo } }).includes("tx"), false, "lo despertaron hace poco");
  assert.ok(!D.paraDormir({ ...base, st: { rbEstado_tx: { estado: "trabajando", t: viejo } } }).includes("tx"), "trabajando");
  assert.ok(!D.paraDormir({ ...base, st: { rbEstado_tx: { estado: "idle", t: reciente } } }).includes("tx"), "cambió de estado hace poco");
  assert.ok(!D.paraDormir({ ...base, st: { tareas: { a: { robot: "va", estado: "aprobacion" } } } }).includes("va"), "tarea esperando OK");
  assert.ok(!D.paraDormir({ ...base, st: {}, abierto: "pr" }).includes("pr"), "abierto en el cajón");
  assert.ok(!D.paraDormir({ ...base, st: { prConfig: { auto: true } } }).includes("pr"), "automático");
  assert.ok(!D.paraDormir({ ...base, cargados: ["sv", "ry"], st: {} }).length, "los que nunca duermen no se tocan");
});

test("una línea duerme junta: si uno de la línea trabaja, nadie de la línea duerme", () => {
  const AHORA = 10 * 3600e3, viejo = AHORA - 30 * 60e3;
  const cargados = [...D.GRUPOS.geo], avisado = Object.fromEntries(cargados.map((m) => [m, viejo]));
  assert.deepEqual(orden(D.paraDormir({ cargados, avisado, ahora: AHORA, st: {} })), orden(D.GRUPOS.geo));
  assert.deepEqual(D.paraDormir({ cargados, avisado, ahora: AHORA, st: { rbEstado_ow: { estado: "trabajando", t: viejo } } }), []);
});
