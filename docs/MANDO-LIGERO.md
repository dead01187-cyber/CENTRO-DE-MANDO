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
