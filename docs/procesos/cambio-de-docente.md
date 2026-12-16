# Cambiar de docente una materia (designaciones y horario publicado)

Cuando un docente deja una materia y otro la toma, hay que decidir **desde qué día** cobra cada uno y asegurarse de que la planilla y el horario lo reflejen. En UPDS Cobija lo habitual se hace **en un solo paso** desde **Gestión académica → Cambiar docente**: el cambio termina y crea las **designaciones** y, en la misma operación, reemplaza al docente en los **bloques del horario publicado** desde la fecha del cambio. Pide un **motivo**, verifica al docente entrante, queda en un **historial** y se puede **deshacer** mientras no haya planilla aprobada. El **Planificador de horarios** (**Reemplazar docente**) queda para cambiar un bloque en un borrador y volver a publicar.

## Antes de empezar

- **Rol**: administrador.
- **Dónde está**:
  - **Docentes y académico → Gestión académica**, pestaña **Cambiar docente** (con las vistas **Nuevo cambio** e **Historial**).
  - **Docentes y académico → Planificador de horarios**, menú ⋮ de cada bloque (**Reemplazar docente**, **Historial de asignaciones**).
- **Requisitos**:
  - El docente entrante tiene que existir en **Docentes**.
  - Tené la **fecha del cambio** definida: es el primer día en que cobra el docente entrante. El saliente cobra hasta el día anterior.
  - Tené claro el **motivo** (Renuncia, Licencia, Reasignación u Otro): es obligatorio.
  - Antes de aplicar, revisá que no haya planilla **aprobada** ni facturación **publicada** que cubra esa fecha (ver «Reglas y bloqueos»).

### ¿Cuál de las dos herramientas uso?

| Si la materia se paga… | Usá | Qué cambia |
|---|---|---|
| Desde una **designación** (lo habitual: cargada con **Designaciones** → importar o **Nueva designación**), tenga o no horario publicado | **Gestión académica → Cambiar docente** | En un solo paso: termina la designación del saliente el día anterior, crea una idéntica para el entrante desde la fecha del cambio y reasigna al entrante los bloques **publicados** de esa materia, grupo y semestre desde esa fecha. |
| Desde un **horario publicado** de bloques que no corresponden a ninguna designación del cambio, o querés rearmar el horario | **Planificador de horarios → Reemplazar docente**, y después volver a publicar | Cierra la asignación del saliente el día anterior y abre la del entrante en el bloque del borrador; el cambio rige cuando se publica el borrador. |

Si no sabés cuál aplica, abrí **Cambiar docente** y mirá la verificación de la tabla y la revisión: lista los bloques publicados que se reasignan y avisa de los bloques del saliente que no se tocan.

## Paso a paso

### A. Cambiar docente en un solo paso (Gestión académica → Cambiar docente)

1. Abrí **Docentes y académico → Gestión académica** y entrá a la pestaña **Cambiar docente**, vista **Nuevo cambio**.
2. Completá el formulario:
   - **Docente saliente** y **Docente entrante**: buscá por nombre y elegí.
   - **Período académico**: viene con el período activo; corregilo si el cambio es de otro período.
   - **Fecha del cambio**: viene con la fecha de hoy. Debajo, el sistema escribe hasta qué día cobra el saliente (el día anterior) y desde cuándo el entrante.
   - **Motivo (obligatorio)**: **Renuncia**, **Licencia**, **Reasignación** u **Otro**.
   - **Nota**: opcional, hasta 500 caracteres; es **obligatoria con «Otro»**. El motivo y la nota quedan en el historial y en la auditoría.
3. Debajo aparece la tabla **Designaciones activas** del docente saliente en esa fecha (en celular, cada fila es una tarjeta). Cuando el formulario está completo (incluido el motivo), el sistema verifica solo el cambio y marca cada fila, con ícono y texto:
   - **Bloqueo**: impide aplicar (por ejemplo, el entrante ya dicta otra materia en ese horario). Sobre la tabla aparece **Qué hacer**.
   - **Aviso**: no impide aplicar, pero conviene mirarlo (por ejemplo, el horario cae fuera de la disponibilidad declarada del entrante).
   - **Sin observaciones**.
   Mientras no se pueda verificar la fila dice **Sin verificar**; con «Solo una», las demás filas dicen **No incluida**.
