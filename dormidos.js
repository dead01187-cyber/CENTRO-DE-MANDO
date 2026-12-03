// =====================================================================
// Robots dormidos (v1.107.0): para que el Centro de Mando gaste menos RAM, los robots
// que casi siempre están quietos no se cargan al abrir. Se despiertan (y ya no se duermen
// en toda la sesión) cuando:
//   1. abres su pestaña en el cajón (o Capi la abre / la lee / le pica un botón);
//   2. el bus tiene una tarea viva para ellos (pendiente, esperando OK o corriendo);
//   3. cambia en storage algo que ellos vigilan (por ejemplo, llegan leads de zBuyer → Redi y Timi);
//   4. al abrir el Mando, si quedaron trabajando, con su modo automático prendido o con tarea en fila.
// Las líneas (Chequi→Veri→Owny→Lofti→Wibi y la de HECM) despiertan juntas, porque se pasan el trabajo.
// Aquí solo están las reglas (sin tocar páginas), para poder probarlas.
// =====================================================================
(function (g) {
  const GRUPOS = { geo: ["ch", "bv", "ow", "lf", "wb"], hecm: ["ch3", "bv3", "ow3", "wb3"] };
  const DORMIBLES = [...GRUPOS.geo, ...GRUPOS.hecm, "rd", "ti", "tx", "t2", "cb", "ml", "rm", "te", "va", "pu", "cu", "an"];
  const grupoDe = (m) => Object.values(GRUPOS).find((x) => x.includes(m)) || [m];

  // llave de storage que cambió → a quién despierta
  const REGLAS = [
    [/^zbLeads$/, ["rd", "ti"]],
    [/^(addresses|zone|chActivo|ch3Config|chDestino|bvPendientes|bvState|lote|carpiCarpetas)/, [...GRUPOS.geo, ...GRUPOS.hecm]],
    [/^(hrCasos|wbPausa)$|_hr$/, GRUPOS.hecm],
    [/^radar(Data|Zips)$/, ["te"]],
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
  // al abrir el Mando: st = lo que hay en storage (tareas, rbEstado_*, configuraciones)
  function alIniciar(st, ahora = Date.now()) {
    const r = [...porTareas(st.tareas)];
    for (const m of DORMIBLES) { // quedó a medio trabajo hace poco (3 h)
      const e = st["rbEstado_" + m];
      if (e && OCUPADO.includes(e.estado) && ahora - (e.t || 0) < 3 * 3600e3) r.push(m);
    }
    if ((st.rdConfig || {}).auto) r.push("rd");
    if ((st.tiConfig || {}).auto) r.push("ti");
    if ((st.wbConfig_hr || {}).auto || st.wbAutoAntes_hr) r.push("wb3");
    return conGrupo(r);
  }
  const LLAVES_INICIO = ["tareas", "rdConfig", "tiConfig", "wbConfig_hr", "wbAutoAntes_hr", ...DORMIBLES.map((m) => "rbEstado_" + m)];

  const api = { GRUPOS, DORMIBLES, grupoDe, porLlaves, porTareas, alIniciar, LLAVES_INICIO };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else g.DORMIDOS = api;
})(typeof window !== "undefined" ? window : globalThis);
