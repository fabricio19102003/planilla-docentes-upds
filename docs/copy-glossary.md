# Glosario y registro del texto de la interfaz

Reglas para todo texto que lee una persona en SIPAD (botones, avisos, errores, ayudas, correos y mensajes del servidor que se muestran en pantalla).

## Registro: «tú», en todo el sistema

El personal habla con el sistema igual que los estudiantes en su portal: de «tú», sin voseo y sin «usted».

| Escribe | No escribas |
|---------|-------------|
| Elige el mes · Sube el archivo · Puedes cambiarlo | Elegí · Subí · Podés · Tenés · Querés |
| Revisa los datos · Usa otro horario · Escribe el motivo | Revisá · Usá · Escribí · (usted) Revise · Use · Escriba |
| Arrastra y suelta · Presenta la carta · Importa el Excel | Arrastrá y soltá · Presentá · Importá |
| ¿Seguro que quieres cancelar esta reserva? | Confirme que desea cancelar esta reserva |
| aquí | acá |

- Con un pronombre pegado el verbo lleva tilde: «Corrígelo», «Úsalo», «Regístralos», «Genérala», «Descárgalo».
- «Vuelve a intentarlo», «Intenta de nuevo»: nunca «Intente nuevamente».
- El subjuntivo de tercera persona no es una orden y se queda como está: «hasta que se publique la planilla», «cuando el docente escriba».
- La carta de retención es un documento formal dirigido a una autoridad: conserva su redacción de «usted».
- Textos nuevos: se escriben directamente en «tú». `frontend/scripts/check-staff-copy.mjs` (`npm run test:staff-copy`) revisa el código del personal y falla si encuentra voseo, órdenes de «usted» o las faltas de tilde de la lista; el portal del estudiante tiene su propio catálogo (`frontend/src/i18n/student/`) y no se revisa.

## Ortografía que se vigila

Prácticas · Año · Específica · Día · Miércoles · Sábado · OBSERVACIÓN (las mayúsculas llevan tilde) · navegación · botón · período · rematrícula · «Asistencia teórica» (singular) · «1 bloque» (concordancia).

## Términos que se repiten

| Término | Uso |
|---------|-----|
| **Planilla** | La planilla de pagos de un mes (teoría o práctica). «Planilla de teoría», «planilla de práctica». Se genera, se aprueba y se publica. |
| **Designación** | La asignación de una materia a un docente, con su horario y sus horas. «Nueva designación», «Finalizar designación». |
| **Rematrícula** | El proceso en que el estudiante pide sus materias del siguiente período. Con tilde siempre; «ventana de rematrícula», «solicitud de rematrícula». |
| **Registro** | La oficina de Registro de la universidad (con mayúscula): «Pide una clave temporal nueva en Registro». No es el «registro» de un dato. |
| **Docente** | La persona que dicta clases. Nunca «profesor» ni «maestro» en la interfaz. |
| **Período** | Con tilde. Período académico (I/2026, II/2026) y período de pago; no «periodo». |
| **Gestión académica** | El menú donde se cargan programas, materias, ofertas, grupos y aulas. Se nombra siempre así. |
| **Bloque** | Una franja de clase en el horario (día, hora de inicio y de fin). |
| **Borrador** | Una versión del horario que aún no se publica. |
| **Grupo** | El grupo de una materia en un semestre (código `M-01`). Se muestra siempre con el código guardado; la búsqueda acepta `M-1`, `m1` o `M 1`. |
| **Contrato** | El documento que se emite a cada docente; tiene versiones. |
| **Facturación** | La facturación publicada de un mes, que los docentes ven en su portal. |