4. Elegí el **alcance** con **Todas (N)** o **Solo una**. Elegir el botón de una fila equivale a **Solo una** con esa designación. Si una fila bloquea, podés dejarla afuera eligiendo «Solo una» con otra designación.
5. Debajo de la tabla se ve la **carga semanal** del entrante: horas por semana hoy y con el cambio, contra la referencia de 40 h.
6. Hacé clic en **Revisar y aplicar…**. Se abre un panel lateral (pantalla completa en celular) con la revisión:
   - **Designaciones que cambian**: por materia, cuándo termina cada una.
   - **Bloques del horario publicado que se reasignan**: día, horario, materia, grupo y aula de cada bloque que pasa al entrante desde la fecha del cambio.
   - **Verificaciones del entrante**: **Bloqueos** (impiden aplicar) y **Avisos** (se puede aplicar igual), agrupados por designación, más la **carga semanal** («hoy N h + M h», con el aviso si supera la referencia).
   - **Impacto en la planilla** del mes del cambio: tabla con, para cada docente, **Horas antes**, **Horas después**, **Antes**, **Después** y **Diferencia** (en Bs), más el **Total**. Es una estimación del pago base, antes de descuentos por asistencia.
   - **Planillas a regenerar**: planillas ya generadas que quedan desactualizadas.
7. Si no hay bloqueos y el motivo está completo, hacé clic en **Continuar a confirmación**. El segundo paso lo explica con palabras («Desde el 01/12/2026, … dará … y cobrará esas horas») y recuerda hasta cuándo se puede deshacer; confirmá con **Aplicar cambio**. Podés volver con **Volver a la revisión**.
8. Aparece **Cambio aplicado · #N** con lo que se hizo (designaciones terminadas y creadas, bloques que pasaron al entrante) y lo pendiente («regenerá Planilla de teoría M/AAAA»). Desde ahí podés ir a **Ir a Planilla**, **Ir al planificador**, **Registrar otro cambio** o **Deshacer** (ver «Historial y deshacer»).
9. Si hay planillas para regenerar, andá a **Cierre mensual → Planilla** y regenerá esas planillas (teoría o práctica, según el aviso).
10. Verificá el resultado en **Designaciones**: la del saliente figura con fecha de fin el día anterior y la del entrante aparece nueva, desde la fecha del cambio.

Qué hace el sistema, todo junto en una sola operación (si algo falla, no se guarda nada):

- **Designaciones**: la del entrante copia materia, semestre, grupo, tipo, horario y horas de la original; empieza en la fecha del cambio y termina cuando terminaba la original. La del saliente queda con fecha de fin = fecha del cambio − 1 día.
- **Horario publicado**: en la publicación vigente, cada asignación del saliente que cubre la fecha del cambio se **corta**: queda con fecha final = fecha del cambio − 1 día y se crea una nueva para el entrante desde la fecha del cambio (mismo bloque, misma fecha final original). La asistencia anterior a la fecha queda con el saliente.
- **Solo los bloques de las designaciones del cambio**: se reasignan los bloques publicados cuya materia, grupo y semestre coinciden con una designación que cambia. Los demás bloques publicados del saliente no se tocan y la verificación los lista como aviso.
- **Historial**: el cambio queda registrado con motivo, nota, quién lo hizo y lo necesario para deshacerlo; también queda en el **Registro de actividad**.

### B. Reemplazar al docente de un bloque en el Planificador de horarios

Esta vía sirve para bloques que **Cambiar docente** no toca (por ejemplo, uno de otra materia o grupo) o cuando querés rearmar el horario. El Planificador trabaja con **borradores**: un horario publicado no se edita. Para cambiar al docente de un bloque ya publicado, se clona la publicación a un borrador, se reemplaza el docente y se vuelve a publicar con la fecha del cambio.

1. Abrí **Docentes y académico → Planificador de horarios**.
2. Si el horario que querés cambiar ya está publicado: hacé clic en **Historial de publicaciones**, elegí la revisión, escribí el **Nombre del nuevo borrador** y hacé clic en **Clonar como borrador editable**. Si ya tenés un borrador, elegilo en **Borrador activo**.
3. Poné en **Fecha de referencia** el día del cambio (define qué docente se muestra en cada bloque).
4. En el bloque, abrí el menú ⋮ (**Acciones del bloque …**) y elegí **Reemplazar docente** (si el bloque ya tiene docente en esa fecha) o **Asignar docente** (si dice **Sin docente**). Las dos opciones solo están habilitadas en un borrador editable.
5. En el cuadro completá:
   - **Vigente desde**: el primer día del docente entrante.
   - **Vigente hasta (opcional)**: dejalo vacío salvo que sea un reemplazo temporal.
   - **Docente compatible**: solo se listan docentes con disponibilidad completa para ese bloque y sin cruces en el intervalo.
