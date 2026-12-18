// =====================================================================
// Robots dormidos (v1.107.0): para que el Centro de Mando gaste menos RAM, los robots
// que casi siempre están quietos no se cargan al abrir. Se despiertan (y ya no se duermen
// en toda la sesión) cuando:
//   1. abres su pestaña en el cajón (o Capi la abre / la lee / le pica un botón);
//   2. el bus tiene una tarea viva para ellos (pendiente, esperando OK o corriendo);
//   3. cambia en storage algo que ellos vigilan (por ejemplo, llegan leads de zBuyer → Redi y Timi);
//   4. al abrir el Mando, si quedaron trabajando, con su modo automático prendido o con tarea en fila.
// Las líneas (Chequi→Veri→Owny→Lofti→Wibi y la de HECM) despiertan juntas, porque se pasan el trabajo.
// v1.122.0 (todavía menos RAM):
//   · Prope, Heri, Limpi y Radar también duermen, salvo que tengan su "buscar solo / automático" prendido.
//   · Un robot que despertó vuelve a dormirse después de 20 min sin hacer nada (sin tarea viva, sin estar
//     trabajando, sin estar abierto en el cajón y sin automático). Su línea completa duerme junta.
// Aquí solo están las reglas (sin tocar páginas), para poder probarlas.
// =====================================================================
(function (g) {
  const GRUPOS = { geo: ["ch", "bv", "ow", "lf", "wb"], hecm: ["ch3", "bv3", "ow3", "wb3"] };
  // Duermen salvo que su automático esté prendido: robot → llave de su configuración (con .auto)
  const CONDICIONALES = { pr: "prConfig", hr: "hrConfig", li: "liConfig", ra: "radarCfg" };
  const DORMIBLES = [...GRUPOS.geo, ...GRUPOS.hecm, "rd", "ti", "tx", "t2", "cb", "ml", "rm", "te", "va", "pu", "cu", "an", ...Object.keys(CONDICIONALES)];
  const REPOSO = 20 * 60e3; // 20 min sin hacer nada → vuelve a dormir
  const grupoDe = (m) => Object.values(GRUPOS).find((x) => x.includes(m)) || [m];

  // llave de storage que cambió → a quién despierta
  const REGLAS = [
    [/^zbLeads$/, ["rd", "ti"]],
    [/^(addresses|zone|chActivo|ch3Config|chDestino|bvPendientes|bvState|lote|carpiCarpetas)/, [...GRUPOS.geo, ...GRUPOS.hecm]],
    [/^(hrCasos|wbPausa)$|_hr$/, GRUPOS.hecm],
    [/^radar(Data|Zips)$/, ["te"]],
    [/^prPideHeri$/, ["hr"]], // Prope le deja casos a Heri
  ];
  const VIVAS = ["aprobacion", "pendiente", "corriendo"];
  const OCUPADO = ["trabajando", "pensando", "ayuda", "pausa"];

  // con un grupo completo: si despierta uno, despiertan todos los de su línea
  const conGrupo = (lista) => [...new Set(lista.flatMap(grupoDe))].filter((m) => DORMIBLES.includes(m));

  function porLlaves(llaves) {
    const r = [];
    for (const k of llaves) for (const [re, quien] of REGLAS) if (re.test(k)) r.push(...quien);
    return conGrupo(r);
  }
  function porTareas(tareas) {
    return conGrupo(Object.values(tareas || {}).filter((t) => t && VIVAS.includes(t.estado)).map((t) => t.robot));
  }
  // quién tiene su modo automático prendido (esos no duermen nunca)
  function conAuto(st) {
    const r = [];
    if ((st.rdConfig || {}).auto) r.push("rd");
    if ((st.tiConfig || {}).auto) r.push("ti");
    if ((st.wbConfig_hr || {}).auto || st.wbAutoAntes_hr) r.push("wb3");
    for (const [m, k] of Object.entries(CONDICIONALES)) if ((st[k] || {}).auto) r.push(m);
    return r;
  }
  // al abrir el Mando: st = lo que hay en storage (tareas, rbEstado_*, configuraciones)
  function alIniciar(st, ahora = Date.now()) {
    const r = [...porTareas(st.tareas), ...conAuto(st)];
    for (const m of DORMIBLES) { // quedó a medio trabajo hace poco (3 h)
      const e = st["rbEstado_" + m];
      if (e && OCUPADO.includes(e.estado) && ahora - (e.t || 0) < 3 * 3600e3) r.push(m);
    }
    return conGrupo(r);
  }
  // ¿quién vuelve a dormir? cargados = robots con página cargada; avisado[m] = última vez que algo lo despertó
  // (abrirlo, Capi, una tarea o un cambio en storage); abierto = el que está en el cajón.
  function paraDormir({ cargados = [], st = {}, ahora = Date.now(), avisado = {}, abierto = null }) {
    const vivos = new Set([...porTareas(st.tareas), ...conGrupo(conAuto(st))]);
    const quieto = (m) => {
      if (m === abierto || vivos.has(m)) return false;
      if (ahora - (avisado[m] || 0) < REPOSO) return false;
      const e = st["rbEstado_" + m];
      return !e || (!OCUPADO.includes(e.estado) && ahora - (e.t || 0) >= REPOSO);
    };
    const r = [];
    for (const m of cargados) {
      if (!DORMIBLES.includes(m) || r.includes(m)) continue;
      const g = grupoDe(m).filter((x) => DORMIBLES.includes(x));
      if (g.every(quieto)) r.push(...g.filter((x) => cargados.includes(x)));
    }
    return [...new Set(r)];
  }
  const LLAVES_INICIO = ["tareas", "rdConfig", "tiConfig", "wbConfig_hr", "wbAutoAntes_hr", ...Object.values(CONDICIONALES), ...DORMIBLES.map((m) => "rbEstado_" + m)];

  const api = { GRUPOS, DORMIBLES, CONDICIONALES, REPOSO, grupoDe, porLlaves, porTareas, conAuto, alIniciar, paraDormir, LLAVES_INICIO };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else g.DORMIDOS = api;
})(typeof window !== "undefined" ? window : globalThis);
