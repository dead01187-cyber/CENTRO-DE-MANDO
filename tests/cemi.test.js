// Cemi (CMA mensual): reglas puras y conexión al Centro de Mando
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const K = require("../cemi-core.js");
const REG = require("../registro.js");

const AHORA = Date.parse("2026-01-15T18:00:00Z"), DIA = 864e5;
const lead = (id, toque, x = {}) => ({ leadId: id, stage: "Warm", phones: ["9495550100"], lastTouch: toque, leadPropertyList: [{ id: 1, label: "Home", streetAddress: "1 Oak St", city: "Irvine" }], ...x });
const esCA = (t) => /^(949|714)/.test(t);

test("ordenar: del Last Touch más antiguo al más reciente; los que nunca se tocaron van primero", () => {
  const l = K.ordenar([lead(1, "2026-01-10T00:00:00GMT"), lead(2, "1970-01-01T00:00:00GMT"), lead(3, "2025-06-01T00:00:00GMT"), lead(4, "2026-01-14T00:00:00GMT")]);
  assert.deepEqual(l.map((x) => x.leadId), [2, 3, 1, 4]);
});

test("revisar: una vez cada 30 días; un envío incierto o a medias NUNCA se repite dentro del mes", () => {
  const o = { ahora: AHORA, esCA };
  assert.equal(K.revisar(lead(1), o).ok, true);
  assert.equal(K.revisar(lead(1), { ...o, registro: { 1: { t: AHORA - 10 * DIA, estado: "enviado" } } }).codigo, "ya_este_mes");
  assert.equal(K.revisar(lead(1), { ...o, registro: { 1: { t: AHORA - 31 * DIA, estado: "enviado" } } }).ok, true, "ya pasó el mes");
  assert.equal(K.revisar(lead(1), { ...o, registro: { 1: { t: AHORA - DIA, estado: "incierto" } } }).codigo, "ya_este_mes");
  assert.equal(K.revisar(lead(1), { ...o, registro: { 1: { t: AHORA - DIA, estado: "enviando" } } }).codigo, "ya_este_mes");
  assert.equal(K.revisar(lead(1), { ...o, registro: { 1: { t: AHORA - DIA, estado: "omitido" } } }).ok, true, "un omitido se vuelve a intentar");
});

test("revisar: salta lo que no se puede verificar (etapa, no SMS, teléfono, domicilio ambiguo)", () => {
  const o = { ahora: AHORA, esCA }, cod = (x) => K.revisar(lead(1, "", x), o).codigo;
  assert.equal(cod({ stage: "Hot" }), "etapa");
  assert.equal(cod({ cannotText: true }), "no_sms");
  assert.equal(cod({ phones: [] }), "sin_tel");
  assert.equal(cod({ phones: ["2125550100"] }), "fuera_ca");
  assert.equal(cod({ leadPropertyList: [] }), "sin_domicilio");
  assert.equal(cod({ leadPropertyList: [{ streetAddress: "1 Oak St", mailAddress: true }] }), "sin_domicilio", "la dirección de correo no cuenta");
  assert.equal(cod({ leadPropertyList: [{ streetAddress: "1 Oak St", label: "" }, { streetAddress: "2 Elm St", label: "" }] }), "ambiguo");
  assert.equal(K.revisar(lead(1, "", { leadPropertyList: [{ streetAddress: "1 Oak St", label: "" }, { streetAddress: "2 Elm St", label: "Home" }] }), o).domicilio.calle, "2 Elm St");
});

test("solo Seller o solo Buyer: el tipo de lead de Lofty (1 = Seller, 2 = Buyer)", () => {
  const o = { ahora: AHORA, esCA };
  const seller = lead(1, "", { leadTypes: [1] }), buyer = lead(2, "", { leadTypes: [2] }), ambos = lead(3, "", { leadTypes: [1, 2] }), viejo = lead(4, "", { leadType: 2 });
  assert.ok(K.esDelTipo(seller, "") && K.esDelTipo(buyer, ""), "Todos");
  assert.deepEqual([seller, buyer, ambos, viejo].map((l) => K.esDelTipo(l, "1")), [true, false, true, false]);
  assert.deepEqual([seller, buyer, ambos, viejo].map((l) => K.esDelTipo(l, "2")), [false, true, true, true]);
  assert.equal(K.revisar(buyer, { ...o, tipo: "1" }).codigo, "tipo"); assert.match(K.revisar(buyer, { ...o, tipo: "1" }).motivo, /no es Seller \(en Lofty es Buyer\)/);
  assert.equal(K.revisar(seller, { ...o, tipo: "1" }).ok, true); assert.equal(K.revisar(seller, o).ok, true);
});

