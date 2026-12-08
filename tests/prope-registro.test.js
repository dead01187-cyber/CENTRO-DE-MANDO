// Prope con el registro del condado (v1.119.0): registro-oc.js (núcleo compartido con Heri) y pr.js con un registro falso
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const raiz = path.join(__dirname, "..");
const leer = (f) => fs.readFileSync(path.join(raiz, f), "utf8");

// ---------- Registro falso (lo que devolvería la página del Clerk-Recorder) ----------
const fila = (doc, ty, dt, gr, ge = []) => ({ doc, ty, dt, gr, ge });
const AVISOS = {
  19: [ // Notice of Default
    fila("2026000100001", "NOTICE DEFAULT", "11/20/2026", ["SMITH JOHN A"], ["QUALITY LOAN SERVICE CORP"]),
    fila("2026000100002", "NOTICE DEFAULT", "11/21/2026", ["ACME HOLDINGS LLC"], ["FIRST BANK"]),
    fila("2026000100003", "NOTICE DEFAULT", "11/22/2026", ["LEE DAVID"], ["WELLS FARGO BANK N A"]),
  ],
  210: [ // Notice of Trustee Sale
    fila("2026000100004", "NT TRUSTEE SALE", "11/25/2026", ["GARCIA MARIA"], ["PACIFIC HILLS HOMEOWNERS ASSOCIATION"]),
  ],
  87: [],
};
const HISTORIAL = {
  "SMITH JOHN A": [
    fila("2015000000001", "TRUST DEED", "03/01/2015", ["SMITH JOHN A"], ["LONGBRIDGE FINANCIAL LLC"]),
    fila("2015000000002", "TRUST DEED", "03/01/2015", ["SMITH JOHN A"], ["U S A HOUSING & URBAN DEV"]),
    fila("2010000000003", "AFFIDAVIT", "05/02/2010", ["SMITH JOHN A"], ["SMITH JANE"]), // la esposa murió ANTES de la HECM
    fila("2026000000004", "LETTERS REP", "06/10/2026", ["SMITH JOHN A EST OF"], ["SMITH ROBERT"]), // él murió DESPUÉS
  ],
  "GARCIA MARIA": [
    fila("2012000000005", "TRUST DEED", "07/15/2012", ["GARCIA MARIA"], ["U S A HOUSING & URBAN DEV"]),
  ],
  "LEE DAVID": [
    fila("2019000000006", "TRUST DEED", "01/10/2019", ["LEE DAVID"], ["WELLS FARGO BANK N A"]),
  ],
};
function registroFalso(body, consultas) {
  consultas.push(body);
  const tipo = /DocumentTypes=(\d+),/.exec(body);
  const pag = +((/^PageNum=(\d+)/.exec(body) || [])[1] || 1);
  if (tipo) return { filas: pag === 1 ? AVISOS[tipo[1]] || [] : [] };
  const nom = /NameForSearch=([^&]+)/.exec(body);
  if (nom) return { filas: pag === 1 ? HISTORIAL[decodeURIComponent(nom[1])] || [] : [] };
  return { error: "consulta rara" };
}

