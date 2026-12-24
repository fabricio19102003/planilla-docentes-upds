# Gestionar estudiantes, rematrícula y cursos intensivos

## Para qué sirve

El sistema académico anterior sigue siendo el registro oficial; UPDS Cobija lo complementa. Con esta guía vas a cargar la malla curricular y el historial de los estudiantes, entregarles una cuenta del portal, abrir la ventana de rematrícula, procesar las solicitudes que llegan cuando el pago ya está validado (marcarlas como realizadas u observarlas), abrir cursos de verano e invierno, calcular cuántos grupos conviene abrir y controlar los documentos migratorios de los estudiantes extranjeros. UPDS Cobija **no cobra nada**: los montos que ves son informativos y el pago se hace en el portal de pagos o en caja. UPDS Cobija controla el pago importando el reporte del portal de pagos (paso 6).

## Antes de empezar

- **Rol:** solo administradores. Todas las pantallas de este grupo y sus APIs son exclusivas de admin.
- **Dónde está en el menú:** grupo **Gestión estudiantil** de la barra lateral, con estos ítems:
  **Estudiantes**, **Rematrícula**, **Cursos intensivos**, **Apertura de grupos**, **Documentos migratorios**, **Malla curricular** e **Importar historial**.
- **Orden recomendado para cada gestión:** **Malla curricular** (y correlatividades) → ofertas → grupos con cupo en **Gestión académica** → horario publicado en el **Planificador de horarios** → **Importar historial** → **Estudiantes** (claves del portal) → **Documentos migratorios** → **Rematrícula** (ventana, electivas, plantillas de pago) → **Apertura de grupos**.
- **Grupos listos:** el estudiante solo ve, y solo puede elegir, los grupos *listos*: activos, del período de la ventana, con **capacidad cargada** y con al menos un bloque en el **horario publicado** (vigente o el próximo). Los grupos se cargan en **Docentes y académico → Gestión académica** y el horario se publica en el **Planificador de horarios**, no acá. Sin ningún grupo listo no se puede crear la ventana.
- **Qué ven los estudiantes:** entran por `/estudiante/login` con su número de documento. Su portal tiene: **Inicio**, **Historial académico**, **Rematrícula**, **Mi horario**, **Cursos de verano e invierno** y **Cambiar contraseña**. Es una sesión independiente de la de admin/docente. El **Inicio** sigue los mismos pasos que la página de rematrícula: su mensaje y su botón principal dicen el paso pendiente (documento, elección, pago, el estado de la solicitud o, si ya está realizada, «Ver mi horario»). El promedio grande del Inicio es el del período que define la beca.
- **Idioma del portal del estudiante:** está en español neutro (con «tú»). Al lado del ícono del perfil (y en la pantalla de ingreso) hay un selector con la bandera de España (**Español**) y la de Brasil (**Português**); la elección queda guardada en ese navegador y también traduce los mensajes que envía UPDS Cobija. Los nombres de materias y plantillas se muestran tal como están cargados.
- **Historial académico del estudiante:** cada período muestra el semestre que cursó (por ejemplo «I/2026 · Quinto semestre»: el semestre de la malla con más materias en ese período). El promedio que ve es el **del período concluido anterior a la rematrícula** (con la ventana II/2026 abierta, el de I/2026), el mismo que define su beca.

## Paso a paso

### 1. Cargar la malla curricular

1. Abrí **Gestión estudiantil → Malla curricular**.
2. Si todavía no hay malla, aparece «Todavía no hay una malla cargada». Tocá **Cargar malla Medicina 510-01**. (También se carga sola la primera vez que importás un historial.)
3. Revisá el tablero: tarjetas de **Materias**, **Horas**, **Créditos** y **Electivas**, y una columna por semestre con cada materia (HT, HP y créditos).

Para **editar la malla**:

1. Tocá **Editar malla**. Aparece el aviso «Los cambios aplican a la malla vigente para todos los estudiantes (semestre a cursar, recursados y materias fuera de malla). Quitar una materia no borra el historial de nadie.»
2. En cada semestre podés **agregar** una materia, **editar** una existente, **reordenarla** (subir/bajar) o **quitarla**. En el formulario completás **Nombre**, **Semestre**, **Sigla**, **Horas teóricas (HT)**, **Horas prácticas (HP)** y **Créditos (CR)**, y marcás «Es una electiva (puede ir sin sigla)» si corresponde. Tocá **Guardar**.
3. Para sumar un semestre al final tocá **Agregar semestre**; para sacar el último (solo si está vacío) tocá **Quitar semestre N (vacío)**.
4. Al quitar una materia se pide confirmación («Quitar materia de la malla»): «Deja de ofrecerse y de contarse para la rematrícula. El historial de los estudiantes no se borra.»
5. Tocá **Terminar edición** cuando termines. Cada cambio queda en el registro de actividad.

Para **generar las ofertas de un período** a partir de la malla:

1. Con **Editar malla** activo, tocá **Generar ofertas**.
2. Escribí el **Período** (`I/2027`, `II/2027`, `INV/2027` o `VER/2027`) y tocá **Generar ofertas**.
3. Se crean las ofertas con la materia, el semestre y las horas de la malla. Las que ya existían no se tocan; las electivas sin sigla aparecen como «No generadas». Después se ajustan en **Gestión académica**.

Para **cargar las correlatividades** (prerrequisitos):