test("resumen, grupos de 20 y revisión del historial", () => {
  const reg = { a: { t: AHORA - DIA, estado: "enviado" }, b: { t: AHORA - DIA, estado: "incierto" }, c: { t: AHORA - DIA, estado: "omitido" }, d: { t: AHORA - 40 * DIA, estado: "enviado" } };
  assert.deepEqual(K.resumen(reg, ["a", "b", "c", "d", "e"], { ahora: AHORA }), { total: 5, enviados: 1, inciertos: 1, omitidos: 1, errores: 0, faltan: 2 });
  assert.deepEqual([K.grupoDe(0), K.grupoDe(19), K.grupoDe(20), K.grupoDe(45)], [1, 1, 2, 3]);
  const tx = [{ direction: "Outbound", textTime: "2026-01-15T18:00:30GMT" }, { direction: "Inbound", textTime: "2026-01-15T18:05:00GMT" }];
  assert.ok(K.salioSms(tx, AHORA)); assert.ok(!K.salioSms(tx, AHORA + 10 * 60e3)); assert.ok(!K.salioSms([tx[1]], AHORA));
});

test("el SMS es uno solo: el texto de Lofty + el enlace del CMA; sin el enlace no cuenta como enviado", () => {
  assert.equal(K.TEXTO, "Hi! click on the link for your home value");
  const cma = { direction: "Outbound", textTime: "2026-01-15T18:00:30GMT", textContent: "Hi! click on the link for your home value\nhttps://crm.lofty.com/api/cma/report/url/encrypt?path=aiQK" };
  assert.ok(K.salioCma([cma], AHORA));
  assert.ok(!K.salioCma([{ ...cma, textContent: "Hi Russell, Dan with RRE. I'm sending an updated market value report." }], AHORA), "otro SMS de salida no confirma el CMA");
  assert.ok(!K.salioCma([{ ...cma, direction: "Inbound" }], AHORA)); assert.ok(!K.salioCma([cma], AHORA + 3600e3));
  const deLofty = "Hi Joe,\nTake a look at this comparative market analysis (CMA) that I prepared for you for 411 N HARTLEY ST, WEST COVINA, CA 91790:\nhttps://crm.lofty.com/api/cma/report/url/encrypt?path=mtSRmMmWR6494gnGeo07ZOihdBJocl2ca13e5VHwMW7qAC1f93AaXA_fSIl-cc5k";
  const sms = K.armarSms(deLofty);
  assert.equal(sms, "Hi! click on the link for your home value https://crm.lofty.com/api/cma/report/url/encrypt?path=mtSRmMmWR6494gnGeo07ZOihdBJocl2ca13e5VHwMW7qAC1f93AaXA_fSIl-cc5k");
  assert.equal(sms.length, 160, "justo 1 SMS (el de Lofty ocupa 2)"); assert.ok(!sms.includes("\n"), "sin salto de línea"); assert.ok(K.textoOk(sms));
  assert.equal(K.armarSms("Hi Joe, take a look"), "", "sin enlace no hay SMS"); assert.equal(K.armarSms(deLofty + " " + deLofty), "", "dos enlaces: ambiguo");
  assert.ok(K.paraOk("+1 626-373-0724", ["6263730724"])); assert.ok(!K.paraOk("+1 626-373-0724", ["9495550100"])); assert.ok(!K.paraOk("", ["6263730724"]));
  assert.ok(K.numeroMalo("To: +1 562-475-8653 This number is a Bad Number. Please select a different number to send the text to."));
  assert.ok(!K.numeroMalo("From: +1 949-393-7842 Personal To: +1 626-373-0724 Will be delivered as 1 message."));
  assert.ok(K.textoOk("Hi! click on the link for your home value https://crm.lofty.com/api/cma/report/url/encrypt?path=x"));
  assert.ok(K.textoOk("  hi! Click on the link for your home value ")); assert.ok(!K.textoOk("Hi Russell, here is your report"));
});

