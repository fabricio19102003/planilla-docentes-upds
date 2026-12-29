# Notificaciones y avisos push

UPDS Cobija avisa a docentes y estudiantes de lo que les importa. Cada aviso se **guarda primero** en la campana del portal (con contador de no leídos, historial y enlace a la pantalla relacionada) y, si la persona activó las notificaciones, **además** llega como aviso push al celular o al navegador. El push es un extra: si no hay permiso, suscripción, o el envío falla, el aviso sigue en la campana.

## Qué avisos existen

### Docentes (portal docente, enlaces `/portal/...`)

| Aviso | Cuándo se crea | Enlace |
|-------|----------------|--------|
| Facturación publicada (teoría) | Al publicar la facturación del mes; incluye el monto neto de esa persona | `/portal/planilla` |
| Facturación de prácticas publicada | Al publicar la facturación de prácticas; incluye su monto | `/portal/planilla` |
| Se emitió tu contrato | Al emitir una versión **nueva** del contrato. Un contrato sin cambios (devolución idempotente) no avisa | `/portal` |
| Nuevo mensaje de Registro | Cuando Registro responde en el chat del docente. Los mensajes del docente a Registro no avisan | `/portal/chat` |

La facturación publicada mantiene además sus avisos por WhatsApp y correo, sin cambios.

### Estudiantes (portal del estudiante, enlaces `/estudiante/...`; texto neutro «tú», en español y pt-BR según el idioma del portal)

