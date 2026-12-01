# Meta de envío de SMS (v1.104.0)

En **Texi, Texi 2 y Compri** puedes decir cuántos SMS mandar y en cuánto tiempo, por ejemplo **200 SMS en 4 horas**
o **1,000 SMS en 3 días**. El robot reparte los envíos parejo en ese tiempo y se detiene al llegar a la meta.

## Cómo se usa
1. En la pantalla del robot, marca **Meta de envío** y escribe la cantidad, el tiempo y si son horas o días.
2. Abajo te dice el ritmo que va a llevar ("Un SMS cada ~72 s") y a qué hora terminaría.
3. Arma la lista y dale **Revisar y mandar** como siempre. La confirmación te recuerda la meta.

## Cómo reparte
- Espera entre SMS = **tiempo útil que queda ÷ SMS que faltan**, con un poco de azar para que no salgan como reloj.
- **Nunca más rápido que uno cada 6 segundos.** Si la meta no cabe en el tiempo, te avisa cuántos sí alcanzan.
- **Se ajusta sola:** si va atrasado acelera; si va adelantado, espera más.
- **Solo cuenta las horas en que se puede mandar** (8:00–21:00 de California). "4 horas" empezando a las 7 pm son solo 2
  horas útiles, y la pantalla te lo dice.
- **Fuera de horario espera y sigue sola** al día siguiente mientras la meta no venza (útil con metas en días).
- **Cuenta mensajes:** si un lead tiene dos números de California, son dos SMS de la meta.

## Cuándo termina
Cuando manda los SMS de la meta, cuando se acaba el tiempo, cuando se acaban los leads marcados, o cuando le das Parar.
Los leads que no alcanzaron a salir se quedan en la lista, sin mandar.

Si la paras o cierras la pestaña, la meta **queda guardada**: al volver a mandar sigue donde iba, hasta que venza.
**Reiniciar meta** la borra para empezar de cero.

## Lo que no cambia
Todas las reglas de siempre siguen aplicando a cada SMS: bajas, horario, Cerebro, paquete mensual de la cuenta y la
revisión de opt-out en Lofty. La meta solo decide **cuándo** sale el siguiente.

La pestaña del robot (o el Centro de Mando) debe quedar abierta mientras corre.

## Archivos
`meta-sms-core.js` (reglas), `tx.js` y las cajas en `tx.html`, `t2.html` y `cb.html`.
Pruebas: `tests/meta-sms.test.js` y `tests/e2e/horario.e2e.js`.