1. En **Malla curricular** tocá **Correlatividades**. El botón muestra cuántas hay cargadas.
2. Elegí un CSV o XLSX con las columnas `Materia` y `Requisito`, con una fila por requisito y las siglas de la malla. Tocá **Revisar archivo**: nada se guarda todavía.
3. Si hay filas con error (sigla inexistente, materia fuera del plan, una materia que se pide a sí misma, fila repetida, o una fila que cierra un ciclo de requisitos como «A pide B y B pide A»), se listan con su número de fila. Corregí el archivo y volvé a revisarlo.
4. Confirmá la carga. Es todo o nada y **reemplaza** el conjunto completo de correlatividades del plan; la vista previa muestra cuántas había. Un archivo que solo tiene el encabezado se rechaza: no sirve para borrar las correlatividades cargadas.

Una materia con un requisito sin aprobar no se le ofrece al estudiante: aparece en **Materias bloqueadas por correlatividades** con lo que le falta aprobar. Sin correlatividades cargadas, la rematrícula funciona igual que antes.

### 2. Importar el historial académico

1. Abrí **Gestión estudiantil → Importar historial** (también hay un botón **Importar historial** arriba en **Estudiantes**).
2. En «1. Elegir archivo» seleccioná el CSV `gestion-AAAA.csv` exportado del sistema académico (48 columnas) y tocá **Ver vista previa**. Nada se guarda todavía.
3. En «2. Revisar y confirmar» mirá los conteos, los **Períodos del archivo**, las **Advertencias (se importan igual)** y las filas con error («N fila(s) con error no se importan», con su número de fila para corregir en el sistema académico).
4. Si todo está bien, tocá **Importar N fila(s)**. Aparece «Historial importado desde …».
5. Abajo, **Importaciones realizadas** muestra cada archivo, sus períodos, cuántas materias fueron nuevas o actualizadas y quién lo hizo.

Podés importar el mismo archivo, o uno más nuevo, las veces que haga falta: los estudiantes se reconocen por su documento y cada materia por su número de registro, así que no se duplican y los cambios (por ejemplo de *en curso* a *aprobada*) se actualizan.

### 3. Consultar un estudiante

1. Abrí **Gestión estudiantil → Estudiantes**.
2. Buscá por **nombre o documento**, o filtrá por **Estado de inscripción** y **Nacionalidad** (**Bolivianos** / **Extranjeros**). Los extranjeros llevan la insignia *Extranjero*.
3. Tocá el nombre para abrir el detalle (título **Detalle de estudiante**). Ahí ves **Datos personales**, la tarjeta **Portal del estudiante**, **Documentos migratorios** (solo extranjeros) y el **Historial académico** agrupado por período, con grupo, docente, estado y nota. Las materias que no están en la malla llevan la insignia *Fuera de malla*; los cursos de verano/invierno, *Curso intensivo*.

### 4. Crear la cuenta del portal y entregar la clave temporal

**Un estudiante:**

1. En el detalle del estudiante, tarjeta **Portal del estudiante** (estado *Sin cuenta*), tocá **Generar clave temporal**.
2. Se abre «Clave temporal generada». Copiala con **Copiar clave** y entregásela **en persona**: se muestra una sola vez.
3. El estudiante entra con su número de documento (da igual si lo escribe con mayúsculas o minúsculas, con o sin guiones, puntos o espacios: `I-11626046`, `i11626046` e `I 11626046` son el mismo) y esa clave, y debe cambiarla en su primer ingreso (mientras tanto el estado es *Con clave temporal*).

**Varios a la vez (hasta 100):**

1. En **Estudiantes**, marcá las casillas de los estudiantes (o **Seleccionar la página**).
2. Tocá **Generar claves temporales (N)**.
3. En el diálogo «N claves temporales generadas» tocá **Descargar CSV** (`claves-temporales-portal.csv`) antes de cerrar con **Listo**.

**Reemplazar una clave o bloquear el acceso:**

- **Generar nueva clave temporal** pide confirmación: la clave actual deja de funcionar y se cierran sus sesiones abiertas.
- **Deshabilitar cuenta** / **Habilitar cuenta** cierra o permite el ingreso; deshabilitar también cierra las sesiones abiertas.

### 5. Abrir la ventana de rematrícula

1. Abrí **Gestión estudiantil → Rematrícula**. Arriba está **Ventanas de rematrícula**.
2. Tocá **Nueva ventana** y completá **Período a rematricular** (por ejemplo `I/2027`; formatos válidos: `I/AAAA`, `II/AAAA`, `INV/AAAA`, `VER/AAAA`), **Desde** y **Hasta**. Tocá **Guardar**. Las fechas se interpretan en hora de Bolivia.
3. La ventana aparece con su estado: *Programada*, *Abierta* o *Cerrada*, y los conteos de solicitudes pendientes, observadas, realizadas y anuladas.
4. Para corregir fechas usá **Cambiar fechas** (el período no se puede cambiar).
5. Con la ventana seleccionada, revisá la tarjeta de grupos: **Grupos sin habilitar** lista los grupos del período que el estudiante no va a ver y el motivo (*Sin cupo definido*, *Sin horario publicado* o *Inactivo*). **Electivas sin materia** lista los espacios de electiva sin materia asignada.
6. En **Electivas de la malla** asigná a cada espacio de electiva la materia que se dicta esa gestión. El estudiante la ve como parte de su semestre y sus bloques cuentan para los choques de horario y para **Mi horario**. Un espacio *Sin asignar* se sigue mostrando solo con el nombre de la electiva. Una misma materia no puede ocupar dos espacios de electiva de la misma ventana.
7. En la tarjeta de pagos revisá el **período de pago**: el **Año** y el **Periodo** son las columnas del reporte del portal de pagos y se completan solos con la gestión de la ventana (I/2027 → Año 2027, Periodo 1; II/2026 → Año 2026, Periodo 2). Cambialos y tocá **Guardar período** solo si Finanzas numera distinto. Sin período no se puede completar ninguna rematrícula.

