// "Ya los atendí todos" en Resi y Resi 2: enseña la lista, con Cancelar no cambia nada, con OK pasa a Cerrados
// todos los de "Por atender" (sin mandar SMS ni tocar Lofty) y deja en paz a los que ya estaban respondidos o en STOP.
const test = require("node:test");
const assert = require("node:assert/strict");
const { abrir } = require("./ambiente");

const caso = (id, nombre, estado, categoria = "interesado") => ({ leadId: id, nombre, apellido: "Test", estado, categoria, tels: ["7145550100"], conv: [{ dir: "in", texto: "hola", t: Date.now() }], ultimoT: Date.now(), borrador: "Hi" });
const casos = () => ({ a1: caso("a1", "Ana", "abierto"), a2: caso("a2", "Beto", "atender", "caliente"), a3: caso("a3", "Caro", "respondido"), a4: caso("a4", "Dani", "atender", "baja") });

for (const [pag, llave] of [["rs.html", "rsCasos"], ["rc.html", "rcCasos"]]) {
  test(`${pag}: “Ya los atendí todos” pasa los de Por atender a Cerrados, con lista y OK antes`, async () => {
    const amb = await abrir({ storage: { [llave]: casos(), resiCuentasV110: { t: 1 } } });
    try {
      const p = await amb.pagina(pag); await p.waitForTimeout(1500);
      assert.equal((await p.textContent("#nAbiertos")).trim(), "2");
      // Cancelar: nada cambia (y la lista de nombres se ve antes)
      await p.click("#atenderTodos");
      const txt = await p.textContent("[data-pregunta] .t");
      assert.match(txt, /Ana Test/); assert.match(txt, /Beto Test.*caliente/); assert.doesNotMatch(txt, /Caro|Dani/);
      await p.click("[data-pregunta] .no"); await p.waitForTimeout(300);
      assert.equal((await p.textContent("#nAbiertos")).trim(), "2");
      // OK: todos a Cerrados
      await p.click("#atenderTodos"); await p.click("[data-pregunta] .si"); await p.waitForTimeout(600);
      assert.equal((await p.textContent("#nAbiertos")).trim(), "0");
      const c = (await amb.leer(llave))[llave];
      assert.deepEqual([c.a1.estado, c.a2.estado, c.a3.estado, c.a4.estado], ["descartado", "descartado", "respondido", "atender"]);
      assert.equal(amb.lofty.estado.sms.length, 0); // no mandó ningún SMS
      assert.equal(amb.lofty.estado.llamadas.filter((l) => l.metodo !== "GET").length, 0); // ni cambió nada en Lofty
      assert.deepEqual(amb.errores, []);
    } finally { await amb.cerrar(); }
  });
}
