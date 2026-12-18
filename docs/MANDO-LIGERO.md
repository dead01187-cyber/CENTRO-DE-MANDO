# Centro de Mando ligero (v1.107.0)

## Qué cambió

**1. Robots dormidos (menos RAM).** Antes, al abrir el Centro de Mando se cargaban las 41 páginas de los
robots al mismo tiempo, aunque la mayoría estuviera sin hacer nada. Ahora 21 de ellos empiezan **dormidos**
(su tarjeta dice "Dormido" y se ve un poco más tenue) y no gastan memoria hasta que hacen falta.

Duermen al abrir: Chequi, Veri, Owny, Lofti, Wibi (y su línea de HECM: Chequi 3, Veri 3, Owny 3, Wibi 3),
Redi, Timi, Texi, Texi 2, Compri, Maili, Remi, Termi, Vali, Punti, Cumpli y Ana.

Nunca duermen (tienen relojes propios o vigilan todo el tiempo): Capi, Acti (con Veri 2 y Owny 2), Zeta,
Rayo, Cemi, Propi, Carpi, Prope, Heri, Resi, Resi 2, Limpi, Radar, Marki, Qai, Navi, Puente y el Tablero.

Un robot dormido **despierta solo** (y ya no se vuelve a dormir hasta que cierres el Mando) cuando:

| Qué pasa | Quién despierta |
|---|---|
| Abres su tarjeta o su botón en el cajón | ese robot |
| Capi abre, lee o le pica un botón a su pestaña | ese robot |
| El bus tiene una tarea para él (pendiente, esperando tu OK o corriendo) | ese robot y su línea |
| Zeta guarda leads de zBuyer | Redi y Timi |
| Propi o Heri guardan domicilios, o cambia la zona | toda la línea (Chequi → Veri → Owny → Lofti → Wibi) y la de HECM |
| Radar guarda señales nuevas | Termi |
| Al abrir el Mando: quedó trabajando hace menos de 3 h, tiene el modo automático prendido (Redi, Timi, Wibi 3) o tiene tarea en fila | ese robot |

Las líneas despiertan juntas porque se pasan el trabajo entre ellas.

Además del ahorro de memoria, cada vez que un robot guarda algo, Chrome se lo avisa a **todas** las páginas
abiertas. Con la mitad de páginas dormidas, cada aviso (por ejemplo, la lista de domicilios) pesa la mitad:
menos tirones.

**2. Más fluido al moverte.** Mientras arrastras el mapa o haces zoom, las tarjetas quitan el desenfoque del
vidrio un instante (usan un vidrio oscuro fijo) y al soltar regresa. La intensidad del vidrio la sigue mandando
el control "Vidrio" del botón **Fondo** (en 0 es lo más fluido).

**3. Más nítido.** El mapa se coloca en píxeles enteros (antes podía quedar a medio píxel y el texto se veía
borroso) y el texto usa suavizado fino para pantallas Retina.

## Archivos
- `dormidos.js` — las reglas de quién despierta y cuándo (con pruebas en `tests/dormidos.test.js`).
- `mando.html` — los robots dormidos llevan `data-src` en lugar de `src`.
- `mando.js` — `despertar()`, vigilancia del bus y de storage, chip "Dormido", cámara en píxeles enteros.
- `apagar.js` — el interruptor ya no despierta a los dormidos.
- `sv.js` — Capi despierta la pestaña antes de leerla, ponerle un valor o picarle un botón.
- `mando-vidrio.css` — vidrio sin desenfoque mientras se mueve el mapa, robots dormidos tenues, texto nítido.
- Prueba de punta a punta: `tests/e2e/mando-ligero.e2e.js`.

El panel lateral no cambió: ahí siguen cargando todos como antes.

---

# Centro de Mando todavía más ligero (v1.122.0)

**1. Más robots duermen al abrir.** Prope, Heri, Limpi y Radar ahora también empiezan dormidos, **salvo que
tengan prendido su "Buscar solo" / automático** (entonces despiertan al abrir el Mando, como antes).
Heri despierta solo cuando Prope le deja casos (`prPideHeri`).