8. **Plazos**: la ventana trae **días de reserva** (3 por defecto, 1 a 30) y **días para pagar después del cierre** (5 por defecto, 0 a 60). Se cambian junto con las fechas. La **fecha límite de pago** es **Hasta** más los días para pagar.

#### El orden: documento → elección → pago → solicitud

1. **Documento.** El extranjero sube su documento migratorio y el nacional su **cédula de identidad** (anverso y reverso). Para elegir basta con que esté subido: *En revisión* o *Aprobado*.
2. **Elección.** El estudiante elige su grupo y sus materias. La solicitud queda **Esperando pago**, con su plan, sus montos y su lugar reservado. Registro no la ve en el tablero, la tabla, los indicadores, el Excel ni la búsqueda global.
3. **Pago.** Paga en el portal de pagos; UPDS Cobija se entera cuando Finanzas importa el reporte.
4. **Solicitud.** La solicitud pasa sola a *Pendiente* y llega a Registro cuando: el pago es válido (al día y Cuota 1 pagada dentro del plazo), el plan coincide o Registro cerró su ticket financiero, y el documento lo permite (extranjero: *Aprobado*; nacional: subido y no rechazado). Se revisa al importar un corte, al decidir un documento, al resolver un ticket y al elegir. Quien ya había pagado lo correcto se envía en el momento.

Mientras no tenga pagada la Cuota 1 de algún concepto que su elección espera (una plantilla sin concepto asignado también cuenta), puede cambiar o anular libremente mientras la ventana esté abierta; cada cambio recalcula el plan. Después ya no. Elegir se cierra con la ventana; pagar y validar, no.

#### La reserva del lugar

- La reserva dura los días de reserva desde que elige. Un plazo que nace de la elección del estudiante **nunca pasa la fecha límite de pago**.
- El plazo **se detiene** mientras haya un ticket financiero abierto o el documento esté *En revisión* (un documento rechazado no lo detiene). Al terminar la pausa **vuelve a correr completo**, aunque pase la fecha límite, y un pago hecho dentro de ese plazo vale.
- Cambiar la elección no alarga el plazo: si corría un plazo reiniciado, conserva su fecha.
- El lugar solo se libera con un **corte completo** confirmado **después** del último día de pago y sin pago válido en plazo: la solicitud queda *Anulada*, el estudiante recibe el aviso y puede volver a elegir si la ventana sigue abierta. Los cortes parciales nunca liberan. La vista previa del corte muestra cuántos lugares se liberarían.
- Cuentan las **fechas de pago** del reporte (hora de Bolivia), no la fecha en que se importa.
- Si paga después de perder el lugar, se abre un ticket **Pago fuera de plazo**. Si vuelve a elegir dentro de la ventana, el ticket se cierra solo y ese pago se usa.

#### El plan y los tickets financieros

Con al menos un corte completo del período, UPDS Cobija compara lo que la elección espera (plan, reprobadas y cargos para todos) con las plantillas del estudiante. Un plan distinto (o dos planes de semestre) abre **Plan distinto**; un cargo que falta, **Cobro faltante**. El estudiante solo ve que Finanzas está revisando y que no pague todavía. El ticket se cierra solo con un corte completo que coincida, o cuando el estudiante cambia su elección; Registro también puede cerrarlo con un motivo aunque sigan sin coincidir (no se vuelve a abrir por la misma situación). Antes del primer corte completo no se abren tickets y, si las plantillas ya están asignadas a conceptos, solo se envía lo que ya coincide. **Rotación** no se compara, pero hay que pagarla si está asignada.

En el portal el estudiante ve el paso en que está, el plazo de su reserva (o que está detenido), la fecha límite, el primer pago y, cuando la solicitud ya llegó a Registro, su estado. Una solicitud observada muestra el motivo. Con la rematrícula **realizada** ve su grupo, materias, horario y comprobante.

### 6. Procesar las solicitudes

La página de **Rematrícula** tiene dos pestañas: **Solicitudes** (el trabajo diario) y **Configuración del período** (grupos listos, electivas y control de pagos). A Registro solo llegan las solicitudes con el pago validado; las demás están en **Esperando pago** (estudiante, grupo, plan, primer pago, fin del plazo y motivo de pausa), con su contador.

