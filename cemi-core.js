// =====================================================================
// Cemi (CMA mensual a los leads de una etapa) — reglas puras, para poder probarlas.
//   · ultimoToque(lead)        fecha del "Last Touch" de Lofty en ms (0 si nunca).
//   · ordenar(leads)           del Last Touch más antiguo al más reciente.
//   · domicilio(lead)          la propiedad a la que se le hace el CMA ("" si no hay una clara).
//   · revisar(lead, {...})     ¿le toca CMA? → { ok, codigo, motivo }
//        ya_este_mes  ya se le mandó (o quedó INCIERTO) hace menos de N días: nunca se repite
//        etapa        ya no está en la etapa · no_sms: Lofty no deja textearle · sin_tel / fuera_ca
//        sin_domicilio / ambiguo   sin propiedad, o con varias y ninguna marcada "Home"
//   · resumen(registro, ids)   cuentas del avance (para la pantalla y el Mando)
// =====================================================================
(function (g) {
  const DIA = 864e5, GRUPO = 20;
  const tiempo = (s) => Date.parse(String(s || "").replace(/GMT$/, "Z")) || 0;
  const ultimoToque = (l) => { const t = tiempo(l.lastTouch); return t > DIA ? t : 0; }; // 1970 = nunca
  const ordenar = (leads) => [...leads].sort((a, b) => ultimoToque(a) - ultimoToque(b) || String(a.leadId).localeCompare(String(b.leadId)));
  const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

  // Tipo de lead en Lofty: 1 = Seller, 2 = Buyer. tipo "" = todos. Un lead puede ser las dos cosas.
  const TIPOS = { "": "todos", 1: "Seller", 2: "Buyer" };
  const tiposDe = (l) => [].concat(l.leadTypes || [], l.leadType != null ? l.leadType : []).map(Number).filter(Boolean);
  const esDelTipo = (l, tipo) => !tipo || tiposDe(l).includes(Number(tipo));

  function domicilio(l) {
    const props = (l.leadPropertyList || []).filter((p) => String(p.streetAddress || "").trim() && !p.mailAddress);
    if (!props.length) return { ok: false, codigo: "sin_domicilio", motivo: "no tiene una propiedad con domicilio en Lofty" };
    const casa = props.filter((p) => /home/i.test(p.label || ""));
    const p = casa.length === 1 ? casa[0] : props.length === 1 ? props[0] : null;
    if (!p) return { ok: false, codigo: "ambiguo", motivo: `tiene ${props.length} propiedades y no queda claro cuál es su casa` };
    return { ok: true, calle: String(p.streetAddress).trim(), ciudad: String(p.city || "").trim(), id: p.id };
  }

  // registro[leadId] = { t, estado: "enviado" | "incierto" | "enviando" | "omitido" | "error", motivo }
  function revisar(l, { ahora = Date.now(), etapa = "Warm", tipo = "", dias = 30, registro = {}, esCA = () => true } = {}) {
    const r = registro[String(l.leadId)];
    if (r && ["enviado", "incierto", "enviando"].includes(r.estado) && ahora - r.t < dias * DIA)
      return { ok: false, codigo: "ya_este_mes", motivo: r.estado === "enviado" ? `ya recibió su CMA hace ${Math.floor((ahora - r.t) / DIA)} día(s)` : "un envío anterior quedó incierto: no se repite" };
    if (etapa && norm(l.stage) !== norm(etapa)) return { ok: false, codigo: "etapa", motivo: `ya no está en “${etapa}” (está en “${l.stage || "?"}”)` };
    if (!esDelTipo(l, tipo)) return { ok: false, codigo: "tipo", motivo: `no es ${TIPOS[tipo] || "del tipo escogido"} (en Lofty es ${tiposDe(l).map((t) => TIPOS[t] || t).join(" y ") || "sin tipo"})` };
    if (l.cannotText === true) return { ok: false, codigo: "no_sms", motivo: "Lofty dice que no se le puede textear" };
    const tels = (l.phones || []).map((t) => String(t || "").replace(/\D/g, "")).filter(Boolean);
    if (!tels.length) return { ok: false, codigo: "sin_tel", motivo: "no tiene teléfono" };
    if (!tels.some(esCA)) return { ok: false, codigo: "fuera_ca", motivo: "su teléfono no es de California" };
    const d = domicilio(l);
    if (!d.ok) return d;
    return { ok: true, codigo: "ok", domicilio: d };
  }

  function resumen(registro = {}, ids = [], { ahora = Date.now(), dias = 30 } = {}) {
    const n = { total: ids.length, enviados: 0, inciertos: 0, omitidos: 0, errores: 0, faltan: 0 };
    for (const id of ids) {
      const r = registro[String(id)], fresco = r && ahora - r.t < dias * DIA;
      if (fresco && r.estado === "enviado") n.enviados++; else if (fresco && (r.estado === "incierto" || r.estado === "enviando")) n.inciertos++;
      else if (fresco && r.estado === "omitido") n.omitidos++; else if (fresco && r.estado === "error") n.errores++; else n.faltan++;
    }
    return n;
  }
  const grupoDe = (i) => Math.floor(i / GRUPO) + 1;
  // ¿salió un SMS a este lead después de t0? (una sola revisión del historial)
  const salioSms = (textos = [], t0) => textos.some((x) => !/^in/i.test(String(x.direction || x.direccion || "")) && (tiempo(x.textTime || x.communicationTime || x.createTime) || x.t || 0) >= t0 - 60e3);

  // El SMS que se manda (decisión del jefe, 29-nov-2026): UN solo SMS por lead, el mismo que salió el 23-nov desde Lofty:
  // el texto de abajo + el enlace del reporte que genera Lofty. Sin SMS de presentación aparte.
  // Costos del CMA (decisión del jefe): en el paso "Estimate" todo lo de "Estimated Selling Cost" va en 0
  // (Seller Commission, Buyer Compensation, Title, Escrow, Property Tax, HOA, Mortgage Payoff, Misc.): "Estimated Seller Cost" debe quedar en $0.
  // Captura del jefe (29-nov-2026): Lofty trae por defecto Seller Commission (un % que calcula p. ej. $25,020), Title ($4,170)
  // y Property Tax ($8,340); Buyer Compensation, Escrow, HOA Dues, Mortgage Payoff y Miscellaneous vienen vacíos.
  // Cemi pone 0 en el % de Seller Commission y $0 en Title y Property Tax, y en cualquier otro que traiga valor.
  const COSTOS_EN_CERO = true;
  const CAMPOS_COSTO = ["Seller Commission", "Buyer Compensation", "Title", "Escrow", "Property Tax", "Hoa Dues", "Mortgage Payoff", "Miscellaneous"];
  // "$25,020" → 25020 · "" → 0 · "0 %" → 0
  const dinero = (v) => Number(String(v == null ? "" : v).replace(/[^0-9.]/g, "")) || 0;
  // ¿quedó todo en 0? valores = lo que dicen los campos de costo; costoTotal = el texto de "Estimated Seller Cost"
  const costosEnCero = (valores = [], costoTotal = "") => valores.every((v) => dinero(v) === 0) && /\$\s*0(\.0+)?\s*$/.test(String(costoTotal).trim());
  const TEXTO = "Hi! click on the link for your home value";
  const RE_ENLACE = /lofty\.com\/api\/cma\/report\//i;
  // ¿salió el SMS del CMA (con su enlace) después de t0? Un SMS de salida SIN el enlace del CMA no cuenta.
  const salioCma = (textos = [], t0) => textos.some((x) => !/^in/i.test(String(x.direction || "")) && tiempo(x.textTime || x.communicationTime || x.createTime) >= t0 - 60e3 && RE_ENLACE.test(String(x.textContent || "")));
  // Lofty propone un texto largo (2 SMS). Cemi lo cambia por el corto, conservando el enlace que generó Lofty.
  // Devuelve "" si en lo que propone Lofty no viene exactamente UN enlace del CMA (entonces ese lead se omite).
  function armarSms(deLofty) {
    const enlaces = String(deLofty || "").match(/https?:\/\/\S*lofty\.com\/api\/cma\/report\/\S+/gi) || [];
    // En una sola línea: con salto de línea Lofty contaba 161/160 (2 SMS); con espacio son 160 justos (1 SMS).
    return enlaces.length === 1 ? `${TEXTO} ${enlaces[0]}` : "";
  }
  const textoOk = (t) => norm(String(t || "").replace(/https?:\/\/\S+/g, "")) === norm(TEXTO);
  // El "To:" de la ventana debe ser un teléfono del lead (mismos 10 dígitos)
  const paraOk = (para, phones = []) => { const d = String(para || "").replace(/\D/g, "").slice(-10); return d.length === 10 && phones.some((p) => String(p || "").replace(/\D/g, "").slice(-10) === d); };

  // En la ventana del SMS Lofty avisa si el teléfono no sirve ("This number is a Bad Number. Please select a different number…")
  const numeroMalo = (textoVentana) => /bad number|select a different number|invalid number|cannot (be )?text|opted out|unsubscribed/i.test(String(textoVentana || ""));

  // ¿Ya recibió un CMA por SMS en los últimos N días, lo mandara quien lo mandara (Cemi, una persona desde Lofty, otra
  // computadora)? Se reconoce por el enlace del reporte de Lofty en un SMS de salida. Regresa la fecha del más reciente (0 si no).
  const cmaReciente = (textos = [], ahora = Date.now(), dias = 30) => Math.max(0, ...textos.filter((x) => !/^in/i.test(String(x.direction || "")) && RE_ENLACE.test(String(x.textContent || "")))
    .map((x) => tiempo(x.textTime || x.communicationTime || x.createTime)).filter((t) => t && ahora - t < dias * DIA && t <= ahora + 60e3));

  g.CEMI_CORE = { cmaReciente, esDelTipo, tiposDe, TIPOS, ultimoToque, ordenar, domicilio, revisar, resumen, grupoDe, salioSms, salioCma, textoOk, armarSms, paraOk, numeroMalo, TEXTO, COSTOS_EN_CERO, CAMPOS_COSTO, dinero, costosEnCero, GRUPO, DIA };
  if (typeof module !== "undefined") module.exports = g.CEMI_CORE;
})(globalThis);
