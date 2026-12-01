// =====================================================================
// Meta de envío de SMS (Texi, Texi 2 y Compri) — reglas puras, para poder probarlas.
// El jefe dice "200 SMS en 4 horas" (o "1000 SMS en 3 días") y el robot reparte los envíos parejo en ese tiempo:
//   · espera entre SMS = tiempo ÚTIL que queda ÷ SMS que faltan (nunca menos de 6 s: ritmo humano);
//   · el tiempo útil solo cuenta las horas en que se puede mandar (8:00–21:00 de California, salvo horario apagado);
//   · si va atrasado acelera hasta el mínimo; si va adelantado se espera. Al llegar a la meta, se detiene.
// meta   = { activa, n, duracion, unidad: "horas" | "dias" }
// estado = { inicio, fin, enviados, n, duracion, unidad }   (lo que lleva la meta en curso)
// =====================================================================
(function (g) {
  const HORA = 3600e3, DIA = 24 * HORA, MIN_MS = 6000, PASO = 5 * 60e3;
  const horaCA = (ms) => { const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(ms);
    return Number(p.find((x) => x.type === "hour").value) + Number(p.find((x) => x.type === "minute").value) / 60; };
  const enHorario = (ms, h = {}) => h.sinHorario === true || (horaCA(ms) >= (h.desde == null ? 8 : h.desde) && horaCA(ms) < (h.hasta == null ? 21 : h.hasta));

  function limpia(meta = {}) {
    const n = Math.max(1, Math.min(30000, Math.floor(Number(meta.n) || 0))), unidad = meta.unidad === "dias" ? "dias" : "horas";
    const duracion = Math.max(unidad === "dias" ? 1 : .25, Math.min(unidad === "dias" ? 31 : 24, Number(meta.duracion) || 0));
    return { activa: meta.activa === true && Number(meta.n) > 0 && Number(meta.duracion) > 0, n, duracion, unidad };
  }
  const duraMs = (meta) => meta.duracion * (meta.unidad === "dias" ? DIA : HORA);
  const nueva = (meta, ahora = Date.now()) => { const m = limpia(meta); return { inicio: ahora, fin: ahora + duraMs(m), enviados: 0, n: m.n, duracion: m.duracion, unidad: m.unidad }; };
  // ¿sigue sirviendo la meta en curso? (misma configuración, sin vencer y sin cumplir)
  const vigente = (estado, meta, ahora = Date.now()) => { const m = limpia(meta); return !!estado && estado.n === m.n && estado.duracion === m.duracion && estado.unidad === m.unidad && ahora < estado.fin && estado.enviados < estado.n; };

  // Tiempo en que SÍ se puede mandar entre dos momentos (en tramos de 5 minutos)
  function tiempoUtil(desde, hasta, horario = {}) {
    if (hasta <= desde) return 0;
    if (horario.sinHorario === true) return hasta - desde;
    let util = 0;
    for (let t = desde; t < hasta; t += PASO) if (enHorario(t, horario)) util += Math.min(PASO, hasta - t);
    return util;
  }

  // Qué toca ahora: cuánto esperar antes del siguiente SMS y cómo va la meta
  function plan({ estado, ahora = Date.now(), horario = {} }) {
    const restan = Math.max(0, estado.n - estado.enviados);
    if (!restan) return { alcanzada: true, restan: 0, esperaMs: 0 };
    if (ahora >= estado.fin) return { vencida: true, restan, esperaMs: 0 };
    const util = tiempoUtil(ahora, estado.fin, horario);
    const ideal = util / restan, esperaMs = Math.max(MIN_MS, Math.round(ideal));
    const totalUtil = tiempoUtil(estado.inicio, estado.fin, horario), usado = totalUtil - util;
    const debia = totalUtil ? Math.floor((usado / totalUtil) * estado.n) : 0;
    return { restan, esperaMs, ritmoSeg: Math.round(esperaMs / 1000), util, apretado: ideal < MIN_MS, noAlcanza: ideal < MIN_MS ? Math.floor(util / MIN_MS) : null,
      adelanto: estado.enviados - debia, enHorario: enHorario(ahora, horario), terminaT: estado.fin, pct: Math.round((estado.enviados / estado.n) * 100) };
  }
  // Para la pantalla, antes de empezar: "1 SMS cada ~72 s"
  function previa(meta, ahora = Date.now(), horario = {}) {
    const m = limpia(meta), e = nueva(m, ahora), p = plan({ estado: e, ahora, horario });
    return { ...p, n: m.n, fin: e.fin, horasUtiles: Math.round((p.util / HORA) * 10) / 10 };
  }
  // un poco de azar para que no salgan como reloj (±15 %), sin bajar del mínimo
  const conAzar = (ms, azar = Math.random()) => Math.max(MIN_MS, Math.round(ms * (.85 + azar * .3)));

  g.META_SMS = { limpia, nueva, vigente, tiempoUtil, plan, previa, conAzar, enHorario, duraMs, MIN_MS };
  if (typeof module !== "undefined") module.exports = g.META_SMS;
})(globalThis);
