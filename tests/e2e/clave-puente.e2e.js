// La clave del puente se puede volver a pegar aunque el cuadro ya muestre puntitos (antes se ignoraba sin avisar)
const test = require("node:test");
const assert = require("node:assert/strict");
const { abrir } = require("./ambiente");

for (const pag of ["sp.html", "navi.html"]) {
  test(`${pag}: pegar la clave encima de los puntitos guarda la clave nueva`, async () => {
    const amb = await abrir({ storage: { nvToken: "clave-vieja" } });
    try {
      const p = await amb.pagina(pag); await p.waitForTimeout(800);
      assert.match(await p.inputValue("#token"), /^•+$/);
      // como si pegara sin borrar: los puntitos se quedan delante de la clave nueva
      await p.evaluate(() => { const t = document.getElementById("token"); t.value = t.value + "clave-nueva-123"; t.dispatchEvent(new Event("change")); });
      await p.waitForTimeout(300);
      assert.equal((await amb.leer("nvToken")).nvToken, "clave-nueva-123");
      // y al hacer clic en el cuadro se vacía para pegar limpio
      await p.click("#token"); assert.equal(await p.inputValue("#token"), "");
      await p.click("body", { position: { x: 5, y: 5 } }); assert.match(await p.inputValue("#token"), /^•+$/);
      // v1.109.0: pegar con el teclado y luego picar en otro lado no borra la clave (el cambio que llega con los puntitos se ignora)
      await p.fill("#token", "clave-tecleada-9"); await p.dispatchEvent("#token", "change");
      await p.click("body", { position: { x: 5, y: 5 } }); await p.waitForTimeout(400);
      assert.equal((await amb.leer("nvToken")).nvToken, "clave-tecleada-9");
      assert.match(await p.inputValue("#token"), /^•+$/);
    } finally { await amb.cerrar(); }
  });
}
