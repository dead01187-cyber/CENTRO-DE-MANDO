# Celular de mi papá (v1.116.0)

Una app aparte, solo para el celular de tu papá. Mientras Marki trabaja, ahí le sale **el lead que Marki está marcando**:

- nombre y domicilio,
- precio de la propiedad (Zestimate o precio de venta, y renta si hay), igual que en Marki,
- **todos sus números completos**, con una marca verde en el que se está marcando,
- y el avance de Marki ("Llamando a…").

Tu papá **solo mira**: la app no tiene botones de órdenes. No puede iniciar, parar ni mover nada.

## Cómo se prende

1. Actualiza: `bash ~/Downloads/CENTRO-DE-MANDO-claude-peaceful-fermi-mfgt13/actualizar.sh resi-celular` (reinstala el puente).
2. En Marki, tarjeta **"Celular de mi papá"** → **Prender**.
3. En el celular de tu papá abre la dirección que sale ahí (por ejemplo `http://192.168.1.20:8767`).
4. Que escriba el código de 6 dígitos. Sirve una sola vez y vence en unos minutos. Su celular se queda guardado.
5. Tip: en Safari, "Compartir → Agregar a pantalla de inicio" para que quede como app.

## Seguridad (en sencillo)

- Es **otro servidor** (puerto 8767), con **otra llave y otro código** que tu control (8766). La llave de tu papá no abre tu control, y la tuya no abre la de él.
- Solo contesta dentro de tu WiFi o por Tailscale. Desde internet no existe.
- Aquí **sí van los números completos** (tu app solo muestra los últimos 4). Por eso: úsalo solo en tu WiFi de casa o por Tailscale, nunca en una red pública.
- No guarda nada: el lead vive solo en la memoria del puente. Si Marki deja de mandar, se borra; al **Apagar**, se borra y el puerto se cierra.
- **Desconectar su celular** cambia la llave: hay que emparejar otra vez.
- El puente no ejecuta nada que llegue del celular: solo hay `GET /`, `POST /emparejar` y `GET /llamada`.
- Quien adivine llaves queda bloqueado 5 minutos.

## Fuera de casa

Tu papá necesita **Tailscale** instalado en su celular con tu misma cuenta. En la tarjeta sale la dirección "Fuera de casa (Tailscale)".

## Pruebas

- `tests/puente/test_papa.py`: llave aparte, solo LAN, sin órdenes, bloqueo, limpieza de datos, se borra al apagar.
- `tests/e2e/papa-celular.e2e.js`: Marki real + puente real + "celular" que ve nombre, precio y números.

## v1.118.0 · También en Netlify

Si tu papá no está en tu WiFi y no quieres instalarle Tailscale, la misma app puede ir en Netlify. Ver `docs/PAPA-NETLIFY.md`.