| Aviso | Cuándo se crea | Enlace |
|-------|----------------|--------|
| Guardamos tu elección | El estudiante guarda una elección nueva o cambia de grupo y aún no se envía: dice hasta cuándo completar el primer pago (o que el plazo está detenido; si ya está pagada, que solo falta aprobar el documento) | `/estudiante/rematricula` |
| Plan de pago en revisión | Se abre un ticket **Plan distinto** o **Cobro faltante**: que no pague todavía | `/estudiante/rematricula` |
| Estamos revisando tu pago | Un pago en una plantilla sin concepto detiene el plazo: que no pague todavía | `/estudiante/rematricula` |
| Plan de pago listo | El ticket se cierra (por el reporte o por Registro), o se asigna el concepto que faltaba, y falta pagar. A un extranjero con el documento en revisión se le dice que todavía no pague | `/estudiante/rematricula` |
| Validamos tu pago | La solicitud pasa a *Pendiente* y llega a Registro | `/estudiante/rematricula` |
| Se liberó tu lugar | Un corte completo posterior al plazo libera una solicitud sin ningún pago ni ticket (nombra lo que faltaba, con los mismos nombres que el portal), o Registro libera un plazo vencido (dice que Registro lo liberó, sin el motivo). Ofrece volver a elegir solo si el portal lo permite: la ventana sigue abierta y Registro no cerró el pago como «ya no sirve». Si Registro dejó el pago como usable, dice además cuánto sigue a favor del estudiante | `/estudiante/rematricula` |
| Tu documento venció | Una rematrícula ya pagada no puede avanzar porque venció la aprobación del documento (se abre **Documento vencido con pago**): su pago está seguro, su lugar sigue reservado y que lo suba de nuevo (o que ya se está revisando el nuevo). Una vez por documento vencido | `/estudiante/rematricula` |
| Registro está revisando tu caso | Termina el plazo de una solicitud con algún pago o ticket: su lugar sigue reservado y no debe pagar todavía | `/estudiante/rematricula` |
| Registro te dio más plazo | Registro da más plazo: dice hasta qué día puede pagar (o que todavía no pague si queda otra revisión). Si ya estaba completa, solo recibe **Validamos tu pago** | `/estudiante/rematricula` |
| Mañana vence tu plazo de pago | El día anterior al último día de pago, a quien no completó el primer pago; una vez por plazo | `/estudiante/rematricula` |
| Registro anuló tu solicitud de rematrícula | Registro anula una elección o una solicitud. No incluye el motivo; si estaba pagada dice que revisará el pago con Finanzas | `/estudiante/rematricula` |
| Registro reabrió tu solicitud de rematrícula | Registro reabre una que anuló, una que perdió el lugar con el pago usable o sin decidir, o una que anuló el estudiante con un pago usable | `/estudiante/rematricula` |
| Rematrícula observada | Registro observa la solicitud; incluye el motivo | `/estudiante/rematricula` |
| Rematrícula realizada | Registro marca la solicitud como realizada (ya se puede bajar el comprobante) | `/estudiante/rematricula` |
| Cambió tu grupo principal | Registro cambia el grupo principal de una solicitud todavía no realizada; incluye el motivo | `/estudiante/rematricula` |
| Recibimos tu pedido de cambio | Se crea un cambio sobre una rematrícula realizada. Si lo creó Registro, dice que Registro anotó el cambio | `/estudiante/rematricula` |
| Tu cambio fue realizado | Registro marca el cambio como realizado | `/estudiante/rematricula` |
| Tu pedido de cambio fue rechazado | Registro rechaza el cambio; incluye el motivo | `/estudiante/rematricula` |
| Finanzas revisó tu retiro de materias | Se cierra el ticket **Ajuste por cambio**: dice qué monto se aplica en el período | `/estudiante/rematricula` |
| Documento de identidad aprobado / rechazado | Registro (o la verificación automática, solo para el migratorio) decide el documento migratorio o la cédula; el rechazo incluye el motivo | `/estudiante/rematricula` |
| Documento de identidad en revisión otra vez | Registro reabre un documento ya decidido | `/estudiante/rematricula` |
| Inscripción al curso intensivo realizada | Registro marca la inscripción como realizada | `/estudiante/intensivos` |
| Inscrito en el curso intensivo | El pago llegó a tiempo y el documento está aprobado (al importar un corte, aprobar el documento o solicitar el curso). Con la Cuota 1 en 0 Bs no habla de un pago: dice que no había nada que pagar | `/estudiante/intensivos` |
| Tu documento venció (curso) | Lo mismo con una solicitud pagada de un curso intensivo abierto: su pago está seguro y que suba el documento de nuevo | `/estudiante/intensivos` |
| Mínimo alcanzado | La primera vez que los inscritos pagados cubren el pago docente. A todos los que tienen una solicitud activa, una sola vez | `/estudiante/intensivos` |
| Curso confirmado | Cuando Registro confirma el curso. A todos los que tienen una solicitud activa | `/estudiante/intensivos` |
| Solicitud de curso intensivo anulada | El primer corte posterior al plazo sin pago a tiempo, o Registro anula una solicitud sin pagar (con el motivo). Nunca cuando cancela el propio estudiante | `/estudiante/intensivos` |
| Inscripción al curso intensivo anulada | Registro anula una inscripción ya pagada, o cierra como no utilizable el pago de una solicitud que esperaba; solo dice que revisará el pago con Finanzas | `/estudiante/intensivos` |
| El curso intensivo no se abre | Registro cierra el curso como «no se abre»; a quien pagó se le dice que Registro revisará su pago con Finanzas; a los demás, el motivo (falta de inscritos, o decisión de Registro si ya cubría su costo) | `/estudiante/intensivos` |
| Se abrió la rematrícula | Al llegar la fecha de inicio de la ventana (o al crearla/editarla ya abierta). A **todas las cuentas activas**, una vez por ventana | `/estudiante/rematricula` |
| Recordatorio de rematrícula | 3 días antes del cierre y el último día, solo a quienes **todavía no eligieron** grupo y materias (una solicitud anulada cuenta como no elegida, salvo que Registro tenga su pago o lo haya cerrado como no utilizable, y por eso no pueda volver a elegir; quien espera pago ya eligió). También el día de apertura, si coincide | `/estudiante/rematricula` |
| Respondimos tu consulta | Registro responde una consulta de Soporte del portal; nombra su asunto. Varias respuestas sin leer de la misma consulta son un solo aviso | `/estudiante/ayuda?ticket=…` |
| Tu consulta fue resuelta | Registro la resuelve, o se cierra sola tras 7 días esperando al estudiante. Nombra el asunto. Las consultas de «No puedo entrar» no avisan | `/estudiante/ayuda?ticket=…` |
| Recordatorio de curso intensivo | 3 días antes del cierre de la inscripción y el último día, a los estudiantes a quienes el portal ofrece el curso (materia a recursar o pendiente, sin solicitud) | `/estudiante/intensivos` |

Cuando el estudiante cancela su propio pedido de cambio no se le avisa. En la rematrícula el recorrido normal es: **Guardamos tu elección** → pago → **Validamos tu pago** → **Rematrícula realizada**. Los de plan de pago, lugar liberado y vencimiento solo salen si algo se interpone (ver [Gestión estudiantil](gestion-estudiantil.md)). Cambiar o quitar el concepto de una plantilla **no manda avisos por sí solo**, salvo los de una solicitud que con ese cambio queda completa (**Validamos tu pago**) o la que sale de una revisión que ya se le había avisado (**Plan de pago listo**).

