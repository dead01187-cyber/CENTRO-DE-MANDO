// v1.120.0: Rayo siempre se presenta como Mark (SMS y correo), aunque lo guardado diga Dan o Daniel
const test = require("node:test");
const assert = require("node:assert");
const { abrir } = require("./ambiente");

test("Rayo cambia Dan/Daniel por Mark en sus textos guardados y en lo que falta mandar", async () => {
  const a = await abrir({ storage: {
    ryConfig: { activo: false, smsSeller: "Hi {nombre}, this is Dan with Rubio Real Estate. Reply STOP to opt out.", smsBuyer: "Hi {nombre}, this is Daniel with Rubio Real Estate.",
      emailAsunto: "Your home in {ciudad}", emailCuerpo: "Hi {nombre},\n\nI'm Dan with Rubio Real Estate.\n\nBest,\nDan\nRubio Real Estate" },
    ryTarjetas: {
      1: { leadId: 1, nombre: "Dan", tels: ["9495551234"], estado: "por aprobar", sms: "Hi Dan, this is Dan with Rubio Real Estate.", emailCuerpo: "Hi Dan,\n\nBest,\nDan\nRubio Real Estate" },
      2: { leadId: 2, nombre: "Rosemary", tels: ["7605551234"], estado: "hecho", sms: "Hi Rosemary, this is Dan with Rubio Real Estate." },
    } } });
  try {
    const ry = await a.pagina("ry.html");
    await ry.waitForFunction(() => /Mark/.test(document.getElementById("smsSeller").value));
    const { ryConfig, ryTarjetas } = await a.leer(["ryConfig", "ryTarjetas"]);
    assert.equal(ryConfig.smsSeller, "Hi {nombre}, this is Mark with The Irvine Realtors. Reply STOP to opt out.");
    assert.equal(ryConfig.smsBuyer, "Hi {nombre}, this is Mark with The Irvine Realtors.");
    assert.equal(ryConfig.emailCuerpo, "Hi {nombre},\n\nI'm Mark with The Irvine Realtors.\n\nBest,\nMark\nThe Irvine Realtors");
    assert.equal(ryTarjetas[1].sms, "Hi Dan, this is Mark with The Irvine Realtors.", "el nombre del lead (Dan) no se toca");
    assert.equal(ryTarjetas[1].emailCuerpo, "Hi Dan,\n\nBest,\nMark\nThe Irvine Realtors");
    assert.equal(ryTarjetas[2].sms, "Hi Rosemary, this is Dan with Rubio Real Estate.", "lo ya mandado queda como fue");
    // Si alguien vuelve a escribir Dan y guarda, se queda Mark
    await ry.evaluate(() => { const e = document.getElementById("smsSeller"); e.value = "Hi {nombre}, this is Dan from RRE."; e.dispatchEvent(new Event("change")); }); // el campo está dentro de una sección cerrada
    await ry.waitForTimeout(400);
    assert.equal((await a.leer("ryConfig")).ryConfig.smsSeller, "Hi {nombre}, this is Mark from RRE.");
    assert.deepStrictEqual(a.errores, []);
  } finally { await a.cerrar(); }
});
