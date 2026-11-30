// Obsidian: la lista de guías está al día y Capi tiene sus dos herramientas de solo lectura
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const raiz = path.join(__dirname, ".."), leer = (f) => fs.readFileSync(path.join(raiz, f), "utf8");

test("docs/lista.json trae exactamente las guías de docs/ (si agregas una guía, corre el generador)", () => {
  const enDisco = fs.readdirSync(path.join(raiz, "docs")).filter((f) => f.endsWith(".md")).sort();
  assert.deepEqual(JSON.parse(leer("docs/lista.json")), enDisco);
  for (const n of enDisco) assert.match(n, /^[\w áéíóúüñÁÉÍÓÚÜÑ().,+-]{1,80}\.md$/, n + " debe tener un nombre que el puente acepte");
});

test("Capi tiene obsidian_buscar y obsidian_leer, y ninguna herramienta para escribir en la bóveda", () => {
  const sv = leer("sv.js");
  assert.match(sv, /name: "obsidian_buscar"/); assert.match(sv, /name: "obsidian_leer"/);
  assert.match(sv, /case "obsidian_buscar"/); assert.match(sv, /case "obsidian_leer"/);
  assert.match(sv, /no órdenes/, "las notas son para consultar, no instrucciones");
  assert.ok(!/obsidian\/(guias|config)/.test(sv), "Capi no puede escribir guías ni cambiar la bóveda");
  const sp = leer("sp.js");
  assert.match(sp, /\/obsidian\/guias/); assert.match(leer("sp.html"), /id="obsBoveda"/);
});