1. En **Rematrícula** elegí la ventana (tocá su fila). En la pestaña **Solicitudes** ves primero **Cómo va la rematrícula**: pendientes, observadas, realizadas, anuladas, pendientes sin asignar, la **mediana de atención** (desde el último envío del estudiante hasta que Registro la marcó como realizada u observada), las realizadas por día, las pendientes por estado de pago, las solicitudes por semestre y la carga abierta de cada responsable.
2. Trabajá las solicitudes como tickets. Elegí la vista con **Tablero** o **Tabla** (UPDS Cobija recuerda tu elección en ese navegador):
   - **Tablero**: una columna por estado (*Pendiente*, *Observada*, *Realizada*, *Anulada*) con su cantidad. Cada tarjeta muestra el número, el estudiante, el semestre y el grupo, el pago, las insignias y el responsable. Cada columna carga de a 30; tocá **Ver más** para seguir. Arrastrá una tarjeta desde su asa (⋮⋮), o con el teclado (Espacio para levantarla, flechas, Espacio para soltarla):
     - a *Realizada*: la marca como realizada, con los mismos controles de pago y documentos migratorios; si no se puede, ves el motivo y la tarjeta vuelve a su lugar;
     - a *Observada*: abre el detalle con el formulario de observación;
     - a *Pendiente*: la reabre;
     - a *Anulada*: no se puede, solo el estudiante anula su solicitud.
   - **Tabla**: la bandeja con filtro de **Estado** (empieza en *Pendientes*) y paginada de a 25.
   - En las dos vistas filtrás por **Semestre**, **Nacionalidad**, **Responsable** (*Todos*, *Mías*, *Sin asignar* o una persona) y **Buscar** (nombre o documento).
3. Tocá una solicitud para abrir el detalle. Revisá:
   - **Documentos migratorios** (solo extranjeros), con la insignia *Regularizado* / *No regularizado*.
   - **Materias y grupos**: el grupo del semestre y cada materia *Recursado* o *Pendiente* con su grupo o *Por asignar*. En **Materias de recursado y pendientes** elegí el grupo de cada una: la lista muestra los grupos de esa materia en el período, con cupo libre y si chocan con el horario del estudiante. Al asignar, UPDS Cobija verifica que el grupo esté habilitado, tenga cupo, no choque con el grupo del semestre ni con otra materia asignada y que el estudiante tenga aprobadas las correlativas. La tarjeta del tablero muestra **Horario por asignar (n)** mientras falte alguna. Si el estudiante corrige su solicitud, los grupos asignados se mantienen; si eligió otro grupo del semestre que choca con alguno, o ese grupo ya no está habilitado, esa materia vuelve a *Por asignar*. Si anuló la solicitud y la vuelve a enviar, todas vuelven a *Por asignar*.
   - **Beca y montos (informativo)**: categoría, promedio del último período, cuota × cuotas y costo del recursado.
   - **Contacto** del estudiante.
   - **Pago**: *Al día*, *Con pagos pendientes* (con los motivos) o *Pagos sin controlar* (falta el período o todavía no se importó ningún reporte), y las cuotas anuladas que quedan para **revisión manual**.
   - **Responsable**: tocá **Tomar** para asignártela, elegí otra persona en **Asignar a** (solo usuarios administrativos activos) o tocá **Quitar**.
   - **Historial y notas internas**: envíos y reenvíos del estudiante, anulaciones, observaciones, realizaciones, reaperturas, asignaciones y notas, con quién y cuándo. Escribí una **Nota interna** (hasta 2000 caracteres) y tocá **Agregar nota**: la ve solo el personal de Registro, nunca el estudiante.
4. Importá el reporte del portal de pagos (ver abajo). Registrá la rematrícula en el sistema académico anterior y volvé a UPDS Cobija. Para **Marcar como realizada** hace falta el documento **aprobado** (también la cédula de los nacionales), ningún ticket financiero abierto, el pago *Al día*, las correlativas y un grupo en cada materia.
   - Desde el detalle también podés **Descargar comprobante (PDF)**.
   - Con **Exportar Excel** descargás la bandeja con los filtros aplicados (en el tablero, todos los estados), una fila por solicitud, incluidos el estado de pago y el **Responsable**.
5. Si hay algo para corregir, tocá **Observar**, elegí el **Motivo** (**Documentos de migración**, **Pago pendiente**, **Cambio de materias** u **Otro**; no viene ninguno elegido de antemano), escribí el **Mensaje para el estudiante** (mínimo 5 caracteres) y tocá **Enviar observación**. El estudiante ve el motivo y el mensaje en su portal; con **Cambio de materias** puede cambiar grupo y materias mientras la ventana siga abierta: se vuelve a comparar el plan y, si todo coincide y está pagado, regresa a *Pendiente*; si no, espera en **Esperando pago** sin perder el lugar al guardar. Con los demás motivos solo puede reenviar lo mismo.
6. Para deshacer una solicitud ya realizada u observada, tocá **Reabrir como pendiente**. Una solicitud *Anulada* por el estudiante no se puede procesar: solo él puede volver a enviarla.
7. Cuando una solicitud pasa a *Observada* o *Realizada*, el estudiante ve un aviso en el **Inicio** de su portal. No se envían correos ni WhatsApp.

**Importar el reporte del portal de pagos** (varias veces durante la ventana):

1. Descargá del portal de pagos el reporte de cuotas en Excel (.xlsx). El reporte debe traer las columnas `Plantilla`, `Año`, `Periodo`, `Documento de Identidad`, `Monto`, `Código Cuota`, `Cuota`, `Estado Pago Nombre` y `Fecha Pago`; las demás se ignoran. Podés importar un archivo por plantilla (sin beca, becas, descuentos, recursados, rotación): cada importación suma sus cuotas a las anteriores.
2. En **Rematrícula** › **Configuración del período**, tarjeta de pagos, elegí el archivo en **Reporte del portal de pagos (.xlsx)** y tocá **Importar reporte**.
3. Si alguna fila es inválida no se importa nada, y se listan las **Filas con errores** con su número de fila.
4. Si el archivo es válido, ves cuántas cuotas son nuevas, actualizadas y pagadas, las alertas y los documentos que no corresponden a ningún estudiante. **Últimas importaciones** muestra quién importó cada reporte y cuándo.

