# Cemi — CMA mensual a los leads Warm (v1.96.0)

Cemi le manda el CMA por SMS a **todos los leads de la etapa Warm, una vez cada mes**, con el botón **Send CMA**
de la ficha del lead en Lofty.

## El SMS que manda
Uno solo por lead, el mismo que salió de tu Lofty el 23 de noviembre:

> Hi! click on the link for your home value
> (enlace al CMA de su casa, lo pone Lofty)

Lofty propone por defecto un texto más largo ("Hi Joe, Take a look at this comparative market analysis (CMA) that I
prepared for you for …", 249 letras = 2 SMS). Cemi lo cambia por el corto de arriba conservando el enlace: cabe en 1 SMS.
Sin SMS de presentación aparte. Antes de mandar revisa que el "To:" sea un teléfono del lead y que haya un solo enlace
del CMA; si no, omite ese lead. Un envío solo cuenta como hecho si en el historial aparece un SMS de salida **con el enlace del CMA**.

## El camino en Lofty (como lo enseñó el jefe)
1. Ficha del lead → pestaña **Properties** → en la casa ("Home"), botón **⋯** → **Send CMA**.
   Si en el letrero "Creating CMA…" algún paso sale **Fail** (por ejemplo "Retrieving Property Information"), Cemi cierra
   el letrero, **omite ese lead** y sigue con el siguiente (se reintenta en 7 días).
   Lofty muestra **Build CMA** con **3 palomitas**: Cemi espera a que estén las 3 antes de seguir. Si no se completan,
   omite ese lead ("error al crear el CMA").
2. Asistente **Create CMA Report**: Subject → Search (comparables que propone Lofty) → **Estimate** → Presentation.
3. En **Estimate**, todo "Estimated Selling Cost" va en **0**. Lofty trae por defecto **Seller Commission** (un %),
   **Title** y **Property Tax** con valor; Cemi pone 0 en esos tres y en cualquier otro que no venga vacío. Solo sigue si
   todos quedaron en 0 **y** "Estimated Seller Cost" dice **$0**; si no, omite ese lead.
4. Pantalla "The CMA for … has been published" → ícono del globito de texto → ventana **COMPARATIVE MARKET ANALYSIS**
   (From / To / mensaje) → se cambia el mensaje por el corto → **Send**.

### Lo que enseñó la prueba en el Lofty real (29-nov-2026)
- La opción "Send CMA" del menú **crea y publica el CMA sola** y abre en otra pestaña
  `/admin/home/cma/guide/step5?id=…` ("The CMA for … has been published"). No pasa por Subject/Search/Estimate.
- Brave **bloquea** esa pestaña porque el clic lo da un robot. Cemi anota la dirección que pidió Lofty y la abre él.
- Ventana del SMS: `.pop-container` con título "Comparative Market Analysis"; el mensaje es un cuadro editable
  (`.chime-input.textarea`), el destinatario está en `.send-to` y los botones son `button.chime-btn.primary` (Send) y
  `button.chime-btn.invisible` (Cancel).
- Si Lofty avisa **"This number is a Bad Number"** en esa ventana, Cemi omite ese lead (no escoge otro número por su cuenta).
- **Build CMA:** el letrero sale en la **ficha** (no en la pestaña nueva): una lista de pasos, cada uno con un circulito
  girando y luego su palomita. El último se llama "Generating Reports". Cuando están las 3, Lofty abre solo el CMA.
- Para dejar los costos en 0 hay que entrar al paso **3 Estimate** de ese mismo CMA y volver a publicar.

## Estado: listo para el ensayo
Todo el recorrido está programado con los botones reales de Lofty. Falta comprobarlo de punta a punta en tu Lofty:

1. **Ensayo con 1 lead (no manda):** hace TODO (crea el CMA, espera las 3 palomitas, pone los costos en 0, publica,
   abre el SMS y escribe el texto corto) y al final da **Cancel**. Prueba hasta con 3 leads si alguno no sirve
   (por ejemplo, "Bad Number"). Cuando sale completo, se destraban los otros dos botones.
2. **Mandar solo a 1 lead (real):** manda un CMA de verdad al primero de la lista y se detiene. Sirve para ver el SMS.
3. **Empezar y no parar hasta terminar:** la corrida completa.

Lo que aún no se ha visto en el Lofty real: el paso **Presentation** (cómo se llama su botón para publicar) y si Lofty
acepta que un robot escriba en los campos de costo. Si algo de eso no es como se espera, el ensayo se detiene y lo dice.

## A quién: todos, solo Seller o solo Buyer
En los ajustes, "A quién" filtra por el tipo de lead de Lofty: **Todos**, **Solo Seller** o **Solo Buyer**. Un lead que
en Lofty es las dos cosas entra en cualquiera de los dos filtros. Si cambias la etapa o el tipo después de armar la
lista, Cemi pide armarla otra vez antes de dejarte empezar.

## Velocidad (v1.105.0)
- **Ritmo entre leads** (en Ajustes): *Calmado* 45–90 s, *Normal* 20–40 s (por defecto) o *Rápido* 8–18 s. Eso es la pausa
  entre un lead y otro; aparte está el tiempo en las pantallas de Lofty (~35–45 s por lead).
- En cada pantalla Cemi **espera lo justo**: sigue en cuanto Lofty muestra lo que necesita, en vez de esperar un tiempo fijo.
- La revisión del historial (¿salió el SMS?) se hace **durante** la pausa, no después.
- Por lead: ~2 min (calmado), ~1¼ min (normal), ~1 min (rápido). Los 1,785 Warm: ~5, ~3 y ~2½ días de horario hábil.
- Como cambió la forma de recorrer Lofty, **pide un ensayo nuevo** antes de dejar mandar.

## Alcance y continuidad
- Procesa **toda** la lista, del Last Touch más antiguo al más reciente, hasta terminarla. Sin tope de tandas ni de leads.
- Lleva la cuenta en grupos de 20 (lo anota en la bitácora) y **sigue solo** con el siguiente. No pausa ni pregunta.
- "Seguir solo": cada día rearma la lista y les manda a los que ya cumplieron el mes.
- Fuera de horario (8:00–21:00 California) espera y continúa solo cuando abre.

## A quién se salta (anota el motivo y sigue)
Ya recibió su CMA en los últimos 30 días · ya no está en Warm · Lofty no deja textearle · sin teléfono o no es de
California · sin propiedad con domicilio, o con varias y ninguna marcada "Home" · el Cerebro dice que no (SMS en las
últimas 24 h, una persona le escribió, está con Anna) · no hay "Send CMA" o solo aparece "Cloud CMA" · error al crear el CMA.

## No repite el CMA del mes
Antes de crear el CMA, Cemi revisa el historial de SMS del lead en Lofty. Si en los últimos 30 días ya salió un SMS con el
enlace de un CMA de Lofty (lo mandara Cemi, una persona a mano o los robots desde otra computadora), **no le crea otro**:
lo cuenta como "ya tenía su CMA del mes" y le vuelve a tocar 30 días después de ese envío.
Solo revisa SMS: un CMA mandado únicamente por correo no lo ve.

## Nunca manda dos veces
Antes de tocar la pantalla marca al lead como "enviando". Después revisa el historial de SMS **una vez**: si el SMS
aparece → *enviado*; si no → *incierto*. Un *incierto* (o una corrida que se cortó a medias) no se reintenta en todo el mes.

## Cuándo se detiene todo
Solo por un bloqueo general: sesión de Lofty cerrada, llave rechazada, o Lofty falla 3 veces seguidas. Avisa en la
bitácora y en su caja del Mando ("Necesito ayuda") en qué lead y grupo se quedó y cuántos faltan. Al dar **Empezar**
retoma ahí sin repetir a nadie.

## Pendiente
- Calibrar el paso "Send CMA" con la prueba de 1 lead.
- Aviso al celular: hoy solo avisa dentro del Centro de Mando.

## Archivos
`cemi-core.js` (reglas), `cm.html`, `cm.js`; pruebas en `tests/cemi.test.js` y `tests/e2e/cemi.e2e.js`.
