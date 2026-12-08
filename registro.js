// =====================================================================
// Registro central de robots (Fase 2). ÚNICA fuente de: nombre, rol,
// supervisor (GEO / CRM / GROW / OPS), página, permisos y acciones que se
// pueden pedir por el bus de tareas. Antes esto estaba copiado en 6 lugares
// (robot.js, sv.js ×4, mando.js, apagado.js) y ya no coincidía.
//
// Permisos (qué puede tocar un robot):
//   lee_web       lee páginas de terceros (Propwire, BeenVerified, Zillow…)
//   lee_crm       lee Lofty
//   lee_correo    lee Gmail
//   escribe_crm   crea o cambia leads, etapas, notas o teléfonos en Lofty
//   escribe_correo crea borradores en Gmail (nunca envía)
//   publica       publica en otro sistema (Teams)
//   envia_sms     manda SMS (siempre pasa además por politica-sms.js)
//   envia_correo  manda correos desde Lofty (con tu OK, tope diario y pie legal CAN-SPAM)
//   gasta         gasta créditos o dinero (skip trace, reportes, consultas con tope)
//   borra         borra archivos o listas
//
// Acciones del bus: { id, desc, aprobacion } — aprobacion:true = el bus la deja
// en "esperando aprobación" hasta que el jefe la apruebe en pantalla (Capi no puede).
// =====================================================================
(function (g) {
  const SUPERVISORES = {
    capi: { nombre: "Capi", rol: "Supervisor principal: habla con el jefe, planea y pide aprobaciones" },
    GEO: { nombre: "GEO", rol: "Investigación territorial y prospección" },
    CRM: { nombre: "CRM", rol: "Calidad, organización y sincronización de leads" },
    GROW: { nombre: "GROW", rol: "Seguimiento comercial, SMS y oportunidades" },
    OPS: { nombre: "OPS", rol: "Operaciones, seguridad, pruebas y supervisión técnica" },
  };

  const R = (nombre, rol, supervisor, pagina, permisos, acciones = []) => ({ nombre, rol, supervisor, pagina, permisos, acciones });
  const ROBOTS = {
    // ---- GEO: dónde buscar y qué propiedades ----
    ra: R("Radar", "Junta señales de venta por ZIP (OC y LA) con ritmo humano", "GEO", "radar.html", ["lee_web"]),
    te: R("Termi", "Califica las zonas de 0 a 100", "GEO", "termi.html", ["lee_web"]),
    pw: R("Propi", "Busca domicilios en Propwire", "GEO", "pw.html", ["lee_web"],
      [{ id: "buscar", desc: "Buscar una zona en Propwire y recolectar domicilios (entrada: zona, paginas, tope)", aprobacion: false, boton: "run" }]),
    pr: R("Prope", "Saca del registro del condado las HECM en ejecución (herederos)", "GEO", "pr.html", ["lee_web"]),
    hr: R("Heri", "Busca HECM (Celink / HUD) con Notice of Default", "GEO", "hr.html", ["lee_web", "gasta"],
      [{ id: "buscar", desc: "Buscar hipotecas inversas en ejecución en Orange County (entrada: dias, tope)", aprobacion: false, boton: "run" }]),
    // ---- CRM: filtrar, enriquecer, subir y limpiar leads ----
    ch: R("Chequi", "Revisa que no estén ya en Lofty", "CRM", "ch.html", ["lee_crm"],
      [{ id: "revisar", desc: "Revisar ahora en Lofty los domicilios pendientes", aprobacion: false, boton: "run" }]),
    ch3: R("Chequi 3", "Revisa en Lofty las HECM de Heri", "CRM", "ch3.html?linea=hr", ["lee_crm"],
      [{ id: "revisar", desc: "Revisar ahora en Lofty las HECM pendientes", aprobacion: false, boton: "run" }]),
    bv: R("Veri", "Busca los dueños en BeenVerified", "CRM", "bv.html", ["lee_web", "gasta"], [{ id: "ciclo", desc: "Ciclo de búsqueda en BeenVerified (entrada: maxPestanas)", aprobacion: false, boton: "cycle" }]),
    bv2: R("Veri 2", "Busca en BeenVerified los leads de Acti", "CRM", "bv.html?linea=ac", ["lee_web", "gasta"], [{ id: "ciclo", desc: "Ciclo de búsqueda en BeenVerified (entrada: maxPestanas)", aprobacion: false, boton: "cycle" }]),
    bv3: R("Veri 3", "Busca en BeenVerified a los herederos (HECM)", "CRM", "bv.html?linea=hr", ["lee_web", "gasta"], [{ id: "ciclo", desc: "Ciclo de búsqueda en BeenVerified (entrada: maxPestanas)", aprobacion: false, boton: "cycle" }]),
    ow: R("Owny", "Saca owner y teléfonos", "CRM", "owners.html", ["lee_web"], [{ id: "leer", desc: "Leer los reportes de BeenVerified pendientes (entrada: vivo, auto, cerrarLeidas)", aprobacion: false, boton: "btnBV" }]),
    ow2: R("Owny 2", "Lee los reportes de los leads de Acti", "CRM", "owners.html?linea=ac", ["lee_web"], [{ id: "leer", desc: "Leer los reportes de BeenVerified pendientes (entrada: vivo, auto, cerrarLeidas)", aprobacion: false, boton: "btnBV" }]),
    ow3: R("Owny 3", "Lee los reportes de las HECM", "CRM", "owners.html?linea=hr", ["lee_web"], [{ id: "leer", desc: "Leer los reportes de BeenVerified pendientes (entrada: vivo, auto, cerrarLeidas)", aprobacion: false, boton: "btnBV" }]),
    wb: R("Wibi", "Pasa a Lofti los leads de Propwire (tag ciudad + propwire)", "CRM", "wibi.html", ["lee_web", "lee_crm"],
      [{ id: "leer", desc: "Leer en Propwire los owners de una lista que limpió Carpi (entrada: carpeta); no sube nada", aprobacion: false, boton: "run" }]),
    wb3: R("Wibi 3", "Skip trace en Propwire de las HECM", "CRM", "wb.html?linea=hr", ["lee_web", "gasta"]),
    cp: R("Carpi", "Limpia el CSV de Propwire y te da el archivo para importar", "CRM", "carpi.html", ["lee_crm", "borra"]),
    lf: R("Lofti", "Limpia y sube los leads a Lofty", "CRM", "lofty.html", ["lee_crm", "escribe_crm"],
      [{ id: "subir", desc: "Crear en Lofty los leads listos (entrada: soloUno = solo 1 de prueba)", aprobacion: true }]),
    ac: R("Acti", "Actualiza leads que ya están en Lofty", "CRM", "ac.html", ["lee_crm", "escribe_crm"],
      [{ id: "traer", desc: "Traer leads de una etapa de Lofty y actualizarles owner, teléfonos y tag (entrada: etapa, tag, ciudad, tanda)", aprobacion: true, boton: "traer" }]),
    li: R("Limpi", "Limpia todo el CRM (sellers y buyers)", "CRM", "li.html", ["lee_crm", "escribe_crm"],
      [{ id: "limpiar", desc: "Correr la limpieza del CRM (mueve a No Active Plans los que cumplen)", aprobacion: true, boton: "run" }]),
    zb: R("Zeta", "Lee los leads de zBuyer en Gmail y los compara con Lofty", "CRM", "zb.html", ["lee_correo", "lee_crm"],
      [{ id: "revisar", desc: "Revisar ahora los correos de zBuyer y compararlos con Lofty", aprobacion: false, boton: "run" }]),
    rd: R("Redi", "Redacta el borrador de reclamo a zBuyer", "CRM", "rd.html", ["lee_crm", "escribe_correo"]),
    // ---- GROW: contacto y seguimiento ----
    tx: R("Texi", "Manda SMS a los leads Seller que escojas", "GROW", "tx.html", ["lee_crm", "escribe_crm", "envia_sms"]),
    ry: R("Rayo", "Llega antes que Anna a los leads nuevos: SMS, email y cola de Marki (con tu OK o automático)", "GROW", "ry.html", ["lee_crm", "escribe_crm", "envia_sms"]),
    t2: R("Texi 2", "Manda SMS a leads Seller desde OTRA cuenta de Lofty (su propio número)", "GROW", "t2.html", ["lee_crm", "escribe_crm", "envia_sms"]),
    ml: R("Maili", "Manda correos de The Irvine Realtors desde Lofty a los leads que escojas (cuenta de Texi 2), con tu OK", "GROW", "ml.html", ["lee_crm", "envia_correo"]),
    rm: R("Remi", "Revisa quién respondió, abrió o se dio de baja de los correos de Maili (solo lee; nota opcional en Lofty)", "GROW", "rm.html", ["lee_crm", "escribe_crm"],
      [{ id: "revisar", desc: "Revisar en Lofty quién respondió o abrió los correos de Maili (no manda nada)", aprobacion: false, boton: "run" }]),
    cm: R("Cemi", "Manda el CMA por SMS a todos los leads Warm una vez cada mes (Send CMA de Lofty), sin parar entre tandas", "GROW", "cm.html", ["lee_crm", "escribe_crm", "envia_sms"],
      [{ id: "armar", desc: "Armar la lista de leads a los que les toca CMA este mes (no manda nada)", aprobacion: false, boton: "buscar" }]),
    cb: R("Compri", "Manda SMS a los leads Buyer que escojas (misma cuenta de Lofty que Texi)", "GROW", "cb.html", ["lee_crm", "escribe_crm", "envia_sms"]),
    rs: R("Resi", "Lee las respuestas a los SMS de Texi y Compri (su cuenta de Lofty) y da seguimiento", "GROW", "rs.html", ["lee_crm", "escribe_crm", "envia_sms"],
      [{ id: "revisar", desc: "Revisar las respuestas a los SMS (no manda nada; deja notas en Lofty si están prendidas)", aprobacion: false, boton: "run" }]),
    rc: R("Resi 2", "Lee las respuestas a los SMS de Texi 2 (la otra cuenta de Lofty) y da seguimiento", "GROW", "rc.html", ["lee_crm", "escribe_crm", "envia_sms"],
      [{ id: "revisar", desc: "Revisar las respuestas a los SMS de Texi 2 (no manda nada; deja notas en Lofty si están prendidas)", aprobacion: false, boton: "run" }]),
    al: R("Marki", "Agente Lofty: marca a los leads, manda SMS y mueve el pipeline", "GROW", "al.html", ["lee_crm", "escribe_crm", "envia_sms"]),
    ti: R("Timi", "Manda a Teams la captura del reclamo", "GROW", "ti.html", ["publica"]),
    // ---- Fase 4: robots nuevos (todos SOLO LEEN; ninguno escribe en Lofty ni manda nada) ----
    va: R("Vali", "Valida teléfonos y datos de los leads antes de subirlos", "CRM", "va.html", [],
      [{ id: "revisar", desc: "Revisar los lotes listos para Lofti (números falsos, repetidos, datos faltantes)", aprobacion: false, boton: "run" }]),
    pu: R("Punti", "Califica de 0 a 100 a qué leads atender primero", "GROW", "pu.html", [],
      [{ id: "puntuar", desc: "Calificar los leads por subir y los que contestaron SMS", aprobacion: false, boton: "run" }]),
    cu: R("Cumpli", "Audita el cumplimiento de los SMS y los ajustes riesgosos", "OPS", "cu.html", [],
      [{ id: "auditar", desc: "Auditar los SMS de los últimos días y los ajustes actuales", aprobacion: false, boton: "run" }]),
    qa: R("Qai", "Revisa la salud técnica de la extensión", "OPS", "qa.html", [],
      [{ id: "revisar", desc: "Revisar almacenamiento, tareas, llaves, errores y agentes", aprobacion: false, boton: "run" }]),
    an: R("Ana", "Saca los números: SMS, respuestas, leads, tareas y errores", "OPS", "an.html", [],
      [{ id: "calcular", desc: "Calcular las métricas de los últimos días", aprobacion: false, boton: "run" }]),
    // ---- Fase 7: Navi maneja Brave con Browser Use por un puente local (solo recetas fijas) ----
    nv: R("Navi", "Maneja tu Brave con Browser Use (puente local): baja fotos y datos de listings de Homes.com", "OPS", "navi.html", ["lee_web"],
      [{ id: "receta", desc: "Correr una receta del puente de Browser Use (entrada: receta y params); solo recetas de la lista del puente", aprobacion: false }]),
    // ---- Fase A del puente: servicios que corren solos en la Mac aunque Brave esté cerrado ----
    sp: R("Puente", "Servicios que trabajan solos en tu Mac aunque Brave esté cerrado (Mac despierta, salud de las llaves de Lofty)", "OPS", "sp.html", ["lee_crm"],
      [{ id: "revisar", desc: "Revisar el puente y sus servicios", aprobacion: false, boton: "run" }]),
    // ---- Supervisor principal ----
    sv: R("Capi", "Coordina a los agentes y te habla", "capi", "sv.html", []),
  };

  const nombre = (id) => (ROBOTS[id] && ROBOTS[id].nombre) || id;
  const accion = (robot, id) => ((ROBOTS[robot] && ROBOTS[robot].acciones) || []).find((a) => a.id === id) || null;
  const deSupervisor = (s) => Object.keys(ROBOTS).filter((id) => ROBOTS[id].supervisor === s);
  const ids = (sinCapi = true) => Object.keys(ROBOTS).filter((id) => !sinCapi || id !== "sv");
  const acciones = () => ids().flatMap((r) => (ROBOTS[r].acciones || []).map((a) => ({ robot: r, ...a })));

  g.REGISTRO = { SUPERVISORES, ROBOTS, nombre, accion, deSupervisor, ids, acciones };
  if (typeof module !== "undefined") module.exports = g.REGISTRO;
})(globalThis);
