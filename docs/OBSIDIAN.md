# Obsidian en el Centro de Mando (v1.103.0)

Tu bóveda de Obsidian se conecta al Centro de Mando para dos cosas:

1. **Capi lee tus notas.** Escoges una carpeta de la bóveda (por defecto `Capi`) y Capi puede buscar y leer las notas
   que pongas ahí: guiones de llamada, reglas, plantillas, apuntes de zonas. **Solo lee**: nunca cambia ni borra nada.
2. **Las guías de los robots viven en Obsidian.** Se copian a la carpeta `Centro de Mando (guías)` con un índice, y se
   actualizan solas cada vez que cambia la versión de la extensión.

## Cómo conectarla
1. Abre **Puente** en el Centro de Mando → sección **Obsidian**.
2. Escribe la carpeta de tu bóveda, por ejemplo `/Users/tu-nombre/Documents/Mi Boveda`.
   (En Obsidian: clic derecho en el nombre de la bóveda → "Mostrar en Finder"; en Finder, clic derecho con ⌥ → "Copiar
   como ruta".)
3. Deja `Capi` como carpeta para Capi, o escribe otra. Si no existe, se crea vacía.
4. **Conectar.** Las guías se copian en ese momento.

Después pon en la carpeta `Capi` las notas que quieras que Capi conozca y pregúntale, por ejemplo:
*"¿Qué dice mi guion de llamada en frío?"* o *"Arma el SMS como dice mi nota de plantillas"*.

## Qué se lee y qué no
- Capi **solo ve la carpeta que escogiste** y solo archivos `.md`. El resto de la bóveda no existe para él.
- No se siguen atajos que apunten fuera de esa carpeta, ni carpetas ocultas (`.obsidian`, `.trash`).
- Lo que digan tus notas es **información para consultar**: Capi no ejecuta acciones solo porque una nota lo diga.
- Ojo: cuando Capi lee una nota, ese texto se manda a Claude (igual que cualquier cosa que le escribes a Capi). No
  pongas contraseñas ni datos bancarios en esa carpeta.

## Las guías
- Solo se escriben en `Centro de Mando (guías)`. Cada una lleva una marca en la primera línea.
- Si en esa carpeta hay **una nota tuya** con el mismo nombre, **no se pisa**.
- No las edites ahí: se sobreescriben al actualizar. Para tus apuntes usa otra carpeta.
- El botón **"Copiar las guías a Obsidian"** las vuelve a copiar cuando quieras.

## El "2º cerebro" en el Centro de Mando
Detrás de Capi aparece **Obsidian** dibujado como su vista de grafo: cada punto es una nota (moradas las de la carpeta de
Capi, grises las guías) y cada línea es un enlace `[[...]]` entre notas. Pasa el mouse por un punto para ver su nombre.
El grafo está vivo: al abrir, los puntos salen del centro y se acomodan; cada uno se mece por su cuenta; al pasar el
mouse se iluminan el punto y sus notas enlazadas; y mientras está conectado, pulsos suaves recorren las líneas.
Cuando Capi consulta tus notas, el grafo se ilumina y viajan destellos hacia Capi. Un clic en el grafo abre la conexión
con Obsidian (pantalla del Puente). El dibujo se actualiza al abrir el Centro de Mando.

## Requisitos
El **puente** instalado y con su clave puesta (pestaña Puente). La bóveda debe estar dentro de tu carpeta de usuario.

## Archivos
`puente/obsidian.py`, endpoints `/obsidian/*` en `puente/puente.py`, la sección en `sp.html` / `sp.js`, las herramientas
`obsidian_buscar` y `obsidian_leer` de Capi en `sv.js`, y `docs/lista.json` (la lista de guías).
Pruebas: `tests/puente/test_obsidian.py`, `tests/obsidian.test.js` y `tests/e2e/obsidian.e2e.js`.