Los avisos programados (apertura, recordatorios y vencimiento del plazo de pago) se envían **una sola vez** por ventana, curso o plazo: el sistema anota cada envío (`notification_markers`), así que reiniciar el servicio no los repite. La fecha es la de Bolivia. Si el servicio estuvo apagado justo el día de un recordatorio, ese recordatorio no se envía después.

## Configuración (una vez)

Web Push firma cada envío con una clave VAPID. Sin las tres variables, UPDS Cobija sigue guardando los avisos en la campana pero no envía push (el worker lo registra una sola vez en el log).

1. Generar el par de claves (en cualquier equipo con Python y `cryptography`, por ejemplo el venv del backend):

   ```bash
   python -c "import base64;from cryptography.hazmat.primitives.asymmetric import ec;from cryptography.hazmat.primitives import serialization as s;k=ec.generate_private_key(ec.SECP256R1());b=lambda x:base64.urlsafe_b64encode(x).rstrip(b'=').decode();print('VAPID_PUBLIC_KEY='+b(k.public_key().public_bytes(s.Encoding.X962,s.PublicFormat.UncompressedPoint)));print('VAPID_PRIVATE_KEY='+b(k.private_numbers().private_value.to_bytes(32,'big')))"
   ```

2. Agregar al archivo de entorno protegido de producción (el mismo de `DEPLOYMENT.md`, nunca en git) las dos líneas impresas y un contacto:

   ```
   VAPID_PUBLIC_KEY=<la clave pública>
   VAPID_PRIVATE_KEY=<la clave privada>
   VAPID_SUBJECT=mailto:soporte@upds.edu.bo
   ```

   `VAPID_SUBJECT` debe empezar con `mailto:` (o ser una URL `https://`). La clave privada nunca se devuelve por la API ni se registra; la pública la sirve la API a los portales (`/api/portal/push/public-key` y `/api/student-portal/push/public-key`).

3. Reiniciar `backend` y `notifications_worker`. **No cambies el par después**: las suscripciones existentes quedan atadas a la clave pública con que se crearon y dejarían de recibir avisos.

## El servicio `notifications_worker`

Es un proceso aparte (como `official_whatsapp_worker`) definido en `deploy/compose.production.yml`:

- Ejecuta `python -m app.workers.notifications_runner`, con la misma imagen y variables que `backend`, `read_only` y healthcheck propio. `deploy/scripts/deploy.sh` lo detiene antes de migrar y lo levanta después; `rollback.sh` lo deja detenido (la imagen anterior puede no tener el módulo).
- Cada ciclo (≈30 s) hace dos cosas: **(1)** guarda los avisos programados que toquen hoy (apertura y recordatorios) y **(2)** envía los push pendientes de la cola `push_outbox`.
- En (1), una vez por día (marca `lapsed_documents:<fecha>`), revisa quién pagó y espera con la aprobación del documento vencida y abre **Documento vencido con pago**. La marca y los tickets van en la misma transacción: si falla se reintenta, y un segundo proceso no los repite. Si el servicio está apagado, los cortes los detectan igual.
- Un push se envía **como máximo una vez por aviso y suscripción**. Si el servicio de push responde 404/410, la suscripción venció y se borra. Cualquier otro error se reintenta con espera creciente (1, 2, 4… minutos, tope 1 hora, 6 intentos) y luego queda como `failed`; un aviso con más de 24 h se descarta sin enviar. Nada de esto toca el aviso guardado.
- Sale a internet por `edge_net`, igual que `backend` (`backend_net` es interna).

Revisar que corre (desde la raíz del repositorio, con el archivo de entorno de producción):

```bash
docker compose --env-file <archivo-de-entorno> --file deploy/compose.production.yml ps notifications_worker
docker compose --env-file <archivo-de-entorno> --file deploy/compose.production.yml logs --tail=50 notifications_worker
```

## Para las personas usuarias

- Cada portal muestra **«Activar notificaciones»**; el permiso del navegador solo se pide tras tocar ese botón (iOS lo exige). Si el navegador lo bloqueó, el portal explica cómo reactivarlo; en iPhone hace falta instalar UPDS Cobija en la pantalla de inicio (iOS 16.4 o superior).
- Un mismo navegador puede tener una suscripción de docente y otra de estudiante a la vez. Al cerrar sesión en un portal se borra la suscripción de ese portal en ese dispositivo.
- Tocar un aviso (push o campana) abre la pantalla relacionada.

## Base de datos

La migración `e2a4c6d8f013` agrega `push_subscriptions`, `student_notifications`, `push_outbox`, `notification_markers` y la columna `notifications.url`. Solo agrega: no cambia filas existentes y su `downgrade` borra lo que creó. Se aplica con el paso de migración habitual del despliegue.