6. Si hay un docente vigente, el cuadro avisa «Reemplazará a NOMBRE. La asignación anterior finalizará el AAAA-MM-DD.». Confirmá con **Confirmar reemplazo** (o **Asignar docente** si no había uno).
7. Para auditar los cambios de un bloque, abrí ⋮ → **Historial de asignaciones**: lista cada docente con su rango de fechas («Sin fecha final» si sigue abierto).
8. Cuando termines, hacé clic en **Revisar publicación**:
   1. Poné la **Fecha efectiva** (normalmente, la misma fecha del cambio).
   2. Hacé clic en **Generar vista previa vinculante** y revisá el resumen (**Añadidos**, **Retirados**, **Cambiados**, **Reemplazos**) y los **Cambios de carga semanal**.
   3. Opcional pero recomendado: **Simular planilla**. Calcula cuánto cobraría cada docente en el mes de la fecha efectiva si publicás este borrador (**Pago base** antes de descuentos por asistencia). No publica nada.
   4. Si no hay bloqueos, hacé clic en **Publicar borrador completo**.
9. Regenerá las planillas del mes en **Cierre mensual → Planilla** si ya estaban generadas.

Ver el detalle del Planificador en [planificador-de-horarios.md](planificador-de-horarios.md).

## Reglas y bloqueos

### Cambiar docente (un solo paso)

| Situación | Qué pasa | Qué hacer |
|---|---|---|
| Falta algún campo del formulario | La tabla muestra **Sin verificar** y **Revisar y aplicar…** queda deshabilitado; debajo dice qué falta | Completá docentes, período, fecha y motivo. |
| No elegiste un motivo | «Elegí un motivo para poder aplicar el cambio.» | Elegí Renuncia, Licencia, Reasignación u Otro. |
| Motivo «Otro» sin nota | «La nota es obligatoria con «Otro».» | Escribí la nota. |
| La nota supera los 500 caracteres | «La nota admite hasta 500 caracteres.» | Acortala. |
| El docente saliente no tiene designaciones activas en esa fecha | «Este docente no tiene designaciones activas en … para esa fecha.» | Revisá el período y la fecha. |
| El entrante ya es el titular | «…: el docente entrante ya es el titular de esta designación.» (bloqueo) | Elegí otro docente entrante. |
| El entrante ya tiene esa materia y grupo en el período | «…: el docente entrante ya tiene una designación de esta materia y grupo.» (bloqueo) | Revisá en **Designaciones**; no se puede duplicar. |
| La fecha del cambio es el día de inicio o anterior | «…: la designación empieza el AAAA-MM-DD; el cambio debe ser posterior a esa fecha.» (bloqueo) | Elegí una fecha posterior al inicio. |
| La designación ya terminó antes de la fecha del cambio | «…: la designación terminó el AAAA-MM-DD.» (bloqueo) | Elegí una fecha dentro de la vigencia. |
| El saliente tiene asistencia registrada desde la fecha del cambio | «…: el docente saliente tiene asistencia registrada desde la fecha del cambio (fechas). Revisá la fecha del cambio.» (bloqueo) | Poné una fecha posterior a su última asistencia. |
| La planilla de un mes que cubre el cambio está **aprobada** | «La planilla de teoría M/AAAA ya está aprobada y cubre la fecha del cambio. Rechazala o elegí una fecha posterior.» (bloqueo) | Rechazá la planilla en **Planilla** o elegí una fecha posterior. |
| La facturación de un mes que cubre el cambio está **publicada** | «La facturación de teoría M/AAAA ya está publicada y cubre la fecha del cambio.» (bloqueo) | Elegí una fecha posterior al mes publicado. |
| Hay una publicación del mismo programa y período con vigencia posterior a la fecha del cambio | **Bloqueo** que nombra la publicación | Elegí una fecha posterior a esa vigencia o resolvé primero la publicación. |
| El entrante ya dicta otra materia que se superpone con un bloque publicado del cambio | **Bloqueo** «Choque de horario»: nombra materia · grupo, día y hora | Dejá esa designación afuera con **Solo una**, o liberá el bloque en el Planificador. |
| El horario de un bloque no está dentro de la disponibilidad declarada del entrante | **Aviso** «Disponibilidad»; no bloquea | Coordinalo con el docente o actualizá su disponibilidad en **Gestión académica → Disponibilidad docente**. |
| El entrante pasaría de 40 horas por semana | **Aviso** «Carga semanal» con horas antes y después; no bloquea | Confirmá que la carga es la prevista. |
| El saliente tiene bloques publicados que no corresponden a ninguna designación del cambio | **Aviso**; esos bloques no se tocan | Si hace falta cambiarlos, hacelo en el Planificador (sección B). |
| Hay planillas generadas (no aprobadas) que cubren el cambio | No bloquea; **Planillas a regenerar** | Regeneralas después de aplicar. |
| Otro cambio tocó las mismas designaciones al mismo tiempo | «Otro cambio modificó estas designaciones al mismo tiempo.» | Volvé a abrir la revisión (la verificación se repite sola) y aplicá de nuevo. |

