# Prope con el registro del condado (v1.119.0)

**Qué cambió:** Prope ya **no usa Properant**. Ahora lee el **registro del condado de Orange County**
(Clerk-Recorder, `cr.occlerkrecorder.gov`, el registro oficial y gratis). Es la misma fuente que ya usaba Heri.

## Cómo trabaja Prope ahora

1. **Avisos.** Lee los avisos de ejecución grabados en los últimos *N* días (30 por defecto):
   Notice of Default, Notice of Trustee Sale y Notice of Sale.
2. **Dueños.** Toma como dueño el nombre del aviso (así lo indexa el registro: APELLIDO NOMBRE).
   Se salta las compañías, los bancos y los HOAs.
3. **¿Hipoteca inversa?** Busca a cada dueño en el registro, a ritmo humano (pausa entre consultas).
   Se queda con los que tienen un *trust deed* a favor de HUD ("U S A HOUSING & URBAN DEV") o de un lender
   de hipotecas inversas, **sin** reconveyance después (sin pagar).
4. **HOA.** Si el aviso es del HOA, lo marca aparte: hay hipoteca inversa, pero el remate no es de ella.
5. **Sucesión.** Solo cuentan los documentos de muerte o probate **posteriores** a la hipoteca inversa,
   o un Estate a nombre del dueño. Un Affidavit of Death anterior es del cónyuge que murió antes.
6. **A Heri.** Deja los casos en `prCasos` (con `fuente: "registro"`) y le pide a Heri que los procese.

## Lo que hace Heri con los casos de Prope

- El registro **no trae el domicilio**. Heri lo busca en BeenVerified (Paso 2), como con sus propios casos,
  y luego los manda al brazo HECM (Paso 3).
- Prope y Heri comparten la memoria de dueños ya revisados (`hrRec`, 30 días): nadie consulta dos veces lo mismo.
- El Paso 2a de Heri (buscar la casa en Properant) quedó **apagado**. Solo corre si alguien pone
  `hrConfig.usarProperant = true` a mano.
- Los casos viejos de Properant salen de la lista de Prope. Heri conserva lo que ya había recibido.

## Archivos

| Archivo | Qué es |
|---|---|
| `registro-oc.js` | Núcleo del registro compartido por Prope y Heri: consulta en la página, `clasificar`, `probateDe`, `nombreDueno` (`window.RegOC`). |
| `pr.js` / `pr.html` | Prope: avisos → dueños → clasificación → `prCasos` → Heri. Campos: días, máximo de dueños nuevos por vuelta, pausa, pasar a Heri, buscar solo cada 3 días. |
| `hr.js` | Heri acepta casos sin domicilio (`fuente: "registro"`) y no usa Properant salvo `usarProperant`. |

## Reglas que se respetan

- Ritmo humano: pausa de 2 a 30 s (4 s por defecto, al azar hasta el doble) entre consultas al registro.
- Tope de dueños nuevos por vuelta (60 por defecto); los demás siguen en la próxima vuelta.
- Solo lee el registro público. No crea cuentas, no mete contraseñas y no escribe en ningún lado.
- Lofti sigue esperando el OK del jefe antes de subir algo a Lofty.

## Pruebas

- `tests/prope-registro.test.js`: `clasificar`/sucesión y una vuelta completa de Prope con un registro falso
  (compañías fuera, HOA aparte, sucesión posterior, memoria compartida, nada de Properant).
- `tests/e2e/prope-registro.e2e.js`: Prope y Heri cargan en Chromium sin errores.