Reimportar el mismo reporte no duplica nada: cada cuota se reconoce por su **Código Cuota**. Una cuota que alguna vez figuró *PAGADO* queda pagada para siempre. Si un reporte posterior la muestra con otro estado, ese estado se registra y aparece como alerta.

**Cuándo está al día un estudiante:** cuando en **cada plantilla del período de pago** en la que tiene cuotas vigentes (colegiatura, becas o descuentos, recursados y rotación) la **Cuota 1** figuró *PAGADO*, y ninguna cuota de un período anterior está *VENCIDO* sin haberse pagado nunca. Una plantilla anulada completa (por ejemplo, cuando el estudiante pasó a otra categoría) no cuenta. Las cuotas *ANULADO* que nunca se pagaron, en una plantilla que sigue vigente, no bloquean ni cuentan como pago: quedan para revisión manual.

**Becas y montos (informativos):**

| Categoría | Condición | Cuota |
|-----------|-----------|-------|
| Beca Fundador | promedio mayor a 64 | 825 Bs × 5 cuotas |
| Beca Desafío | promedio mayor a 61 | 1320 Bs × 5 cuotas |
| Sin beca | el resto | 1650 Bs × 5 cuotas |

Las dos becas exigen **no haber reprobado nunca una materia**; el promedio es el del último período regular con notas finales. El **recursado** cuesta 1200 Bs por materia elegida y se cobran como máximo 3.

### 7. Abrir cursos de verano e invierno

El orden es **documento → solicitud → pago → ticket**: nadie queda inscrito sin pagar.

1. Abrí **Gestión estudiantil → Cursos intensivos**.
2. **Primero configurá los montos** del curso intensivo: tarifas por hora de teoría y de práctica, el **precio por materia** (1650 Bs por defecto), las fechas de inscripción de la temporada y los **días de pago** después del cierre (3 por defecto). Las fechas y los días solo completan los cursos nuevos.
3. Abrí el curso con **Período** (`VER/2027` verano o `INV/2027` invierno), **Materia**, **Docente**, fechas de inscripción, **plazo de pago** (editable), horas (vacías = las de la malla) y la **plantilla** del portal de pagos que lo cobra. El precio se copia al curso y solo se puede cambiar mientras nadie haya pagado.
   Cada curso tiene **su propia plantilla**, sin importar la temporada: se rechaza la que ya usa otro curso (sin distinguir mayúsculas, acentos ni espacios) o la que está asignada a un concepto de pago, y una plantilla de un curso tampoco se puede asignar a un concepto.
4. Sin plantilla el curso se puede crear, pero **nadie puede pagarlo**: la ficha lo advierte y no se puede confirmar con solicitudes pendientes.
5. No hay cupo máximo. Si los inscritos superan el aula más chica del curso, la ficha lo advierte, pero no bloquea nada.

**Cuántos inscritos hacen falta:** pago docente (horas × tarifa) ÷ precio, redondeado hacia arriba, sin margen. Ejemplo: 51 h de teoría a 80 Bs y 34 h de práctica a 60 Bs = 6.120 Bs → 4 inscritos. Solo cuentan los que pagaron. El estudiante ve «Faltan N inscritos para abrir el curso»; cuando se cubre, «Curso confirmado» y todos los que tienen una solicitud activa reciben el aviso, una sola vez. Si después baja la cantidad, el curso sigue confirmado y Registro ve los que faltan.

**Qué hace el estudiante:**

1. Sube su documento de identidad (cédula o documento migratorio). Con el documento *en revisión* o *aprobado* ya puede solicitar el curso (materia reprobada y nunca aprobada, o solo retirada; una troncal o dos complementarias por temporada, contando las solicitudes sin pagar). Queda **Por pagar**.
2. El portal le pide pagar cuando el documento está **aprobado**. Mientras no haya pagado puede cancelar la solicitud.
3. Cuando el reporte del portal de pagos muestra la **Cuota 1** pagada dentro del plazo (decide la **Fecha Pago**, hora de Bolivia) y el documento está aprobado, queda **inscrito** solo: recibe el aviso y aparece el ticket *Pendiente* para Registro. El pago puede llegar antes o después del documento o de la solicitud.

**Pagos fuera de plazo y solicitudes sin pagar:**

- Solo **anula** las solicitudes sin pago a tiempo (y avisa al estudiante) un corte que incluya la plantilla del curso y cuya **fecha del reporte** (el día en que se exportaron los archivos) sea posterior al último día de pago. Sin fecha del reporte no se anula nada. Los pagos a tiempo inscriben con cualquier corte.
- Un pago con fecha posterior al plazo no inscribe: abre un ticket financiero **pago fuera de plazo**.
- Las cuotas de un curso intensivo nunca cuentan para la rematrícula.
- **Ningún pago queda sin revisar:** una **Cuota 1** pagada de la plantilla de un curso por un estudiante sin inscripción activa (la canceló antes de que se importara el pago, se la anuló el plazo o Registro, o nunca la solicitó) abre un ticket **pago sin inscripción**, uno por estudiante y curso. Si el estudiante vuelve a solicitar el curso, el ticket se cierra solo y ese pago se usa. En un curso cancelado o que no se abrió el ticket es **curso no abierto**. Un pago de un documento que no es de ningún estudiante solo aparece entre los documentos no reconocidos del corte.