### Reemplazar docente en el Planificador

| Situación | Qué pasa | Qué hacer |
|---|---|---|
| El horario está publicado o archivado | **Asignar/Reemplazar docente** aparece deshabilitado | Clonalo como borrador desde **Historial de publicaciones**. |
| El docente no tiene disponibilidad que cubra el bloque | No aparece en **Docente compatible**; si se fuerza, «El docente no tiene una disponibilidad activa que cubra completamente este bloque.» | Elegí otro docente o cargá su disponibilidad en **Gestión académica → Disponibilidad docente**. |
| El docente ya está en otro bloque que se superpone | «El docente ya está asignado a otro bloque superpuesto de este borrador durante ese intervalo.» | Elegí otro docente o cambiá el intervalo. |
| La fecha coincide con el inicio de la asignación vigente | «La fecha de reemplazo debe ser posterior al inicio de la asignación vigente; corrija o elimine explícitamente la fila iniciada ese día.» | Elegí una fecha posterior al inicio de la asignación vigente. |
| No hay asignación inmediatamente antes de la fecha | «No existe una asignación activa inmediatamente antes de la fecha de reemplazo.» | Usá **Asignar docente** con una fecha en que no haya docente, o revisá el **Historial de asignaciones**. |
| El docente elegido ya es el vigente | «El docente seleccionado ya es el docente vigente del bloque.» | Elegí otro docente. |
| El bloque ya tiene docente en ese intervalo | «El bloque ya tiene una asignación docente en ese intervalo efectivo.» | Usá **Reemplazar docente** o cambiá las fechas. |
| Al publicar, un bloque no tiene exactamente un docente en la fecha efectiva | **Publicación bloqueada**: «Cada bloque debe tener exactamente un docente vigente en la fecha efectiva.» | Asigná docente a los bloques que dicen **Sin docente** (indicador **Sin docente** arriba). |
| Al publicar, hay huecos o superposiciones entre asignaciones | «La cobertura docente contiene intervalos discontinuos.» / «…superpuestos.» | Corregí las fechas en el **Historial de asignaciones**. |
| La última asignación del bloque tiene fecha final | «La asignación docente final debe quedar abierta.» | Dejá vacío **Vigente hasta** en la última asignación. |
| La fecha efectiva es pasada y ya hay asistencia, planillas o facturación en ese rango | **Publicación bloqueada**: «Existen N registros de asistencias regulares en el rango afectado.» (o planillas, publicaciones/revisiones de facturación) | Usá una fecha efectiva posterior, o rechazá/ajustá primero lo ya generado. |
| Los bloques de teoría cambiarían las horas pagadas de la designación | «N grupo(s) de teoría cambiarían sus horas pagadas respecto de la designación vigente. Corrija los bloques antes de publicar.» | Igualá las horas del bloque con las de la designación. |
| Un bloque de teoría coincide con una designación que se seguiría pagando | «N bloque(s) de teoría coinciden con una designación vigente que se seguiría pagando. Unifique materia, grupo y semestre antes de publicar.» | Unificá nombre de materia, grupo y semestre. |

### Efecto sobre la planilla y los contratos

