# Resi y Resi 2 en el celular (v1.109.0)

Para dar seguimiento desde el celular cuando un cliente contesta: ves a quién hay que contestar,
le contestas o lo cierras ("Ya lo atendí"). Funciona **donde sea** con Tailscale (o en la misma WiFi).

## Cómo funciona (sencillo)

- Es la **misma página del Control de Marki**, ahora con dos pestañas: **Marki** y **Resi**.
- Resi y Resi 2 (en tu Mac) le pasan al puente, cada 4 segundos, la lista de "Por atender":
  nombre, categoría, resumen, la plática reciente y el borrador.
- **El celular nunca ve el número completo** (solo `•••0456`), ni el domicilio, ni llaves.
- Cuando picas **Mandar**, el celular **no** manda el SMS: deja la orden en el puente y **tu Mac la manda**
  con las mismas reglas de siempre (horario, Cerebro, bajas/STOP, límites). Te llega "✓ Listo" o "✗ por qué no".
- **Ya lo atendí** = lo mismo que el botón en la Mac: pasa a Cerrados, no manda nada.
- La página **vibra** cuando un cliente escribe algo nuevo (con la página abierta). No hay avisos por Teams.
- Los datos de los clientes viven **solo en memoria** del puente; nunca se escriben en disco y se borran al apagar el control.

## Seguridad

- El control está **apagado** por defecto. Se prende en Marki (botón del Control).
- Solo acepta conexiones de la red local o de **Tailscale** (100.64.0.0/10). Nada de internet abierto.
- El celular se empareja con un **código de 6 dígitos** que ves en la Mac; "Desconectar celulares" lo corta.
- Solo hay dos órdenes: `mandar` y `cerrar`, y solo para clientes que siguen "Por atender". Todo se valida.
- El puente de la Mac (127.0.0.1:8765) sigue igual: con su clave y sin ejecutar código.

## Pasos para dejarlo listo (una sola vez)

1. Instala **Tailscale** en tu Mac (tailscale.com/download) y entra con tu cuenta.
2. Instala **Tailscale** en tu celular (App Store / Play Store) y entra con **la misma cuenta**.
3. Actualiza la extensión y el puente:
   `bash ~/Downloads/CENTRO-DE-MANDO-claude-peaceful-fermi-mfgt13/actualizar.sh resi-celular`
4. En el Centro de Mando abre **Marki** → **Control desde el celular** → **Prender**.
   Ahí sale la dirección de Tailscale (empieza con `http://100.`) y un código.
5. En el celular abre esa dirección, escribe el código y pica la pestaña **Resi**.
   Tip: "Agregar a pantalla de inicio" para tenerla como app.

Para que funcione, la Mac debe estar prendida con el Centro de Mando abierto (Resi y Resi 2 trabajan ahí).

## Pruebas

- `tests/puente/test_control.py`: sin números completos ni domicilio, órdenes validadas y entregadas una vez,
  nada en disco, borrado al apagar, rango de Tailscale, candado de contenido (CSP).
- `tests/e2e/resi-celular.e2e.js`: celular → puente → Resi real → Lofty falso (manda al número elegido, cierra en Resi 2).

## Una cuenta de Lofty para cada Resi (v1.110.0)

- **Resi** = cuenta de **Texi y Compri** (`txKey`). Atiende las respuestas a los SMS de Texi (Sellers) **y** de Compri (Buyers).
  A cada lead le hace las preguntas que le tocan: a los Buyers, cuándo compra, qué busca y su presupuesto.
- **Resi 2** = cuenta de **Texi 2** (`t2Key`, la otra cuenta de Lofty). Atiende las respuestas a los SMS de Texi 2.
  Lee, contesta, deja notas y marca bajas solo en esa cuenta, y respeta el ritmo del número de Texi 2.
- Al actualizar, los casos que Resi 2 tenía de Compri pasan solos a Resi (una sola vez; no se borra nada en Lofty)
  y Resi 2 empieza limpio con la cuenta de Texi 2. Las bajas de cada Resi solo valen para su cuenta.
