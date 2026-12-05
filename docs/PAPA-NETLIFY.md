# App de mi papá en Netlify (v1.118.0)

Es la misma app de tu papá (nombre del lead, domicilio, precio y sus números), pero en una dirección de internet
como `https://llamadas-papa.netlify.app`. **Tu papá no necesita estar en tu WiFi ni tener Tailscale.**

## Cómo funciona (en sencillo)

```
Marki (tu Mac) ──► puente ──https + llave──► Netlify (buzón) ◄──código / su llave── celular de tu papá
```

- Tu Mac **manda** a Netlify el lead que Marki está marcando. Netlify no le puede mandar órdenes a tu Mac.
- Netlify guarda **un solo registro**: lo de ahorita. Si Marki deja de mandar (1 minuto), ya no se enseña; al **Apagar** se borra.
- Tu papá se conecta con el código de 6 dígitos que sale en Marki (un solo uso, 10 minutos, 5 intentos).
- Para no gastar de más, tu Mac solo manda cuando cambia el lead (y un aviso cada 20 s), y el celular de tu papá
  solo pregunta cada 3 s **mientras tiene la pantalla prendida**.
- Las llaves: la de subir (`PAPA_LLAVE`) vive en tu Mac (`~/.navi/papa.json`, permisos 600) y en la configuración
  de Netlify. **Nunca en el código, en el repo ni en el chat.** De la llave del celular de tu papá, Netlify solo guarda su huella.

## Ponerla en Netlify (una sola vez, ~10 minutos)

1. Entra a <https://app.netlify.com> con tu cuenta (o crea una gratis).
2. **Add new project → Import an existing project → GitHub** y dale permiso al repo `CENTRO-DE-MANDO`.
3. Configúralo así:
   - **Branch to deploy:** `resi-celular` (cuando lo pasemos a `main`, cámbialo a `main`).
   - **Base directory:** `papa-netlify`
   - Lo demás déjalo como viene (lo lee de `papa-netlify/netlify.toml`).
4. **Deploy**. Netlify te da una dirección; cámbiale el nombre en **Project configuration → Change project name**
   (por ejemplo `llamadas-rubio-papa`). Usa un nombre que no sea obvio.
5. En Marki (Centro de Mando) → tarjeta **"Celular de mi papá"** → **Prender** → en **"Desde donde sea (Netlify)"**
   pega la dirección (`https://….netlify.app`) → **Guardar**. Va a decir "⚠ … PAPA_LLAVE": es normal, falta el paso 6.
6. Clic en **"Copiar llave para Netlify"**. En Netlify: **Project configuration → Environment variables → Add a variable**:
   - Key: `PAPA_LLAVE`
   - Value: pega (Cmd+V). Marca que es secreta si te lo ofrece.
7. En Netlify: **Deploys → Trigger deploy → Deploy project** (para que tome la llave).
8. En Marki dale **Probar**: debe decir **"✓ Netlify recibe a Marki"**.
9. En el celular de tu papá abre la dirección de Netlify, que escriba el código de 6 dígitos, y en Safari
   **Compartir → Agregar a pantalla de inicio**. Listo.

## Si algo no funciona

| Marki dice | Qué hacer |
|---|---|
| ⚠ Netlify contestó 503: revisa PAPA_LLAVE | Falta la variable `PAPA_LLAVE` en Netlify, o no volviste a publicar (paso 7). |
| ⚠ Netlify contestó 401 | La llave de Netlify no es la de tu Mac: copia otra vez (paso 6) y vuelve a publicar. |
| ⚠ no pude llegar a Netlify | Revisa el internet de la Mac y que la dirección sea la de tu app. |
| Tu papá ve "Marki no está trabajando ahora" | Marki está parada o la tarjeta está apagada. |

- **Desconectar su celular** (en Marki) también lo desconecta de Netlify: tendrá que poner un código nuevo.
- ¿Ya no la quieres? Borra la dirección en Marki y dale Guardar; en Netlify puedes borrar el proyecto.

## Costo

El plan gratis de Netlify tiene límites de uso por mes. Con Marki trabajando unas horas al día debería alcanzar,
pero si Netlify te avisa que te acercas al límite, dime y bajamos la frecuencia.

## Archivos

- `papa-netlify/logica.mjs` — el buzón (subir, emparejar, llamada).
- `papa-netlify/netlify/functions/papa.mjs` — la función de Netlify (usa Netlify Blobs para el registro).
- `papa-netlify/public/index.html` — la página; se genera de `puente/papa.py` con `python3 papa-netlify/hacer-pagina.py`.
- Pruebas: `tests/papa-netlify.test.js`, `tests/puente/test_papa.py` y `tests/e2e/papa-netlify.e2e.js`.