- **Planilla**: los días anteriores a la fecha del cambio se pagan al saliente y desde la fecha del cambio, al entrante. Cada designación (o bloque publicado) paga con su propio rango de fechas; como **Cambiar docente** mueve las dos cosas juntas, no hace falta repetir el cambio en el Planificador. Si la planilla del mes ya estaba generada, regenerala.
- **Qué se regenera o se bloquea**: las planillas **generadas** (todavía no aprobadas) de los meses afectados solo piden regenerarse; las **aprobadas** y la facturación **publicada** bloquean el cambio.
- **Asistencia**: la asistencia anterior a la fecha del cambio queda con el saliente; desde esa fecha corresponde al entrante.
- **Contratos**: el cambio de docente **no modifica contratos ya emitidos**. En el Planificador, el propio sistema aclara que «los contratos y la facturación siguen usando las designaciones». La designación nueva del entrante aparece sin **Contrato emitido**: emitíle su contrato desde **Contratos** (ver [contratos.md](contratos.md)).

## Historial y deshacer

**Historial** (segunda vista de la pestaña **Cambiar docente**) lista los cambios del período, el más nuevo primero: cuándo y quién lo aplicó, de qué docente a cuál, cuántas designaciones y bloques, desde qué fecha, el **motivo** y la nota, y el **estado** (**Aplicado** o **Revertido**). Se puede filtrar por estado.

**Regla para deshacer**: se puede deshacer mientras la planilla del mes no esté aprobada ni su facturación publicada y el entrante no tenga asistencia desde la fecha.

- Si se puede, la fila (y la pantalla de **Cambio aplicado**) muestra **Deshacer**. Confirmás en el cuadro **¿Deshacer el cambio #N?**.
- Si no se puede, en lugar del botón la fila explica por qué (por ejemplo, que la planilla del mes ya está aprobada, que la facturación está publicada, que el entrante ya tiene asistencia o que el cambio ya se revirtió). Si intentás deshacer igual, el cuadro muestra los motivos que devuelve el sistema y no cambia nada.
- Al deshacer, el sistema restaura la fecha de fin de las designaciones del saliente y la fecha final de sus asignaciones publicadas, **elimina** las designaciones y asignaciones creadas para el entrante y marca el cambio como **Revertido** (queda en la auditoría). Después, regenerá las planillas afectadas.

## Preguntas frecuentes

**¿Qué fecha tengo que poner?**
La del primer día en que enseña el docente entrante. Ese día el saliente ya no cobra. Si el saliente dictó clases ese día o después, el sistema bloquea el cambio: poné una fecha posterior a su última asistencia.

**¿Puedo ver cuánto cambia el pago antes de aplicar?**
Sí. La revisión (**Revisar y aplicar…**) muestra el pago base del mes del cambio (antes de descuentos por asistencia) con **Antes**, **Después** y **Diferencia** por docente. En el Planificador, **Simular planilla** hace lo mismo para una publicación.

**Me equivoqué y apliqué el cambio con la fecha o el docente incorrecto. ¿Se puede deshacer?**
Sí, con **Deshacer** desde **Cambio aplicado** o desde el **Historial**, mientras la planilla del mes no esté aprobada ni su facturación publicada y el entrante no tenga asistencia desde la fecha (ver «Historial y deshacer»). Si ya no se puede, las designaciones se corrigen en **Designaciones** con **Editar** (fechas) siempre que ningún mes cubierto esté pagado y la designación no tenga contrato emitido (ver [designaciones.md](designaciones.md)).

**¿Cambiar docente toca el contrato del docente saliente?**
No. El contrato emitido no cambia; si hace falta ajustarlo, se emite una versión nueva del contrato desde **Contratos**.

**Cambié al docente en el Planificador (borrador) pero la planilla no se movió.**
El reemplazo recién rige cuando **publicás** el borrador con la **Fecha efectiva** correcta. Después, regenerá la planilla del mes.

**¿Puedo cambiar solo una materia del docente?**
Sí: en la tabla elegí **Solo una** (o el botón de esa fila) en lugar de **Todas**.

## Relacionado

- [Designaciones](designaciones.md)
- [Planificador de horarios](planificador-de-horarios.md)
- [Contratos](contratos.md)
- [Cierre mensual](cierre-mensual.md)
- [Docentes y usuarios](docentes-y-usuarios.md)
- [README del proyecto](../../README.md)
