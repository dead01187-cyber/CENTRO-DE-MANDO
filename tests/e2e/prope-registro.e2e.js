// Prope con el registro del condado (v1.119.0): las páginas de Prope y Heri cargan sin errores y ya no piden Properant
const test = require("node:test");
const assert = require("node:assert");
const { abrir } = require("./ambiente");

test("Prope y Heri cargan con el registro del condado (sin Properant)", async () => {
  const a = await abrir({ storage: { prCasos: { "oc:SMITH-JOHN": { id: "oc:SMITH-JOHN", fuente: "registro", dueno: "SMITH JOHN A", hecm: true, activo: true, fallecido: true,
    etapa: "Notice of Default", avisoMdy: "11/20/2026", nodRec: "2026000100001 (11/20/2026)", motivo: "hipoteca inversa sin pagar", senalesEn: ["LETTERS REP 06/10/2026"], herederos: ["SMITH ROBERT"] } },
    prResumen: { fuente: "registro", avisos: 4, duenos: 3, revisados: 3, hecm: 1 } } });
  try {
    const pr = await a.pagina("pr.html");
    await pr.waitForFunction(() => document.querySelector("#lista b"));
    assert.strictEqual(await pr.textContent("#run"), "Buscar en el registro");
    assert.strictEqual(await pr.inputValue("#dias"), "30");
    assert.match(await pr.textContent("#lista"), /SMITH JOHN A[\s\S]*sucesión/);
    assert.strictEqual(await pr.textContent("#nTotal"), "4");
    assert.strictEqual(await pr.evaluate(() => typeof window.RegOC.clasificar), "function");
    assert.doesNotMatch(await pr.title(), /Properant/);
    const hr = await a.pagina("hr.html");
    await hr.waitForTimeout(800);
    assert.strictEqual(await hr.evaluate(() => typeof window.hrTrabajar), "function");
    assert.deepStrictEqual(a.errores, []);
  } finally { await a.cerrar(); }
});