**Cerrar el curso** (después del plazo de pago; antes solo para confirmar un curso que ya cubre su costo):

- **Confirmar**: se dicta, aunque falten inscritos. Las solicitudes pagadas a tiempo que aún no se reportaron o no tienen el documento aprobado siguen en camino.
- **No se abre**: se anulan todas las solicitudes, cada pago recibido abre un ticket **curso no abierto** para revisarlo con Finanzas y todos los estudiantes reciben el aviso. Si el pago aparece en un corte posterior, el ticket se abre entonces.

**Anular una solicitud o inscripción:** Registro puede anularla indicando el motivo (de 5 a 500 caracteres). Si no hay pago, el estudiante recibe el aviso con el motivo. Si ya está **pagada**, se abre un ticket **pago sin inscripción** y el estudiante solo ve que Registro revisará su pago con Finanzas; el motivo queda en el historial interno.

#### Tickets financieros

Son las situaciones que Registro resuelve con Finanzas. Cada una tiene un origen (una rematrícula o un curso intensivo), se puede asignar a un responsable y se cierra sola cuando deja de aplicar o a mano con un motivo. El estudiante nunca ve las notas internas.

| Ticket | Cuándo se abre |
|--------|----------------|
| **Plan distinto** | Las plantillas del estudiante no coinciden con su elección de rematrícula |
| **Cobro faltante** | Falta un cargo que se esperaba |
| **Pago fuera de plazo** | El pago llegó con fecha posterior al plazo |
| **Curso no abierto** | Hay un pago de un curso intensivo cancelado o que no se abrió |
| **Pago sin inscripción** | Hay un pago de un curso intensivo sin inscripción activa, o Registro anuló una inscripción pagada |

### 8. Calcular la apertura de grupos

1. Abrí **Gestión estudiantil → Apertura de grupos**.
2. En **Parámetros** elegí la **Ventana de rematrícula**. Si querés, cambiá **Estudiantes por grupo** (entre 1 y 200; 40 por defecto) y tocá **Guardar**.
3. Leé la tabla por **Semestre** y **Turno**: **Solicitudes** (pendientes y realizadas), **Recursantes**, **Grupos sugeridos** (solicitudes ÷ tamaño de grupo, redondeado hacia arriba), **Grupos creados**, **Capacidad** y **Diferencia** (faltan, sobran o correcto). El pie muestra el total de grupos por abrir y de más.
4. Los grupos que falten se crean en **Gestión académica**. Los recursantes se muestran solo para informar: no suman a los grupos sugeridos.

### 9. Controlar documentos migratorios

**Definir la lista de documentos** (una vez, y cuando cambie la exigencia):

1. Abrí **Gestión estudiantil → Documentos migratorios**.
2. En **Nuevo documento** escribí el **Nombre del documento**, marcá **Tiene vencimiento** si corresponde y tocá **Agregar documento**.
3. En la tabla podés **Renombrar**, cambiar **Tiene vencimiento**, subir/bajar el orden, **Desactivar** (deja de exigirse pero conserva lo registrado) o **Reactivar**.

**Registrar lo que presentó un estudiante extranjero:**

1. Abrí el detalle del estudiante (**Estudiantes** → su nombre). La tarjeta **Documentos migratorios** solo aparece para extranjeros.
2. En cada documento tocá **Registrar** (o **Editar**), completá **Vence el** si tiene vencimiento y **Notas (opcional)**, y **Guardar**. **Quitar** elimina el registro.
3. Esta forma de registro sigue valiendo: el estudiante queda *Regularizado* cuando presentó todos los documentos activos y ninguno está vencido (un documento que vence hoy sigue vigente). Si no hay documentos activos, esta forma no regulariza a nadie: el estudiante tiene que subir su documento.

**Documento subido por el estudiante** (la forma habitual): antes de enviarlo, el estudiante autoriza el uso de sus datos y declara que el documento es auténtico y suyo (textos en `docs/legal/declaracion-documentos-migratorios.md`), y puede enviar hasta 5 documentos en 24 horas (el límite se configura). El estudiante extranjero sube desde su portal una foto o un PDF (hasta 10 MB; PDF, JPG, PNG o WEBP) de **una** de estas alternativas:

- **Tarjeta vecinal fronteriza** (visto fronterizo);
- **Residencia MERCOSUR** (documento MERCOSUR);
- **Hoja de entrada a trámite**: la constancia de que inició el trámite de cualquiera de los dos documentos anteriores.

1. En **Documentos migratorios**, sección **Documentos subidos por estudiantes** (primero los que están *En revisión*), o en el detalle del ticket de rematrícula, abrí el archivo.
2. Tocá **Aprobar** (podés indicar **Vence el**) o **Rechazar** con un **Motivo** (5 a 500 caracteres). El estudiante ve el resultado y, si fue rechazado, el motivo y puede subir otro.
3. Con un documento **aprobado** y sin vencer, el estudiante queda *Regularizado* y su solicitud pagada se envía a Registro. Mientras tenga uno *En revisión* no puede subir otro.
4. Una **Hoja de entrada a trámite** aprobada sin **Vence el** vence sola: 90 días después de su fecha de emisión o, si no la indicás, de la fecha en que se subió. Si con esa cuenta ya venció, tenés que indicar el vencimiento.
5. Si te equivocaste, **Reabrir revisión** devuelve un documento aprobado o rechazado a *En revisión* con un motivo obligatorio. El estudiante pierde la habilitación hasta la nueva decisión; una rematrícula ya realizada no cambia.
6. El filtro **Con ticket** muestra los documentos en revisión que necesitan atención especial, con el motivo. El ticket se cierra al aprobar o rechazar.
7. El botón de configuración, junto al buscador de la bandeja, cambia los días de vigencia de la constancia (1 a 365) y los envíos permitidos en 24 horas (1 a 20). Los documentos ya aprobados no cambian.