// ---------- Un contexto parecido a la página de Prope ----------
function paginaProp(inicial = {}) {
  let datos = JSON.parse(JSON.stringify(inicial));
  const copia = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const consultas = [];
  const els = {};
  const el = (id) => (els[id] = els[id] || { id, value: "", checked: false, textContent: "", innerHTML: "", disabled: false });
  Object.assign(el("dias"), { value: "30" }); Object.assign(el("max"), { value: "60" }); Object.assign(el("pausa"), { value: "2" }); el("pasarHeri").checked = true;
  let reloj = Date.parse("2026-12-08T12:00:00Z");
  class FDate extends Date { constructor(...a) { if (a.length) super(...a); else super(reloj); } static now() { reloj += 5000; return reloj; } }
  const chrome = {
    storage: { local: {
      async get(k) { const r = {}; for (const x of [].concat(k)) if (x in datos) r[x] = copia(datos[x]); return r; },
      async set(o) { for (const [k, v] of Object.entries(o)) datos[k] = copia(v); },
      async remove(k) { for (const x of [].concat(k)) delete datos[x]; },
    }, onChanged: { addListener() {} } },
    tabs: {
      async get(id) { return { id, url: "https://cr.occlerkrecorder.gov/RecorderWorksInternet/", status: "complete", windowId: 1 }; },
      async move() {}, async update() {},
    },
    scripting: { async executeScript({ func, args }) { assert.strictEqual(func.name, "hrRecPedir"); return [{ result: registroFalso(args[0], consultas) }]; } },
  };
  const ctx = {
    chrome, console, Date: FDate, Math, JSON, Promise, Object, Array, Set, Map, String, Number, RegExp, Error, encodeURIComponent, decodeURIComponent, parseInt,
    setTimeout: (f) => setImmediate(f), setInterval: () => 0, clearTimeout() {},
    document: { getElementById: el },
    RE_HECM: /compu[\s-]*link|celink/i,
    ventanaTrabajo: async () => 1,
    abrirPestana: async () => ({ id: 77, windowId: 1 }),
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(leer("registro-oc.js"), ctx, { filename: "registro-oc.js" });
  vm.runInContext(leer("pr.js"), ctx, { filename: "pr.js" });
  return { ctx, datos: () => datos, consultas, els };
}

test("registro-oc: HECM sin pagar, sucesión posterior y dueño del aviso", () => {
  const { ctx } = paginaProp();
  const R = ctx.RegOC;
  assert.strictEqual(R.nombreDueno(["ACME HOLDINGS LLC", "SMITH JOHN A TR"]), "SMITH JOHN A");
  const res = R.clasificar("SMITH JOHN A", HISTORIAL["SMITH JOHN A"]);
  assert.ok(res, "tiene HECM");
  assert.strictEqual(res.origen, "03/01/2015");
  assert.match(res.lender, /LONGBRIDGE/);
  assert.deepStrictEqual(res.recon, []);
  assert.ok(res.probate.docs.some((d) => d.ty === "LETTERS REP"));
  assert.ok(res.probate.representantes.includes("SMITH ROBERT"));
  assert.strictEqual(R.clasificar("LEE DAVID", HISTORIAL["LEE DAVID"]), null, "un banco normal no es HECM");
  const pagada = R.clasificar("GARCIA MARIA", [...HISTORIAL["GARCIA MARIA"], fila("2020000000009", "RECONVEYANCE", "02/02/2020", [], [])]);
  assert.deepStrictEqual(pagada.recon, ["02/02/2020"], "reconveyance después = pagada");
});

test("Prope lee el registro (sin Properant) y deja los casos para Heri", async () => {
  const p = paginaProp({ prCasos: { "prop:123": { id: "prop:123", dueno: "VIEJO CASO", street: "1 Main St", hecm: true, activo: true } } });
  await new Promise((r) => setImmediate(r));
  await p.ctx.prTrabajar(true);
  const d = p.datos();
  // Solo el registro del condado: ninguna consulta va a otro sitio
  assert.ok(p.consultas.length >= 6);
  assert.ok(p.consultas.some((b) => /DocumentTypes=19,/.test(b)) && p.consultas.some((b) => /DocumentTypes=210,/.test(b)));
  assert.ok(!p.consultas.some((b) => /ACME/.test(b)), "las compañías no se buscan");
  const c = d.prCasos["oc:SMITH-JOHN"];
  assert.ok(c, "caso de SMITH");
  assert.strictEqual(c.fuente, "registro");
  assert.strictEqual(c.hecm, true);
  assert.strictEqual(c.street, "", "el registro no da domicilio: lo busca Heri");
  assert.strictEqual(c.fallecido, true, "LETTERS REP posterior a la HECM");
  assert.ok(!c.senalesEn.some((x) => /2010/.test(x)), "el AFFIDAVIT de 2010 (antes de la HECM) no cuenta");
  assert.match(c.nodRec, /^2026000100001 \(11\/20\/2026\)$/);
  assert.strictEqual(c.etapa, "Notice of Default");
  const g = d.prCasos["oc:GARCIA-MARIA"];
  assert.ok(g && g.hecm === false && /HOA/.test(g.motivo), "aviso del HOA: aparte");
  assert.ok(!Object.keys(d.prCasos).some((k) => /LEE|ACME/.test(k)));
  assert.strictEqual(d.prCasos["prop:123"].activo, false, "lo viejo de Properant sale de la lista");
  assert.deepStrictEqual(Object.keys(d.hrRec).sort(), ["GARCIA MARIA", "LEE DAVID", "SMITH JOHN A"], "memoria compartida con Heri");
  assert.strictEqual(d.prResumen.fuente, "registro");
  assert.strictEqual(d.prResumen.avisos, 4);
  assert.strictEqual(d.prResumen.hecm, 1);
  assert.ok(d.prPideHeri, "le pide a Heri que procese los casos");
  assert.match(p.els.status.textContent, /registro/);

  // Segunda vuelta: no vuelve a buscar a los dueños ya revisados (memoria de 30 días)
  const antes = p.consultas.filter((b) => /NameForSearch/.test(b)).length;
  await p.ctx.prTrabajar(true);
  assert.strictEqual(p.consultas.filter((b) => /NameForSearch/.test(b)).length, antes);
});