- En el celular salen como **Resi · Texi y Compri** y **Resi 2 · Texi 2**.

## Con qué nombre se presenta cada Resi (v1.111.0)

- La cuenta de Texi y Compri es la de **Daniel** → **Resi se presenta como Daniel**.
- La cuenta de Texi 2 es la de **Mark** → **Resi 2 se presenta como Mark**.
- Se puede cambiar en Ajustes de cada Resi → "Nombre con el que me presento".

## Mover la etapa (pipeline) desde el celular (v1.112.0)

- Cada caso en el celular muestra **"Etapa en Lofty: …"**.
- Si Resi sugiere otra etapa, sale un botón naranja **"Mover a “Hot” (sugerida)"**.
- También hay una lista **"Mover etapa en Lofty…"** con las etapas que la Mac conoce (Hot, Warm, la de baja y las que ya vio),
  más **"Otra etapa…"** para escribir el nombre exacto.
- Siempre pide confirmación. La orden va a la Mac: la cuenta correcta (Daniel o Mark) cambia la etapa en Lofty,
  la vuelve a leer para comprobar, y deja una nota en inglés ("stage moved from … to … from the phone").
- El puente solo acepta nombres de etapa cortos y sin símbolos raros; no ejecuta nada más.

## Tres pestañas y ajustes de Marki en el celular (v1.113.0)

- Arriba hay tres pestañas: **Marki · Resi · Resi 2**. Cada Resi tiene su pestaña y su globito rojo con los clientes por atender.
  - Resi = Texi y Compri, cuenta de Daniel. Resi 2 = Texi 2, cuenta de Mark.
- En Marki, debajo de los números, hay un bloque corto:
  - **Trabaja:** etapa · tag · tipo (Todos, Sellers o Buyers).
  - **Hace:** Manda SMS / Llama / Llama y manda SMS.
  - **Cambiar** abre una lista de etapas, el tag, y dos selectores (tipo y qué hace). **Guardar** se lo manda a la Mac.
- Solo se puede cambiar con Marki parada. El puente solo acepta esos 4 datos con valores conocidos, y la Mac los vuelve a revisar.
- Resi 2 y Texi 2 (cuenta de Mark) ya no le preguntan a Anna con la llave de Daniel: Anna es de la cuenta principal.
- Prueba nueva: Texi 2 manda con la llave de Mark → el cliente contesta en esa cuenta → Resi 2 lo recibe y Resi (Daniel) no lo ve.

## ¿Resi 2 está recibiendo? Cómo saberlo (v1.114.0)

- En el celular, arriba de la lista de cada Resi, sale:
  - "Revisó Lofty hace X min · 24 h: N respondieron (por atender, bajas, ya contestados)".
  - Si no pudo leer Lofty, el error en rojo (por ejemplo, una llave mala).
- En Resi / Resi 2 en la Mac hay un botón **Probar cuenta**. Dice de quién es la llave, cuántos SMS salieron y entraron en 7 días, y cuántos de esos tiene Resi.
- Ojo: en el celular solo salen los clientes **por atender**. No salen las bajas ("Stop", "Unsubscribe"), ni a los que ya les contestaste tú o Resi sola.
- Plan B: si Lofty no da la lista de entrantes, Resi 2 también revisa a los leads que textéo **Marki**, cuando Marki usa la misma llave (la de Mark).

## Arreglo: no llegaba ningún cliente real al celular (v1.115.0)

- Los IDs de lead reales de Lofty tienen 16 dígitos, y el puente solo aceptaba hasta 15 por seguridad. Por eso descartaba a todos los clientes reales.
  - En las pruebas no se veía porque usaban IDs cortos.
- Ahora acepta hasta 20 dígitos. Las pruebas usan IDs reales de 16 dígitos para que no vuelva a pasar.
- El mensaje "Tienes N por atender" de la Mac ya no cuenta las bajas: da el mismo número que el cuadro "por atender".
