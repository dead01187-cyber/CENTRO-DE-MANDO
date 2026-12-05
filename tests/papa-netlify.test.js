// App de mi papá en Netlify (v1.118.0): el buzón (papa-netlify/logica.mjs) con un almacén en memoria.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");

const LLAVE = "x".repeat(40);
const LEAD = { nombre: "Rosa Méndez", domicilio: "81 Oak St, Irvine", precio: 1250000, renta: 4800, tels: ["(949) 555-0181", "9495550182", "12"], marcando: "9495550182", estado: "Llamando", apiKey: "secreto" };
function memoria() { const m = new Map(); return { m, get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null), setJSON: async (k, v) => { m.set(k, JSON.stringify(v)); } }; }
async function preparar() {
  const { manejar, limpiarLlamada } = await import(path.join(__dirname, "../papa-netlify/logica.mjs"));
  const store = memoria(), reloj = { t: 1e12 };
  const pedir = async (metodo, ruta, cuerpo, cab = {}, llave = LLAVE) => {
    const r = await manejar(new Request("https://papa.netlify.app" + ruta, { method: metodo, headers: { "Content-Type": "application/json", ...cab }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) }), { store, llave, ahora: () => reloj.t });
    return [r.status, await r.json()];
  };
  const subir = (d, k = LLAVE) => pedir("POST", "/api/subir", { activo: true, gen: 1, codigo: "123456", codigo_id: 77, codigo_seg: 600, llamada: LEAD, ...d }, { "X-Subir": k });
  return { pedir, subir, store, reloj, limpiarLlamada };
}

test("Netlify: solo la Mac sube (con PAPA_LLAVE) y sin llave configurada no funciona", async () => {
  const { pedir, subir } = await preparar();
  assert.equal((await subir({}, "mala"))[0], 401);
  assert.equal((await subir({}, ""))[0], 401);
  assert.equal((await pedir("POST", "/api/subir", {}, { "X-Subir": "" }, ""))[0], 503, "sin PAPA_LLAVE en Netlify");
  assert.equal((await pedir("POST", "/api/subir", {}, { "X-Subir": "corta" }, "corta"))[0], 503, "llave muy corta");
  assert.deepEqual((await subir({}))[1], { ok: true, viendo: false, codigo_usado: 0 });
});

test("Netlify: el código sirve una vez, la llave ve la llamada limpia, y la Mac sabe que ya se usó", async () => {
  const { pedir, subir } = await preparar();
  await subir({});
  assert.equal((await pedir("GET", "/api/llamada"))[0], 401);
  assert.equal((await pedir("POST", "/api/emparejar", { codigo: "000000" }))[1].clave, "");
  const clave = (await pedir("POST", "/api/emparejar", { codigo: "123456" }))[1].clave;
  assert.ok(clave && clave.length > 20);
  assert.equal((await pedir("POST", "/api/emparejar", { codigo: "123456" }))[1].clave, "", "un solo uso");
  // la Mac vuelve a mandar el mismo código: no revive
  const r = await subir({});
  assert.equal(r[1].codigo_usado, 77); assert.equal(r[1].viendo, true);
  assert.equal((await pedir("POST", "/api/emparejar", { codigo: "123456" }))[1].clave, "");
  const [c, j] = await pedir("GET", "/api/llamada", undefined, { "X-Papa": clave });
  assert.equal(c, 200); assert.equal(j.conectado, true);
  assert.equal(j.llamada.nombre, "Rosa Méndez"); assert.deepEqual(j.llamada.tels, ["9495550181", "9495550182"]); assert.equal(j.llamada.marcando, "9495550182");
  assert.equal(j.llamada.precio, 1250000); assert.equal(j.llamada.apiKey, undefined);
});

test("Netlify: 5 códigos mal cancelan el código; el código vence", async () => {
  const { pedir, subir, reloj } = await preparar();
  await subir({});
  for (let i = 0; i < 5; i++) await pedir("POST", "/api/emparejar", { codigo: "99999" + i });
  assert.equal((await pedir("POST", "/api/emparejar", { codigo: "123456" }))[1].clave, "");
  await subir({ codigo: "654321", codigo_id: 78 });
  reloj.t += 601e3;
  assert.equal((await pedir("POST", "/api/emparejar", { codigo: "654321" }))[1].clave, "", "venció");
});

test("Netlify: si la Mac deja de mandar, apaga o desconecta, el celular ya no ve nada", async () => {
  const { pedir, subir, reloj, store } = await preparar();
  await subir({});
  const clave = (await pedir("POST", "/api/emparejar", { codigo: "123456" }))[1].clave;
  reloj.t += 61e3;
  assert.deepEqual((await pedir("GET", "/api/llamada", undefined, { "X-Papa": clave }))[1], { conectado: false, llamada: {} });
  await subir({});
  assert.equal((await pedir("GET", "/api/llamada", undefined, { "X-Papa": clave }))[1].conectado, true);
  await subir({ activo: false });
  assert.deepEqual((await pedir("GET", "/api/llamada", undefined, { "X-Papa": clave }))[1], { conectado: false, llamada: {} });
  assert.ok(!store.m.get("estado").includes("Rosa"), "al apagar se borra");
  await subir({ gen: 2 });
  assert.equal((await pedir("GET", "/api/llamada", undefined, { "X-Papa": clave }))[0], 401, "Desconectar borra los celulares");
  assert.ok(!store.m.get("estado").includes(clave), "solo se guarda la huella de la llave");
});

test("Netlify: nada más existe, y cuerpos raros o grandes se rechazan", async () => {
  const { pedir, subir } = await preparar();
  assert.equal((await pedir("GET", "/api/subir"))[0], 405);
  assert.equal((await pedir("GET", "/api/orden"))[0], 404);
  assert.equal((await pedir("POST", "/api/emparejar", "x".repeat(7000)))[0], 413);
  assert.equal((await pedir("POST", "/api/emparejar", [1, 2]))[0], 400);
  assert.equal((await subir({ llamada: { nombre: "<b>x</b>".repeat(50), tels: Array(30).fill("9495550100") } }))[0], 200);
});

test("Netlify: la página publicada está al día con la del puente y la llave no está en el repo", () => {
  const raiz = path.join(__dirname, "..");
  const html = fs.readFileSync(path.join(raiz, "papa-netlify/public/index.html"), "utf8");
  assert.match(html, /const API="\/api",CADA=3000;/);
  const { execFileSync } = require("node:child_process");
  const py = ["python3", "python"].find((p) => { try { execFileSync(p, ["--version"]); return true; } catch (e) { return false; } });
  if (py) assert.equal(execFileSync(py, ["-c", "import sys;sys.path.insert(0,'papa-netlify');import importlib.util as u;s=u.spec_from_file_location('h','papa-netlify/hacer-pagina.py');m=u.module_from_spec(s);s.loader.exec_module(m);sys.stdout.write(m.pagina())"], { cwd: raiz, encoding: "utf8" }), html, "corre: python3 papa-netlify/hacer-pagina.py");
  for (const f of ["netlify.toml", "logica.mjs", "netlify/functions/papa.mjs"]) assert.doesNotMatch(fs.readFileSync(path.join(raiz, "papa-netlify", f), "utf8"), /PAPA_LLAVE\s*=\s*["'][^"']/);
});
