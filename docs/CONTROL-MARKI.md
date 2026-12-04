# Control de Marki desde el celular (v1.100.0)

Una página con cuatro botones —**Iniciar, Parar, Contestó, Saltar lead**— que abres en el navegador del celular para
manejar a Marki sin estar frente a la Mac. Hacen exactamente lo mismo que los botones de la pantalla de Marki.

## Cómo se usa
1. En la Mac, abre **Marki** → caja **"Control desde tu celular"** → **Prender**.
2. En el celular (misma WiFi), abre la dirección que aparece ahí, por ejemplo `http://192.168.1.20:8766`.
3. Escribe el **código de 6 dígitos** que muestra Marki. Vale 10 minutos y sirve una sola vez.
4. Listo: el celular queda conectado. Puedes guardar la página en la pantalla de inicio.

El celular ve el **nombre del lead**, lo que Marki está haciendo y los contadores (terminados, SMS, llamadas,
contestaron). **Nunca** ve teléfonos ni domicilios.

## Lo que necesita
- El **puente** instalado y con su clave puesta (pestaña Puente). Si actualizas con `actualizar.sh`, se reinstala solo.
- El **Centro de Mando abierto** en Brave: Marki es quien obedece las órdenes.
- Celular y Mac en la **misma WiFi**.

## Seguridad
El puente normal sigue escuchando solo dentro de la Mac (127.0.0.1). Para el celular se abre **otro** servidor, aparte
y chiquito (puerto 8766), **solo cuando lo prendes**:

- Solo contesta a aparatos de la red local.
- Solo sabe 4 órdenes fijas. No da acceso a llaves, recetas, Cerebro ni Rayo.
- Pide la llave que el celular recibió al emparejarse. 8 intentos fallidos bloquean a ese aparato 5 minutos; 5 códigos
  mal cancelan el código.
- **"Desconectar celulares"** cambia la llave: todos tienen que emparejarse de nuevo.
- Va por `http` (sin candado). Está bien en la WiFi de tu casa u oficina; **no lo prendas en una WiFi pública**.

## Iniciar desde el celular
Si Marki tiene los SMS prendidos, en la Mac pide confirmación antes de arrancar. Desde el celular esa confirmación se
hace **en el celular** ("Marki va a marcar y a MANDAR SMS… ¿Empezar?") y en la Mac ya no pregunta.

## Archivos
`puente/control.py` (servidor del celular y su página), endpoints `/control/*` en `puente/puente.py`, la caja en
`al.html` y el enlace en `al.js`. Pruebas: `tests/puente/test_control.py` y `tests/e2e/control-marki.e2e.js`.

## v1.117.0 · Quitar números malos y "Mover a No Active Plans"

- Mientras Marki trabaja un lead, en el iPhone salen sus números **solo con los últimos 4 dígitos** (`•••-0182`), cada uno con un botón rojo **Quitar**.
  Pregunta antes; luego Marki lo borra del lead en Lofty (igual que el botón "Borrar" de la Mac) y ya no se le marca ni manda SMS.
  - El puente solo acepta quitar un número del lead que Marki tiene en pantalla en ese momento, y solo si coinciden los 4 dígitos.
  - Si el lead ya cambió, o hay dos números que terminan igual, Marki no borra nada y lo dice en su bitácora (ese caso se hace en la Mac).
- El botón **"Contestó"** ahora es **"Mover a No Active Plans"**: pregunta antes y, al colgar, Marki pasa el lead a *No Active Plans* (quita el tag, como siempre).
- Pruebas: `tests/puente/test_control.py` (validación de la orden) y `tests/e2e/control-quitar.e2e.js` (de punta a punta).