test("costos del CMA: solo se manda si TODOS quedaron en 0 y Estimated Seller Cost dice $0", () => {
  assert.equal(K.dinero("$25,020"), 25020); assert.equal(K.dinero(""), 0); assert.equal(K.dinero("0 %"), 0);
  assert.ok(K.costosEnCero(["0", "$0", "", "$0"], "Estimated Seller Cost $0"));
  assert.ok(!K.costosEnCero(["0", "$4,170", "", "$0"], "Estimated Seller Cost $4,170"), "Title quedó con valor");
  assert.ok(!K.costosEnCero(["0", "$0", "", "$0"], "Estimated Seller Cost $8,340"), "el total no es $0");
  assert.ok(!K.costosEnCero(["0", "$0"], ""), "sin poder leer el total no se da por bueno");
  assert.ok(K.CAMPOS_COSTO.includes("Seller Commission") && K.CAMPOS_COSTO.includes("Title") && K.CAMPOS_COSTO.includes("Property Tax"));
});

test("cmaReciente: reconoce un CMA mandado desde Lofty (por cualquiera) en los últimos 30 días", () => {
  const sms = (dias, texto, dir = "Outbound") => ({ direction: dir, textTime: new Date(AHORA - dias * DIA).toISOString().replace(/\.\d+Z$/, "GMT"), textContent: texto });
  const enlace = "Hi! click on the link for your home value\nhttps://crm.lofty.com/api/cma/report/url/encrypt?path=aiQK";
  assert.equal(K.cmaReciente([sms(7, enlace)], AHORA), AHORA - 7 * DIA, "el que mandó Daniel hace 7 días cuenta");
  assert.equal(K.cmaReciente([sms(31, enlace)], AHORA), 0, "más de 30 días ya no cuenta");
  assert.equal(K.cmaReciente([sms(2, "Hi Russell, Dan with RRE. I'm sending an updated market value report.")], AHORA), 0, "un SMS sin el enlace del CMA no cuenta");
  assert.equal(K.cmaReciente([sms(2, enlace, "Inbound")], AHORA), 0);
  assert.equal(K.cmaReciente([sms(20, enlace), sms(3, enlace)], AHORA), AHORA - 3 * DIA, "regresa el más reciente");
});

test("Cemi está en el registro y en el Mando; sin un ensayo completo NO manda", () => {
  const r = REG.ROBOTS.cm;
  assert.equal(r.nombre, "Cemi"); assert.equal(r.supervisor, "GROW"); assert.ok(r.permisos.includes("envia_sms"));
  assert.equal(REG.accion("cm", "armar").aprobacion, false);
  const raiz = path.join(__dirname, ".."), leer = (f) => fs.readFileSync(path.join(raiz, f), "utf8");
  assert.match(leer("mando.html"), /data-m="cm" id="e-cm"/); assert.match(leer("mando.html"), /<iframe id="f-cm" src="cm\.html">/);
  assert.match(leer("mando.js"), /const MODS = \[[^\]]*"cm"/);
  const js = leer("cm.js");
  assert.match(js, /pasoSmsEscribir, \[sms, !ensayo\]/, "el ensayo nunca manda: Send solo con mandar === true");
  assert.match(js, /if \(mandar !== true\) \{ const c = cerrar\(\)/, "sin la orden explícita, la ventana se cierra con Cancel");
  assert.match(js, /\$\("run"\)\.disabled = \$\("uno"\)\.disabled = corriendo \|\| !cfg\.calibrado/, "sin ensayo completo no se puede mandar");
  assert.ok(!/message\/sms\/send/.test(js), "Cemi no manda SMS por la API: solo por Send CMA");
});