## Reglas y bloqueos

| Situación | Qué pasa | Qué hacer |
|-----------|----------|-----------|
| El estudiante elige sin haber subido su documento (o lo tiene rechazado) | «Para elegir tu grupo primero tienes que subir tu documento de identidad» | Que suba el documento migratorio o la cédula |
| El estudiante cambia o anula después de pagar | «Ya registramos tu pago: no puedes cambiar ni anular tu elección» | Registro lo resuelve: ticket financiero u observación **Cambio de materias** |
| Reenvía una solicitud observada sin estar al día | «Para enviar tu rematrícula tienes que estar al día en el portal de pagos: …» | Que regularice el pago |
| Registro intenta mover una solicitud que espera pago | «La solicitud todavía espera el pago del estudiante» | Esperá a que se valide; está en **Esperando pago** |
| La elegida perdió su lugar | «La solicitud perdió su cupo por falta de pago» | El estudiante vuelve a elegir si la ventana está abierta |
| **Marcar como realizada** a un nacional sin cédula aprobada | «No se puede completar: falta aprobar la cédula de identidad del estudiante» | Aprobala en **Documentos migratorios** |
| **Marcar como realizada** con un ticket financiero abierto | «No se puede completar: hay un ticket financiero abierto» | Resolvé el ticket |
| El estudiante sube otro documento mientras uno está en revisión | «Ya tienes un documento en revisión» | Aprobá o rechazá el que está en revisión |
| **Marcar como realizada** con materias de recursado o pendientes sin grupo | «Asigná grupo a: CBC 0200 Caso Básico Clínico II» | Asigná el grupo de cada materia en **Materias de recursado y pendientes** |
| Intentás **Marcar como realizada** la rematrícula de un extranjero no regularizado | El botón está deshabilitado y, si se fuerza, la API responde «Documentos migratorios pendientes: Visa de estudiante, Carnet de extranjero (vencido el 15/10/2026)» | Registrá o renová los documentos en el detalle del estudiante y volvé a marcar la solicitud |
| Creás una ventana para un período sin grupos listos | «No hay grupos listos para I/2027: cada grupo necesita cupo y horario publicado» | Cargá la capacidad de los grupos y publicá el horario del período |
| **Marcar como realizada** sin período de pago en la ventana | «Configurá el período de pago de la ventana antes de completar rematrículas» | Completá el **Año** y el **Periodo** y guardá |
| **Marcar como realizada** antes de importar ningún reporte | «Importá el reporte del portal de pagos antes de completar rematrículas» | Importá el reporte de pagos |
| **Marcar como realizada** a un estudiante que no está al día | «No se puede completar: Cuota 1 de MEDICINAROT sin pagar; 2 cuota(s) vencida(s) en MED SIN BECA (2026/1)» o «Sin cuotas del período 2027/1 en el reporte de pagos» | Importá un reporte más reciente o pedile que regularice el pago |
| El estudiante elige un grupo que no está listo | «El grupo X todavía no está habilitado para la rematrícula» | Cargá el cupo o publicá el horario del grupo |
| El estudiante elige grupos que se superponen | «Choque de horario: A (grupo) y B (grupo) el lunes de 08:00 a 10:00» | Que elija otro grupo para una de las materias |
| El estudiante elige una materia sin las correlativas aprobadas | «X requiere aprobar Y, Z» | No puede cursarla esta gestión |
| El estudiante anula fuera de la ventana o una solicitud realizada | «Solo puedes anular una solicitud pendiente u observada mientras la rematrícula está abierta» | Si hace falta un cambio, observá o reabrí la solicitud |
| Procesás una solicitud que el estudiante anuló | «La solicitud fue anulada por el estudiante» | Esperá a que la vuelva a enviar |
| Asignás una materia a una electiva y ya está en otra electiva de la misma ventana | «La materia X ya está asignada a Electiva Y en esta ventana» | Quitala de la otra electiva o elegí otra materia |
| El archivo de correlatividades tiene un ciclo | «Fila N: crea un ciclo de requisitos: A → B → A»; no se carga nada | Quitá la fila que cierra el ciclo |
| El archivo de correlatividades solo tiene el encabezado | «El archivo no tiene filas de prerrequisitos» | Agregá las filas; las correlatividades cargadas no se tocan |
| El reporte de pagos no tiene una columna obligatoria | «Al reporte le falta la columna «X»»; no se importa nada | Descargá el reporte completo del portal |
| Creás una ventana para un período que ya tiene una | «Ya existe una ventana de rematrícula para I/2027» | Usá **Cambiar fechas** sobre la ventana existente |
| La fecha **Hasta** es anterior a **Desde** | «La fecha de fin debe ser igual o posterior a la de inicio» | Corregí las fechas |
| **Observar** con un mensaje corto | El botón **Enviar observación** queda deshabilitado | Escribí al menos 5 caracteres |
| Marcar una solicitud con el estado en el que ya está | «La solicitud ya está en ese estado» | Recargá la bandeja; la solicitud ya fue procesada |
| **Reabrir** una solicitud que ya está pendiente | «La solicitud ya está pendiente» | No hace falta; recargá la bandeja |
| El estudiante envía su solicitud y el grupo se llenó | «El grupo X ya no tiene cupos» | Pedile que elija otro grupo, o ampliá la capacidad en **Gestión académica** |
| El estudiante intenta enviar con la ventana cerrada | «La rematrícula no está abierta» | Revisá las fechas de la ventana |
| El estudiante ya tiene la rematrícula realizada | «Tu rematrícula ya fue realizada»; el portal queda bloqueado | Si hubo un error, usá **Reabrir como pendiente** |
| El estudiante no tiene historial importado | «No encontramos tu historial; acércate a Registro» | Importá su gestión en **Importar historial** |
| Una solicitud observada recupera su lugar y el grupo ya se llenó | Al reabrirla o volver a marcarla se revalidan los cupos y puede dar «El grupo X ya no tiene cupos» | Ampliá el cupo o pedile otro grupo |
| Tocás **Abrir curso** sin montos configurados | «Configura las tarifas de cursos intensivos antes de abrir un curso» | Cargá las tarifas por hora |
| Abrís un curso de una materia que ya tiene curso en ese período | «Ya existe un curso intensivo de MRF 0100 para VER/2027» | Editá el curso existente |
| Las horas de teoría y práctica son 0 a la vez | «Las horas de teoría y práctica no pueden ser ambas cero» | Indicá las horas o completá la malla |
| Cambiás el precio de un curso con pagos | «No se puede cambiar el precio: ya hay estudiantes que pagaron» | El precio queda como está |
| Cerrás antes de que venza el plazo | «El plazo de pago vence el 23/12/2026: cierra después, o antes solo para confirmar un curso que ya cubre su costo» | Esperá el plazo |
| Ponés en un curso la plantilla de otro | «La plantilla «VERANO MED» ya la usa el curso intensivo de … para VER/2027: cada curso necesita su propia plantilla» | Usá la plantilla propia del curso |
| Ponés en un curso una plantilla de un concepto de pago | «La plantilla «…» está asignada a un concepto de pago (2027/1): quita la asignación o usa otra plantilla» | Quitá la asignación o usá otra plantilla |
| Confirmás un curso sin plantilla con solicitudes | «El curso no tiene plantilla de pago: N solicitud(es) nunca podrían pagarse…» | Indicá la plantilla y volvé a confirmar |
| Editás o solicitás un curso con inscripción cerrada | «El curso intensivo está cerrado» | Ya no se puede |
| El estudiante solicita sin documento, o con uno rechazado o vencido | «Sube tu documento de identidad antes de solicitar un curso intensivo» | Que suba su documento |
| Seleccionás más de 100 estudiantes para generar claves | **Generar claves temporales** queda deshabilitado: «Podés generar hasta 100 claves por vez» | Quitá estudiantes de la selección y repetí por tandas |
| Agregás un documento migratorio con nombre repetido | «Ya existe un documento con ese nombre» | Usá otro nombre o reactivá el existente |
| Registrás un documento con vencimiento sin fecha | «La fecha de vencimiento es obligatoria para este documento» | Completá **Vence el** |
| Registrás documentos de un estudiante que no es extranjero | «El estudiante no es extranjero» | No corresponde; la tarjeta solo aparece para extranjeros |
| Reimportás un CSV que cambió entre la vista previa y la confirmación | La importación se rechaza (409) | Volvé a elegir el archivo y generá otra vista previa |

