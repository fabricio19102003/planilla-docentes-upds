# API de integración con el sistema de exámenes

El sistema de exámenes («UPDS Cobija · Exámenes») consume esta API de servidor a servidor. Vive bajo
`/api/integrations/exams/v1/` y solo la usa el servidor del sistema de exámenes: ninguna pantalla la llama.

## Autenticación

Cada petición lleva dos cabeceras y se firma con el secreto compartido `EXAMS_INTEGRATION_SECRET`:

| Cabecera | Valor |
|---|---|
| `X-Exams-Timestamp` | Segundos Unix (UTC) en que se firmó. Se acepta ±300 s. |
| `X-Exams-Signature` | HMAC-SHA256, en hexadecimal, de `<ts>.<MÉTODO>.<ruta>.<sha256-hex(cuerpo)>`. |

- `<ruta>` es la ruta **con la query exacta como se envía** (`/api/integrations/exams/v1/courses/12/roster?section=A`).
- Un cuerpo vacío (GET) se hashea como la cadena vacía.
- La comparación es en tiempo constante.
- Sin secreto configurado: `503 {"detail": "integración no configurada"}`. Firma ausente, mala o vencida: `401 {"detail": "Firma inválida"}`.

Vector de prueba (los dos lados deben obtener el mismo hexadecimal):

```
secreto   = test-secret
ts        = 1700000000
método    = GET
ruta      = /api/integrations/exams/v1/courses/12/roster?section=A
cuerpo    = (vacío)
mensaje   = 1700000000.GET./api/integrations/exams/v1/courses/12/roster?section=A.e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
firma     = 362d268eab3f17e092df548ce8ca4bcf49f5fdd9576bf07cf4403a035d2eb865
```

## Endpoints

### `GET teachers/{ci}/courses`

Cursos del docente en el período activo (designaciones / carga efectiva). Un docente sin designaciones devuelve `[]`.

```json
[{
  "designation_id": 12, "subject": "ANATOMÍA HUMANA II", "semester": "TERCERO", "group_code": "M-1", "period": "II/2026",
  "sections": [{"section": "A", "shift": "M", "students": 31}, {"section": "B", "shift": "N", "students": 28}]
}]
```

Las secciones salen de `student_subject_records` del período activo con el mismo docente (`teacher_ci`) y la misma
materia (nombre normalizado: sin mayúsculas, acentos ni espacios dobles), sin estudiantes `retirado`.

### `GET courses/{designation_id}/roster?section=`

Estudiantes del curso (misma fuente), ordenados por nombre. `section` es opcional y no distingue mayúsculas.
`404 {"detail": "Curso no encontrado"}` si la designación no existe o no es del período activo.

```json
[{"sipad_student_id": 41, "document_number": "9876543", "full_name": "Valeria Mamani", "email": "valeria@alumnos.upds.edu.bo"}]
```

### `GET users/status?ci=…` o `?student_id=…`

Para revalidar la sesión: `{"active": true|false}`. `ci` es personal (admin o docente, usuario activo); `student_id`
es una cuenta de estudiante activa. Un usuario desconocido es `{"active": false}`. Enviar ninguno o ambos: `422`.

### `POST events`

Crea notificaciones del portal del estudiante (y push si está configurado), con texto neutro («tú») en español y
portugués, y enlace `/estudiante/examenes`.

```json
{
  "event_id": "exam-12-assigned", "type": "exam_assigned", "exam_title": "Primer parcial", "subject": "Anatomía Humana II",
  "starts_at": "2026-12-20T14:30:00Z", "recipients": [{"sipad_student_id": 41}]
}
```

- `type`: `exam_assigned` o `exam_result` (con `score` y `max_score` opcionales).
- **Idempotente por `event_id`**: repetirlo responde `200` con `"duplicate": true` y no crea nada. Usa un `event_id` estable por examen, tipo y lote.
- Máximo **500** destinatarios por llamada (`422` si son más): divide los lotes con `event_id` distintos.
- Estudiantes desconocidos o sin cuenta activa se ignoran y se cuentan en `ignored`.
- Respuesta: `{"event_id": "…", "notified": 1, "ignored": 0, "duplicate": false}`.

## Claims nuevos del ticket de acceso

El ticket de acceso (`/sso#ticket=…`) puede traer dos claims opcionales además de los de siempre: `lang` (`es` o `pt-BR`,
idioma del portal del estudiante) y `theme` (`light` o `dark`, el tema que la persona ve). Si no vienen, el sistema de
exámenes ignora el tema y el idioma como hasta ahora.