**2. Vuelven a dormirse.** Antes, un robot que despertaba se quedaba cargado hasta cerrar el Mando. Ahora,
cada 5 minutos el Mando revisa y vuelve a dormir a los que llevan **20 minutos sin hacer nada**. No duerme
ninguno que:
- esté trabajando, pensando, en pausa o pidiendo ayuda (o haya cambiado de estado hace menos de 20 min);
- tenga una tarea viva en el bus (pendiente, esperando tu OK o corriendo);
- esté abierto en el cajón;
- tenga su automático prendido;
- haya sido despertado hace menos de 20 min (por ti, por Capi, por una tarea o porque le llegó trabajo).

Las líneas (Chequi → Veri → Owny → Lofti → Wibi y la de HECM) duermen juntas, y solo si **toda** la línea
está quieta. Un robot dormido despierta igual que siempre: al abrirlo, cuando Capi lo necesita, con una
tarea o cuando le llega trabajo. Los que nunca duermen siguen igual.

**3. El lienzo de estrellas ya no ocupa memoria.** Con el lienzo estilo n8n las estrellas no se dibujan, pero
el lienzo seguía reservado a pantalla completa (en Retina, unos 20 MB). Ahora queda de 1 píxel.

## Archivos
- `dormidos.js` — `CONDICIONALES` (Prope, Heri, Limpi, Radar), `conAuto()`, `paraDormir()` y la regla de `prPideHeri`.
- `mando.js` — `dormir()`, `revisarSueno()` cada 5 min y lienzo de estrellas de 1 px.
- `mando.html` — Prope, Heri, Limpi y Radar con `data-src`.
- Pruebas: `tests/dormidos.test.js` y `tests/e2e/mando-ligero.e2e.js`.

---

# Mando mucho más ligero (v1.123.0)

**1. Las líneas entre robots ahora son SVG.** Antes se dibujaban en un lienzo (canvas) del tamaño de toda la
pantalla. En una pantalla Retina eso reservaba unos 75 MB aunque las líneas casi no cambiaran. Ahora son
dibujos vectoriales: se ven igual de nítidos (con cualquier zoom), la línea activa sigue azul y animada, y
los puntitos de datos siguen viajando de un robot a otro.

**2. Capas fijas solo cuando se mueve el mapa.** El mapa y el cajón le pedían a Chrome una capa de video
propia todo el tiempo ("will-change"). Ahora el mapa la pide solo mientras lo arrastras o haces zoom, y el
cajón ya no la reserva.

## Cuánto ahorra (medido en un Chromium de prueba, pantalla Retina, mismo equipo)

| Versión | Memoria de la extensión con el Mando abierto |
|---|---|
| 1.121 | ~413 MB |
| 1.122 (robots dormidos + estrellas) | ~385 MB |
| 1.123 (líneas SVG + capas) | ~284 MB |

Unos **130 MB menos (−31 %)** que antes, sin quitar ninguna función. Si quieres ahorrar aún más, en
**Fondo → Vidrio** pon el control en 0: quita el desenfoque de las tarjetas (en la prueba, unos 35 MB más).

## Archivos
- `mando.html` — `<svg id="lazos">` en lugar de `<canvas>`.
- `mando.js` — `pintarSvg()` arma las líneas al medir; `dibujarLazosN8n()` solo marca la activa y mueve los puntitos.
- `mando-vidrio.css` — estilos de las líneas SVG y `will-change` solo al mover.
- Prueba: `tests/e2e/mando-ligero.e2e.js` ("Mando ligero 3").

---

# Vidrio apagado de fábrica (v1.124.0)

El desenfoque de las tarjetas (vidrio) ahora viene en **0**. Al actualizar, si tenías el vidrio guardado, se
apaga **una sola vez** (`mandoVidrioApagado124`); después se respeta lo que elijas en **Fondo → Vidrio**.

Medido en el Chromium de prueba (sin tarjeta gráfica): 286 → 280 MB en la extensión. En una Mac el desenfoque
usa sobre todo memoria y trabajo de la tarjeta gráfica (proceso GPU), que esta prueba no mide; ahí el ahorro
suele ser mayor y la pantalla se mueve más fluida.