## Preguntas frecuentes

**¿Perdí la clave temporal de un estudiante?** No se puede volver a ver. Tocá **Generar nueva clave temporal**: la anterior deja de funcionar y se cierran sus sesiones.

**¿Puedo importar el historial varias veces?** Sí. Reimportar actualiza lo que cambió y nunca duplica estudiantes ni materias. Las filas con error se omiten y se listan con su número de fila.

**¿Quitar una materia de la malla borra el historial?** No. Solo deja de ofrecerse y de contarse para la rematrícula; el historial de cada estudiante queda intacto.

**¿UPDS Cobija cobra la rematrícula o los cursos intensivos?** No, el pago se hace en el portal de pagos. UPDS Cobija lee las cuotas desde su reporte: en los cursos intensivos el pago a tiempo es lo que inscribe, y en la rematrícula solo llegan a Registro las solicitudes con el pago validado.

**¿El comprobante es oficial?** Es el resumen de la solicitud en PDF, con montos informativos. La matrícula oficial sigue registrándose en el sistema académico.

**¿Qué materias le toca recursar a un estudiante?** Las que tienen un *Reprobado* y ningún *Aprobado*. Las pendientes sin cargo son las de semestres anteriores que solo tienen *Retirado*. Las materias en curso no aparecen.

**¿El horario que ve el estudiante cuándo aparece?** En **Mi horario** del portal, cuando su rematrícula pasa a *Realizada*. Usa el horario publicado vigente o, antes de que empiecen las clases, el próximo publicado.

## Relacionado

- [Docentes y usuarios](docentes-y-usuarios.md) — los docentes que asignás a los cursos intensivos.
- [Planificador de horarios](planificador-de-horarios.md) — de donde sale el horario publicado que ve el estudiante.
- [Designaciones](designaciones.md)
- [Cambio de docente](cambio-de-docente.md)
- [Contratos](contratos.md)
- [Cierre mensual](cierre-mensual.md)
- [README del proyecto](../../README.md) — secciones «Gestión estudiantil» y «Portal del estudiante y rematrícula».
