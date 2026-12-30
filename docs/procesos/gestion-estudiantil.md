# Gestionar estudiantes, rematrícula y cursos intensivos

## Para qué sirve

El sistema académico anterior sigue siendo el registro oficial; UPDS Cobija lo complementa. Con esta guía vas a cargar la malla curricular y el historial de los estudiantes, entregarles una cuenta del portal, abrir la ventana de rematrícula, definir los precios del período, procesar las solicitudes que llegan cuando el pago ya está validado, abrir cursos de verano e invierno y calcular cuántos grupos conviene abrir. La rematrícula y los cursos intensivos siguen el mismo orden: **documento → elección → pago → ticket**. UPDS Cobija **no cobra nada**: el pago se hace en el portal de pagos o en caja, y UPDS Cobija se entera importando sus reportes.

## Antes de empezar

- **Rol:** solo administradores. Todas las pantallas de este grupo y sus APIs son exclusivas de admin.
- **Dónde está en el menú:** grupo **Estudiantes** de la barra lateral, con estos ítems:
  **Estudiantes**, **Soporte**, **Rematrícula**, **Cursos intensivos**, **Pagos**, **Tickets financieros**, **Documentos de identidad** e **Importar historial**. **Malla curricular** y **Apertura de grupos** están en el grupo **Académico**.
- **Orden recomendado para cada gestión:** **Malla curricular** (y correlatividades) → ofertas → grupos con cupo en **Gestión académica** → horario publicado en el **Planificador de horarios** → **Importar historial** → **Estudiantes** (claves del portal) → **Pagos** (precios y plantillas) → **Rematrícula** (ventana y electivas) → documentos, reportes y tickets → **Apertura de grupos**.
- **Grupos listos:** el estudiante solo ve, y solo puede elegir, los grupos *listos*: activos, del período de la ventana, con **capacidad cargada** y con al menos un bloque en el **horario publicado** (vigente o el próximo). Los grupos se cargan en **Docentes y académico → Gestión académica** y el horario se publica en el **Planificador de horarios**, no acá. Sin ningún grupo listo no se puede crear la ventana.
- **Qué ven los estudiantes:** entran por `/estudiante/login` con su número de documento. Su portal tiene: **Inicio**, **Historial académico**, **Rematrícula**, **Mi horario**, **Cursos de verano e invierno** y **Cambiar contraseña**. Es una sesión independiente de la de admin/docente. El **Inicio** sigue los mismos pasos que la página de rematrícula: su mensaje y su botón principal dicen el paso pendiente (documento, elección, pago, el estado de la solicitud o, si ya está realizada, «Ver mi horario»). El promedio grande del Inicio es el del período que define la beca.
- **Idioma del portal del estudiante:** está en español neutro (con «tú»). Al lado del ícono del perfil hay un selector con la bandera de España (**Español**) y la de Brasil (**Português**), y en la pantalla de ingreso otro con la de Bolivia (**Español**) y la de Brasil (**Português**); la elección queda guardada en ese navegador y también traduce los mensajes que envía UPDS Cobija. Los nombres de materias y plantillas se muestran tal como están cargados.
- **Historial académico del estudiante:** cada período muestra el semestre que cursó (por ejemplo «I/2026 · Quinto semestre»: el semestre de la malla con más materias en ese período). El promedio que ve es el **del período concluido anterior a la rematrícula** (con la ventana II/2026 abierta, el de I/2026), el mismo que define su beca.

## Paso a paso

### 1. Cargar la malla curricular

1. Abrí **Estudiantes → Malla curricular**.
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

1. Abrí **Estudiantes → Importar historial** (también hay un botón **Importar historial** arriba en **Estudiantes**).
2. En «1. Elegir archivo» seleccioná el CSV `gestion-AAAA.csv` exportado del sistema académico (48 columnas) y tocá **Ver vista previa**. Nada se guarda todavía.
3. En «2. Revisar y confirmar» mirá los conteos, los **Períodos del archivo**, las **Advertencias (se importan igual)** y las filas con error («N fila(s) con error no se importan», con su número de fila para corregir en el sistema académico).
4. Si todo está bien, tocá **Importar N fila(s)**. Aparece «Historial importado desde …».
5. Abajo, **Importaciones realizadas** muestra cada archivo, sus períodos, cuántas materias fueron nuevas o actualizadas y quién lo hizo.

Podés importar el mismo archivo, o uno más nuevo, las veces que haga falta: los estudiantes se reconocen por su documento y cada materia por su número de registro, así que no se duplican y los cambios (por ejemplo de *en curso* a *aprobada*) se actualizan.

### 3. Consultar un estudiante

1. Abrí **Estudiantes → Estudiantes**.
2. Buscá por **nombre o documento**, o filtrá por **Estado de inscripción** y **Nacionalidad** (**Bolivianos** / **Extranjeros**). Los extranjeros llevan la insignia *Extranjero*.
3. Tocá el nombre para abrir el detalle (título **Detalle de estudiante**). Ahí ves **Datos personales**, la tarjeta **Portal del estudiante**, **Documento de identidad** (ver abajo) y el **Historial académico** agrupado por período, con grupo, docente, estado y nota. Las materias que no están en la malla llevan la insignia *Fuera de malla*; los cursos de verano/invierno, *Curso intensivo*.

Registro ve ahí también las materias **retiradas**. El estudiante no: el historial de su portal no las muestra en ninguna lista ni conteo, y un período que solo tenía materias retiradas no aparece. Sus promedios no cambian, y una materia retirada de un semestre anterior sigue contando como **pendiente** en la rematrícula.

La tarjeta **Documento de identidad** vale para todos: muestra el estado (*Sin documento*, *En revisión*, *Aprobado*, *Rechazado* o *Vencido*), los archivos subidos (anverso y reverso cuando el documento tiene dos caras), los botones para aprobar o rechazar y **Abrir en la revisión de documentos**. En los extranjeros incluye además **Documentos migratorios requeridos**, lo que Registro anota a mano.

### 4. Dar acceso al portal

**Primer ingreso con la fecha de nacimiento (no hace falta crear nada antes):**

1. El estudiante entra en `/estudiante/login` con su número de documento y, como contraseña, su fecha de nacimiento: día, mes y año en 8 números (quien nació el 5 de marzo de 2001 escribe `05032001`; también vale `05/03/2001` o `5-3-2001`; no vale el año con dos cifras ni el orden mes-día).
2. En ese momento se crea la cuenta y **solo puede elegir su contraseña**: no ve ningún otro dato hasta hacerlo. La nueva no puede contener su fecha de nacimiento ni su documento.
3. Elegida la contraseña, la fecha de nacimiento no vuelve a abrir esa cuenta.

Después de 5 intentos errados, ese primer ingreso se cierra 15 minutos (aunque escriba bien la fecha); la pantalla muestra siempre el mismo mensaje. No se crea la cuenta mientras la fecha no sea correcta. La ficha del estudiante dice **hasta cuándo está cerrado**; si ya verificaste quién es, tocá **Abrir el acceso ahora** y puede volver a intentar de inmediato.

Quien todavía no entró figura como «Todavía no entró: su primera contraseña es su fecha de nacimiento». No hay nada que restablecer: entra con su documento y su fecha.

**Si la fecha de nacimiento está mal o falta:** verificá su documento, tocá **Corregir fecha de nacimiento** en **Datos personales**, escribí la fecha correcta y el **motivo**, y guardá. Quien todavía no eligió contraseña entra con la fecha corregida (si estaba cerrado por intentos errados, se abre). El registro de actividad guarda quién la cambió, el motivo y la fecha de antes y de después. Si también está mal en el SAADS antiguo, corregila allí: una nueva importación del historial la reemplaza por la del SAADS.

En la tarjeta **Portal del estudiante** se ve si **nunca ingresó**, cuándo fue el último ingreso o si está **Por elegir contraseña**. Los primeros ingresos, los bloqueos y los restablecimientos quedan en el registro de actividad (categoría del portal y de registro académico), sin la fecha escrita.

**Si no puede entrar u olvidó su contraseña:**

1. Verificá quién es (documento en mano).
2. En su ficha, tarjeta **Portal del estudiante**, tocá **Restablecer acceso** y confirmá (el botón solo aparece a quien ya tiene cuenta). La cuenta vuelve a la fecha de nacimiento, se cierran sus sesiones abiertas y se levanta el bloqueo. Una cuenta deshabilitada sigue deshabilitada.
3. Si su fecha de nacimiento falta o está mal, corregila primero (arriba) o usá la clave temporal (abajo).

**Apagar el ingreso con fecha de nacimiento:** en **Configuración → Acceso de estudiantes**, desactivá **Primer ingreso con la fecha de nacimiento**. Deja de abrir de inmediato (también las sesiones que todavía no eligieron contraseña), la pantalla de ingreso deja de mencionar la fecha (puede tardar un minuto) y queda solo la clave temporal.

**Muchos a la vez desde la red del campus:** el ingreso de estudiantes admite una ráfaga de 200 intentos y 60 por minuto desde una misma dirección. Si aparece «Demasiados intentos», que esperen un minuto.

**Clave temporal para un estudiante:**

1. En el detalle del estudiante, tarjeta **Portal del estudiante**, tocá **Generar clave temporal** (o **Generar nueva clave temporal**). Desde ese momento la fecha de nacimiento ya no abre la cuenta.
2. Se abre «Clave temporal generada». Copiala con **Copiar clave** y entregásela **en persona**: se muestra una sola vez.
3. El estudiante entra con su número de documento (da igual si lo escribe con mayúsculas o minúsculas, con o sin guiones, puntos o espacios: `I-11626046`, `i11626046` e `I 11626046` son el mismo) y esa clave, y debe cambiarla en su primer ingreso (mientras tanto el estado es *Con clave temporal*).

**Varios a la vez (hasta 100):**

1. En **Estudiantes**, marcá las casillas de los estudiantes (o **Seleccionar la página**).
2. Tocá **Generar claves temporales (N)**.
3. En el diálogo «N claves temporales generadas» tocá **Descargar CSV** (`claves-temporales-portal.csv`) antes de cerrar con **Listo**.

**Reemplazar una clave o bloquear el acceso:**

- **Generar nueva clave temporal** pide confirmación: la clave actual deja de funcionar y se cierran sus sesiones abiertas.
- **Deshabilitar cuenta** / **Habilitar cuenta** cierra o permite el ingreso; deshabilitar también cierra las sesiones abiertas.

## Lanzar la rematrícula

Hacelo en este orden, antes de que abra la ventana.

### 5. Definir los precios del período

En **Pagos → Precios** elegí **Año** y **Período** (las columnas del reporte; I/2027 es 2027 y 1). Un período nuevo empieza copiando el anterior; con **Editar** cambiás el monto por cuota, las cuotas y si **Se cobra en este período**. Planes, cotizaciones, comprobantes y exportaciones leen estos valores, y cada solicitud guarda los montos con los que se hizo.

| Concepto (valores iniciales) | Cuota | A quién |
|------------------------------|-------|---------|
| Sin beca | 1650 Bs × 5 | Según el plan |
| Beca Desafío (promedio de 61 o más) / Diferenciado 20% | 1320 Bs × 5 | Según el plan |
| Beca Fundador (promedio mayor a 64) / Diferenciado 50% | 825 Bs × 5 | Según el plan |
| 1, 2 o 3 materias reprobadas | 240, 480 o 720 Bs × 5 | Según el plan |
| Carnet universitario | 250 Bs × 1 | A todos |
| Rotación | 400 Bs × 1 | Solo a quien Finanzas suscriba |
| Otro cobro | Sin precio: se cobra lo que diga el reporte | Solo a quien Finanzas suscriba; no es parte de la rematrícula |

Las becas exigen **no haber reprobado nunca una materia**; el promedio es el del último período regular con notas finales. Sin beca, quien toma hasta la mitad de las materias de su semestre va a Diferenciado 50% y hasta el 75%, a Diferenciado 20%.

### 6. Asignar las plantillas

Finanzas usa una plantilla por concepto y los nombres varían. En **Pagos → Plantillas** indicá el concepto de cada una (también podés **Agregar plantilla** antes de que llegue en un reporte). La pantalla **sugiere** un concepto por el nombre, pero no guarda nada hasta que lo aceptás. Se compara por concepto, nunca por monto. Las plantillas de cursos intensivos no llevan concepto. **Mientras el período no tenga ninguna plantilla asignada no se envía ninguna solicitud**, se haya pagado lo que se haya pagado; la vista previa de la importación lista las plantillas sin concepto.

**Otro cobro** es para las plantillas que no son parte de la rematrícula, por ejemplo un seguro. No detiene el plazo y su pago no cuenta como dinero de la elección (el estudiante puede seguir anulando o cambiando). Si su Cuota 1 está sin pagar, se sigue pidiendo junto con lo demás y la solicitud no se envía hasta pagarla.

**Sacar de la rematrícula una plantilla ya pagada** (pasarla a **Otro cobro** o ponérsela a un curso intensivo) dice antes **cuántos estudiantes en espera pagaron en ella** y pide confirmar. Esas solicitudes **ya no pierden el lugar solas**: cuando vence su plazo se abre **Plazo vencido con pago o ticket**. El ticket muestra el pago como **Otro cobro** o, si la plantilla pasó a un curso intensivo, la nombra.

**Cambiar o quitar el concepto de una plantilla en uso** pide confirmar y dice antes a cuántas solicitudes en espera afecta. El cambio, por sí solo, **no abre tickets ni manda avisos**: las solicitudes que quedan distintas pasan a revisión (plazo detenido y «No pagues todavía») y el siguiente corte abre lo que siga distinto (un cobro que falta se abre con un corte completo). Si el mapeo queda correcto, las solicitudes que ya están completas se envían en el momento. Con miles de solicitudes en espera, guardar tarda unos segundos y los estudiantes que guardan en ese momento esperan; conviene hacerlo fuera de las horas de más uso.

Una plantilla **pagada** y sin concepto (o sin ninguna asignada) puede ser lo que falta de la elección: el plazo de esa solicitud se detiene, **sin abrir un ticket por estudiante**, y el estudiante lee que se recibió su pago y que Registro lo está revisando. La vista previa, el resultado de la importación y **Esperando pago** dicen **cuántos esperan el mapeo**. Al asignar el concepto (o la plantilla a un curso) se vuelven a evaluar solos y el plazo corre completo de nuevo. Ponerle a un curso una plantilla con pagos **no se puede deshacer**: un curso con pagos conserva su plantilla. En **Esperando pago**, cuando se cobra un plan aceptado en lugar del elegido, la fila dice **Se le cobra**. **Asigná todas las plantillas antes de abrir la ventana**: quien ya pagó en una sin concepto lee *en revisión* incluso antes de elegir.

### 7. Abrir la ventana

1. En **Rematrícula → Ventanas de rematrícula** tocá **Nueva ventana**: **Período a rematricular** (`I/2027`, `II/2027`, `INV/2027` o `VER/2027`), **Desde** y **Hasta**, en hora de Bolivia. Después solo se cambian las fechas (**Cambiar fechas**).
2. Revisá los **plazos**: **días de reserva** (3; de 1 a 30) y **días para pagar tras el cierre** (5; de 0 a 60). La **fecha límite de pago** es **Hasta** más esos días.
3. En **Configuración del período** revisá **Grupos sin habilitar** (sin cupo, sin horario publicado o inactivos), asigná la materia de cada espacio en **Electivas de la malla** (una materia no puede ocupar dos) y confirmá el **período de pago** (**Año** y **Período**). Sin período no se completa ninguna rematrícula. Si cambiás o quitás el período cuando ya hay solicitudes en espera con pagos, la pantalla dice cuántas son y pide confirmar: esos pagos dejan de contar.
4. Si vas a recibir pedidos de cambio desde el portal, completá las **dos fechas** de la ventana (en **Nueva ventana** o **Cambiar fechas**): **Último día para pedir cambio de grupo** y **Último día para pedir retiro de materia**. Valen hasta ese día inclusive, en hora de Bolivia, y no dependen del cierre de la ventana. **Sin fecha, el estudiante no puede pedirlo** y el portal se lo dice. Registro puede crear cambios en cualquier momento (paso 14).

## Durante la rematrícula

### 8. Qué hace el estudiante

1. **Documento.** El extranjero sube su documento migratorio y el nacional su **cédula de identidad**. Toca **Subir mi documento** y el portal lo guía a pantalla completa, una cosa por pantalla: elegir el documento (solo extranjeros), cada cara (**Tomar foto** o **Elegir archivo**), leer el texto, aceptar por separado la autorización y la declaración, y **Revisar y enviar**. Puede volver atrás o cerrar: lo que eligió se conserva mientras no recargue ni cierre la página, y si falla la conexión reintenta sin elegirlo de nuevo. Para elegir grupo basta *En revisión* o *Aprobado*.
2. **Elección** de grupo y materias. La solicitud queda **Esperando pago**, con su plan, sus montos y su lugar reservado. Registro no la ve en el tablero, la tabla, los indicadores, el Excel ni la búsqueda global.
3. **Pago** en el portal de pagos. El portal muestra **qué falta pagar**: cada línea de su elección (plan, reprobadas, carnet) y lo que además exige el reporte (la Cuota 1 de otras plantillas, como **Rotación**, y las cuotas vencidas de períodos anteriores), cada una como pendiente o pagada. La lista **Esperando pago** muestra lo mismo a Registro. Cuando Finanzas ya cargó un concepto, vale el **monto del reporte**, no el precio del período. Las líneas de la elección no desaparecen al cerrar un ticket de plan: sin cargo en el reporte se siguen debiendo. Solo cuando no falta nada el portal dice que el pago está registrado. El monto del reporte vale **también cuando es 0**: una Cuota 1 cobrada en 0 Bs está saldada, se muestra **Sin costo** y nunca se pide el precio del período.
4. **Solicitud.** Pasa sola a *Pendiente* cuando el pago es válido (al día y Cuota 1 pagada en plazo), el plan coincide o Registro cerró su ticket financiero, y el documento lo permite (extranjero: *Aprobado*; nacional: subido y no rechazado). Se revisa al importar un corte, al decidir un documento, al cerrar un ticket y al elegir.

**Cualquier Cuota 1 pagada del período es dinero de la solicitud** (salvo la de un curso intensivo o la de **Otro cobro**), sea del plan elegido, de otro, del carnet o sin concepto:

- Con algo pagado ya **no puede anular**: solo Registro (paso 13).
- La elección **se congela** si lo pagado es un plan de semestre, una reprobada o una plantilla sin concepto. El carnet o la rotación solos no la congelan.
- Para que cambie una elección congelada que espera pago, **Observar** con **Cambio de materias** (paso 12).

Elegir se cierra con la ventana; pagar y validar, no. Si el estudiante guarda una elección mientras se aplica un corte, espera a que termine y se evalúa con esos datos.

**La reserva del lugar:**

- Dura los días de reserva y **nunca pasa la fecha límite**. Cambiar la elección no la alarga, tampoco pasando por una que no coincide y volviendo.
- **Se detiene** mientras Registro revisa los pagos (un ticket financiero abierto, o dinero en una plantilla sin concepto **mientras falte algo de la elección**, también si ya habías aceptado un cobro faltante) y, en extranjeros, con el documento *En revisión*. Al terminar la pausa vuelve a correr completa, aunque pase la fecha límite.
- **«No pagues todavía»** sale solo mientras Registro revisa los pagos, y entonces el portal no muestra montos y el plazo no corre: nadie pierde el lugar mientras lee eso. Un extranjero con el documento en revisión también tiene el plazo detenido: si le falta pagar algo, el portal le dice «No pagues todavía: Registro está revisando tu documento. Te avisaremos.» y no muestra montos (**Esperando pago** sí muestra a Registro lo que debe). Si lo pagado no se puede ubicar o es de otro plan, el portal lo avisa ya al **cambiar la elección**, antes de guardarla.
- El sistema **libera solo** un lugar únicamente si la solicitud está **limpia**: ningún pago del período en ninguna plantilla (a tiempo o tarde, con concepto o sin él, **Otro cobro** incluido, usable o no; no cuentan los cursos intensivos), sin importar el orden entre el mapeo, el corte y la elección, y **ningún ticket financiero nunca**. Lo hace un **corte completo** cuyos archivos se exportaron **después** del último día de pago: la solicitud queda *Anulada*, el estudiante recibe el aviso, que **nombra lo que faltaba** con los mismos nombres que veía en el portal, y puede volver a elegir si la ventana sigue abierta. Cuenta la **Fecha Pago** (hora de Bolivia), no la de importación.
- Si no está limpia, ese corte **no libera el lugar**: abre **Plazo vencido con pago o ticket** y decides tú (paso 11). La vista previa cuenta aparte los lugares que se liberan y los que pasan a Registro.
- Entre el último día de pago y ese corte, el estudiante y la lista **Esperando pago** leen **Plazo vencido**.
- Un pago posterior a la liberación abre **Pago fuera de plazo**; si vuelve a elegir mientras el ticket está abierto (o Registro lo cerró como *usable*), ese pago se usa. Un pago hecho tarde por quien **todavía tiene su lugar** no abre ese ticket: entra en **Plazo vencido con pago o ticket**.
- Un pago sobre un plan que Finanzas anuló deja de contar cuando ya cargó el plan elegido en su lugar.
- Una solicitud pagada que su documento no deja enviar, pasada la fecha límite, abre **Pago sin inscripción**. Al aprobar el documento se envía sola y el ticket se cierra.

### 9. Revisar los documentos (todos los días)

1. En **Documentos de identidad → Documentos subidos** revisá los *En revisión* (también se puede desde la ficha del estudiante o la solicitud).
2. **Aprobar** (en un documento migratorio hay que elegir cómo vence: una **Fecha de vencimiento** o **Sin vencimiento**; en la cédula la fecha es opcional) o **Rechazar** con un **Motivo** (5 a 500 caracteres). El estudiante recibe el resultado y, si fue rechazado, puede subir otro.
3. **Reabrir revisión** devuelve a *En revisión* un documento ya decidido, con motivo. Una rematrícula realizada no cambia.

Cualquier forma de aprobar un documento (la decisión sobre lo subido, la verificación automática, **Registrar** en la ficha o cambiar los tipos requeridos) hace avanzar en el momento las solicitudes pagadas.

El extranjero sube **una** de estas alternativas: **Tarjeta vecinal fronteriza** (anverso y reverso), **Residencia MERCOSUR** (anverso y reverso) o **Hoja de entrada a trámite** (un solo archivo; sin vencimiento indicado, vence 90 días después de su emisión o de la subida). La cédula va siempre con anverso y reverso. Fotos o PDF de hasta 10 MB cada uno (PDF, JPG, PNG o WEBP), hasta 5 envíos en 24 horas. Las tarjetas y residencias subidas antes con una sola cara siguen valiendo y se revisan como están; si falta la otra, rechaza con el motivo **Falta un lado** y el estudiante sube las dos. Antes de enviar, el estudiante autoriza el uso de sus datos (textos en `docs/legal/declaracion-documentos-migratorios.md`). El filtro **Con ticket** muestra los que necesitan atención; el botón de configuración cambia los días de la constancia (1 a 365) y los envíos diarios (1 a 20).

**Documentos requeridos de extranjeros** (la forma anotada por Registro, que sigue valiendo): en **Documentos de identidad → Tipos de documento** definí la lista (**Tiene vencimiento**, orden, **Desactivar**); en la ficha del estudiante usá **Registrar**, **Editar** o **Quitar**. Queda *Regularizado* con un documento subido y aprobado, o con todos los requeridos vigentes.

### 10. Importar los reportes (cada vez que Finanzas los exporta)

1. Descargá del portal de pagos **un archivo por plantilla** (.xlsx) con las columnas `Plantilla`, `Año`, `Periodo`, `Documento de Identidad`, `Monto`, `Código Cuota`, `Cuota`, `Estado Pago Nombre` y `Fecha Pago`, y anotá qué día los exportaste.
2. En **Pagos → Importar** subilos **juntos** (hasta 20, 10 MB cada uno) y poné la **Fecha en que exportaste los archivos**. Con una fecha equivocada se puede liberar el lugar de quien sí pagó.
3. **Ver qué pasará** no guarda nada: muestra filas, pagos nuevos, documentos desconocidos, plantillas sin concepto (con su sugerencia) o faltantes, y los efectos (enviadas, lugares liberados, **plazos que decide Registro**, tickets, cursos). Avisa si la fecha de exportación es **anterior a la del último corte**.
4. **Confirmar importación**. Todo o nada. Si cambiaron los archivos, la configuración o **quiénes** pierden su lugar desde la vista previa, no se aplica nada y se muestra la vista nueva.

Los archivos juntos no pueden pasar de **20 MB**. Un libro con más de 100.000 filas, 100 columnas o 80 MB descomprimidos se rechaza.

El corte es **completo** si trae todas las plantillas necesarias del período. Uno **parcial** guarda pagos y puede enviar solicitudes, pero no libera lugares ni abre tickets financieros, salvo **Plan distinto** por dinero ya pagado en un plan no elegido. Reimportar no duplica (manda el **Código Cuota**) y una cuota que figuró *PAGADO* queda pagada aunque después aparezca distinta (se muestra como alerta): que un pago deje de aparecer no significa que se devolvió; eso solo lo decide Registro al cerrar un ticket. Si Finanzas devuelve la cuota a sin pagar y se vuelve a pagar, con otra **Fecha Pago**, es un **pago nuevo** aunque tenga el mismo código.

**Al día** = la **Cuota 1** pagada en cada plantilla vigente del período y ninguna cuota de un período anterior *VENCIDO* sin pagar. Las plantillas anuladas completas no cuentan; las cuotas *ANULADO* sueltas quedan para revisión manual.

### 11. Resolver los tickets financieros (todos los días)

Con al menos un corte completo se compara lo que la elección espera (plan, reprobadas y cargos para todos; **Rotación** no se compara, pero hay que pagarla) con las plantillas del estudiante. El estudiante solo ve que Finanzas está revisando; nunca las notas internas.

| Ticket | Cuándo se abre |
|--------|----------------|
| **Plan distinto** | Las plantillas no coinciden con la elección (o tiene dos planes de semestre) |
| **Cobro faltante** | Falta un cargo que se esperaba. No se abre si hay dinero en una plantilla sin concepto y ese cargo no tiene ninguna asignada: espera el mapeo |
| **Pago fuera de plazo** | Llega un pago de una solicitud cuyo lugar ya se liberó, hecho después del plazo |
| **Plazo vencido con pago o ticket** | Terminó el plazo de una solicitud que tiene algún pago del período o tuvo algún ticket: su lugar no se libera solo |
| **Curso no abierto** | Hay un pago de un curso cancelado o que no se abrió |
| **Pago sin inscripción** | Hay un pago sin una inscripción que lo use: de un curso sin inscripción activa o de una rematrícula anulada (por Registro, o por el estudiante antes de que el pago se importara) |
| **Ajuste por cambio** | Se completó un retiro de materia y el monto de la rematrícula cambia. Solo lo cierra Registro, con un motivo y eligiendo qué monto vale (paso 14) |
| **Documento vencido con pago** | Alguien ya pagó (una rematrícula o un curso que espera) y no puede avanzar porque **venció la aprobación de su documento** |

En **Tickets financieros** abrí cada uno, **tomalo** o asignalo, arreglá con Finanzas y esperá el siguiente corte completo (se cierra solo cuando coincide) o cerralo con **Cerrar ticket** y un motivo (5 a 500 caracteres), aunque sigan sin coincidir: no se reabre por lo mismo. Cerrar un ticket de plan **solo acepta la diferencia**: el estudiante sigue debiendo lo que muestra su pantalla y la solicitud se envía cuando eso está pagado; si cerraste un **Plan distinto**, el plan que cobra Finanzas ocupa el lugar del elegido y la línea lleva su nombre.

**Cómo se ve.** En el celular los filtros se pliegan bajo **Filtros** (también en las solicitudes de cursos intensivos). **Tickets financieros** abre en **Tablero**; con **Tabla** ves la lista, y tu elección se recuerda. El tablero tiene **Por atender** (abierto, sin responsable), **En atención** (abierto, con responsable) y **Resuelto**. Cada tarjeta muestra estudiante y documento, tipo de ticket, si viene de **Rematrícula** o de un **Curso intensivo**, hace cuánto se abrió y el responsable. Tócala para abrir el ticket, o toca **Tomar**. Si otra persona lo tomó después de que cargó tu pantalla, no se cambia y se avisa quién lo tiene (igual en las solicitudes de cursos intensivos); para pasarlo a otra persona a propósito, usa **Asignar a** dentro del ticket. Arrastrarla a **En atención** lo toma y devolverla a **Por atender** lo suelta (con teclado: foco en el asa, Espacio, flechas y Espacio). Soltarla en **Resuelto** solo abre el ticket: se cierra con **Cerrar ticket**, su motivo y, si corresponde, qué pasa con el pago. De **Resuelto** no se vuelve. Los filtros **Tipo**, **Origen**, **Responsable** y **Estudiante** valen en las dos vistas; **Estado**, solo en la tabla, y el contador **Resueltos** la abre.

**Quién queda como responsable.** Quien resuelve un ticket o lo mueve pasa a ser su responsable, aunque lo tuviera otra persona. Vale igual para las solicitudes de rematrícula, los cambios, los tickets financieros y las solicitudes de cursos intensivos: marcar como realizada, observar, reabrir, rechazar, anular, cerrar un ticket, **Corregir resultado** y **No abrir** un curso (cada solicitud anulada). Si el ticket era de otra persona, el aviso lo dice. El historial de la solicitud o del cambio anota la reasignación; la de un ticket financiero queda en el registro de actividad.

- Una acción que se rechaza no cambia el responsable.
- Soltar un ticket financiero en **Por atender** lo deja sin responsable: eso significa la columna.
- Lo que el sistema cierra o mueve solo (cortes, documentos, la revisión diaria) conserva su responsable, igual que **Confirmar curso**.
- **Tomar** sigue avisando si otra persona lo tomó después de que cargó tu pantalla.

**Lo que aceptas queda aceptado.** Cerrar un **Plan distinto** o un **Cobro faltante** acepta exactamente la diferencia que muestra el ticket: qué concepto de la elección falta y qué plan lo reemplaza (o ninguno). El ticket abierto muestra siempre lo que dice el último reporte, también después de un corte parcial. Otros cargos, cortes parciales y cambios de precio no anulan lo aceptado: se suman a lo que se debe. Solo termina si el estudiante cambia de plan o Finanzas cobra otro plan más; en ese caso se abre un ticket por la diferencia nueva. Un plan aceptado **en lugar de otro** vale mientras ese reemplazo siga cargado: si Finanzas lo anula y no carga el elegido, vuelve a faltar un cobro, se abre su ticket y el plazo se detiene. Un cobro aceptado como faltante, sin reemplazo, sigue aceptado, también si antes habías aceptado un plan en su lugar y Finanzas lo anuló.

**Plazo vencido con pago o ticket.** El ticket muestra lo que pagó, lo que falta y las decisiones anteriores; mientras está abierto, el plazo está detenido, el estudiante lee que Registro está revisando y **Esperando pago** dice **Decide Registro**. Elige una de las dos opciones, con un motivo:

- **Liberar el lugar:** la solicitud queda *Anulada* y se le avisa. Si hay dinero de la elección, además decides qué pasa con ese pago (usable o no), y no se abre un segundo ticket por él. Para deshacerlo, **Reabre** la solicitud. Si el pago queda *usable*, el aviso y el portal dicen cuánto sigue a favor del estudiante.
- **Dar más plazo:** eliges el último día de pago (desde hoy y hasta 60 días después; puede pasar la fecha límite de la ventana). Cuentan los pagos hechos hasta ese día: si ya está completo, se envía enseguida. Si ese plazo también termina, se abre un ticket nuevo.

Si antes de decidir un corte o un cambio de mapeo deja la solicitud completa **dentro de su plazo**, se envía sola y el ticket se cierra.

**Documento vencido con pago.** Se abre el día que se detecta (la revisión diaria o un corte, lo que llegue antes), también si ese pago ya se había cerrado como *usable*, y una sola vez por cada documento vencido. El ticket nombra el documento, su fecha de vencimiento y enlaza a la revisión. Mientras está abierto, el lugar se mantiene y el plazo está detenido; el estudiante lee que suba su documento de nuevo y que su pago está seguro.

- **Se cierra solo** cuando aprobás el documento nuevo (en la rematrícula de un nacional, cuando sube la cédula nueva) y la solicitud sigue enseguida. Un documento nuevo rechazado deja el mismo ticket abierto.
- **No se abre** al lado de otro ticket abierto de la misma solicitud (por ejemplo **Plazo vencido** o **Plan distinto**): primero se resuelve ese.
- **Cerrar ticket** (con motivo) no libera el lugar ni decide sobre el dinero; para eso está **Anular**. No vuelve a abrirse por el mismo documento.
- En los cursos, al **cerrar el curso** este ticket se cierra y queda **Pago sin inscripción**, donde sí se decide sobre el pago.

Al cerrar un ticket de dinero (**Pago fuera de plazo**, **Pago sin inscripción**, **Curso no abierto**) hay que decidir **qué pasa con el pago**:

- **El estudiante puede usar este pago para inscribirse:** el pago cuenta para esa inscripción, aunque sea tardío. El estudiante puede volver a elegir o solicitar el curso, y podés **Reabrir** la solicitud.
- **El pago ya no sirve para inscribirse** (por ejemplo, se devolvió o se trasladó): esos pagos dejan de contar y no puede inscribirse en esa ventana o curso. Si la solicitud todavía esperaba, pierde su lugar.

Si un mismo pago quedó cubierto por varios tickets, vale **la decisión más reciente**, y corregir un ticket antiguo no cambia los pagos que una decisión posterior cubre. Cuando «ya no sirve» vaya a anular una solicitud que espera, el diálogo lo dice antes de confirmar. La decisión vale **solo para los pagos que existían al cerrar el ticket**. Un pago es una cuota (su código) con su **Fecha Pago**: una cuota devuelta y pagada otra vez es un pago nuevo, que un «ya no sirve» anterior no cubre. Si llega un pago nuevo y no hay una inscripción activa, se abre otro ticket (en el siguiente corte completo para una solicitud anulada); al cerrarlo como *usable* el estudiante puede inscribirse. En los cursos intensivos es igual.

**Se decide sobre lo que viste.** Un ticket sobre dinero muestra los pagos que cubre. Si desde que lo abriste llegaron otros (o cambiaron), no se cierra: el ticket se actualiza, los muestra y vuelves a elegir qué pasa con el pago.

**Si te equivocaste**, abrí el ticket cerrado y usá **Corregir resultado** (motivo de 5 a 500 caracteres). El ticket guarda el historial de decisiones. No se puede marcar como no utilizable un pago que una inscripción ya usó.

### 12. Atender la lista de espera y las solicitudes

**Rematrícula** tiene cinco pestañas: **Solicitudes** (ya pagadas), **Cambios** (pedidos sobre rematrículas ya realizadas, paso 14), **Auditoría SAADS** (paso 14b), **Esperando pago** (estudiante, grupo, plan, lo que debe —nada mientras Registro revisa sus pagos—, fin de la reserva, motivo de pausa: ticket, documento o falta el concepto de una plantilla, y cuántos esperan ese mapeo; se puede pedir **Cambio de materias** o **Anular**) y **Configuración del período**.

1. En **Solicitudes**, **Cómo va la rematrícula** resume estados, pendientes sin asignar, mediana de atención, realizadas por día, semestres y carga por responsable.
2. Usá **Tablero** o **Tabla** (25 por página; el tablero carga de a 30). Filtrá por **Semestre**, **Nacionalidad**, **Responsable** o **Buscar**. En el tablero podés arrastrar (o con Espacio y flechas) a *Realizada*, *Observada* o *Pendiente*; a *Anulada* no se arrastra: se usa **Anular**. Con **Exportar Excel** bajás lo filtrado.
3. Al abrir una solicitud revisá **Pago**, el documento (**Documentos migratorios** o **Cédula de identidad**), **Materias y grupos**, montos, contacto e **Historial y notas internas** (las notas no llegan al estudiante). **Tomar** o **Asignar a** define el responsable.
4. En **Materias de recursado y pendientes** asigná el grupo de cada materia: UPDS Cobija verifica que esté habilitado, tenga cupo, no choque y las correlativas. **Cambiar grupo** mueve el grupo principal con un motivo que el estudiante lee. Con la solicitud ya *Realizada* no se cambia así: se crea un cambio (paso 14).
5. Registrá la rematrícula en el sistema académico anterior y tocá **Marcar como realizada**: pide documento aprobado (también la cédula), ningún ticket abierto, pago *Al día*, correlativas y grupo en cada materia. Si algo falta, el botón queda deshabilitado, dice qué es y lleva a resolverlo. El estudiante recibe el comprobante (**Descargar comprobante (PDF)**) y su horario.
6. **Observar** pide **Motivo** y **Mensaje para el estudiante** (mínimo 5 caracteres). Con **Cambio de materias** el estudiante puede cambiar grupo y materias mientras la ventana siga abierta, sin perder el lugar al guardar; si coincide y está pagado vuelve a *Pendiente*, si no espera en **Esperando pago**. También sirve para una solicitud que **espera pago** (sigue esperando, pero deja de estar congelada). Con la ventana cerrada se rechaza: extendé antes las fechas. Con **Documento de identidad**, **Pago pendiente** u **Otro** solo puede reenviar lo mismo. **Reabrir como pendiente** deshace una realizada u observada.

### 13. Anular o reabrir una rematrícula

**Anular** está en la solicitud (*Pendiente* u *Observada*) y en **Esperando pago**, con la ventana abierta o cerrada. Pide un motivo (5 a 500 caracteres), muestra las consecuencias y pide confirmación. Una *Realizada* primero se reabre como pendiente; con un cambio *Pendiente* o un ticket **Ajuste por cambio** abierto no se puede reabrir (paso 14).

- Se libera el cupo, se cierran los tickets de plan abiertos y el estudiante recibe un aviso **sin el motivo**, que queda solo en el historial.
- Si alguna Cuota 1 del período está pagada se abre **Pago sin inscripción**. También si ese pago llega en un corte completo posterior, tanto si la anuló Registro como el propio estudiante. Un cupo liberado por falta de pago conserva su regla (**Pago fuera de plazo**).
- **Quién puede volver a elegir.** El estudiante que anuló sin pagar puede; si el pago aparece después, al elegir de nuevo se usa y el ticket se cierra solo. No puede quien tiene una solicitud pagada que Registro anuló (mientras el ticket está abierto), ni aquel cuyo pago Registro cerró como **no utilizable**: el portal le dice que se acerque a Registro, no le ofrece elegir y no le llegan recordatorios. Cerrado como **usable**, puede volver a elegir.
- **Reabrir** vale para las que anuló Registro, las que liberaste en un **Plazo vencido** (también sin pago, hasta la fecha límite de pago), las que perdieron el lugar con un pago usable o sin decidir, y las que anuló el estudiante cuyo pago se cerró como *usable*, **aunque la ventana ya haya cerrado**. Vuelve a ocupar el cupo: el grupo principal debe seguir habilitado y con lugar (si no, el mensaje lo dice: habilitalo o ampliá el cupo), y una materia cuyo grupo se llenó vuelve a «Por asignar». Se cierra el ticket abierto y la solicitud sigue el recorrido normal: si ya está pagada y el documento lo permite vuelve a *Pendiente*; si no, espera en **Esperando pago** con un plazo nuevo. Sin pago registrado solo se puede reabrir una que anuló o liberó Registro y hasta la fecha límite de pago.

### 14. Cambios después de una rematrícula realizada

Cuando la rematrícula ya está *Realizada* y el estudiante quiere otro grupo o retirar una materia, se abre un **cambio**: un pedido aparte, ligado a esa solicitud. La solicitud sigue *Realizada*, con su horario, su comprobante y su QR, hasta que el cambio se complete. No sirve para agregar materias ni para cambiar o dejar un curso intensivo.

| Tipo | Qué permite | Qué no |
|------|-------------|--------|
| **Cambio de grupo** | Cambiar el grupo principal, o el grupo de una materia recursada o pendiente | Solo grupos listos, del mismo semestre, con cupo y sin choque con las otras materias |
| **Retiro de materia** | Retirar una o varias materias | No puede quedar sin materias, ni solo con materias pendientes: eso es anular la rematrícula |

Los estados son **Pendiente**, **Realizado**, **Rechazado** y **Cancelado**. Hay **un solo cambio Pendiente** por rematrícula.

**Pedir un cambio**

- **El estudiante**, en **Rematrícula** de su portal, tarjeta **Cambios en tu rematrícula**: toca **Cambiar de grupo** o **Retirar una materia**, elige, escribe el **Motivo** (5 a 500 caracteres), toca **Revisar pedido**, compara el antes y el después y confirma con **Enviar pedido**. Antes de un retiro lee «Finanzas revisará lo que llevas pagado. Retirar una materia no garantiza una devolución.» Solo puede hasta la fecha de cada tipo (paso 7).
- **Registro**, para quien va a ventanilla: abrí la solicitud realizada y, en la sección **Cambios**, tocá **Crear cambio**. Elegí **Cambio de grupo** (**Qué se cambia** y **Grupo nuevo**) o **Retiro de materia** (**Materias que se retiran**), escribí el **Motivo** y tocá **Guardar cambio**. No dependés de las fechas.

Al pedir un cambio de grupo, el lugar en el grupo nuevo **queda reservado** y el actual se conserva: los dos cuentan para el cupo hasta que se resuelva. El estudiante puede tocar **Cancelar pedido** mientras está *Pendiente*.

**La pestaña Cambios**

En **Rematrícula → Cambios** (el número de la pestaña son los pendientes) está el **Tablero** con **Pendiente**, **Realizado** y **Rechazado**; los cancelados aparecen con **Cancelados → Mostrar**. Con **Tabla** ves la lista, con el filtro **Estado**. Valen **Tipo**, **Responsable** y **Estudiante**. Cada tarjeta se puede **Tomar**. Soltarla en *Realizado* o *Rechazado* **solo abre el cambio**: nada se aplica sin confirmarlo ahí.

El cambio muestra **Antes y después**, **Montos** (en un retiro: antes, después y pagado), **Motivo y quién lo pidió** e **Historial y notas internas** (las notas no llegan al estudiante). Si ya no se puede aplicar, **No se puede completar ahora** dice por qué.

**Completar, después del sistema académico anterior**

1. Hacé **primero** el cambio en el SAADS antiguo.
2. En el cambio tocá **Marcar como realizado**, marcá **Ya hice este cambio en el SAADS antiguo** y confirmá.
3. Recién ahí se actualizan materias, grupos, horario, comprobante y la página del QR, se libera el lugar anterior y se avisa al estudiante. Todo se vuelve a revisar (cupo, grupo listo, choques y que la solicitud siga *Realizada*): si algo ya no vale, no se aplica nada y se dice el motivo.

**Rechazar:** tocá **Rechazar**, escribí el **Motivo del rechazo** (5 a 500 caracteres; **el estudiante lo lee**) y confirmá con **Rechazar cambio**. Se libera el lugar reservado y todo queda como estaba.

**Una materia reprobada retirada se paga igual.** Retirar una materia recursada no baja lo que se debe: su cargo de reprobadas se mantiene y sigue contando para el plan del semestre. Por eso un retiro de recursadas solas no cambia ningún monto ni abre ticket. En un retiro mixto, solo las materias regulares pueden cambiar el plan. El estudiante lo lee antes de enviar («Esta materia reprobada se paga igual aunque no la lleves este semestre») y Registro lo ve al crear el cambio y al abrirlo.

**Retiros y el ticket «Ajuste por cambio»**

Si al completar un retiro el monto de la rematrícula cambia, se abre un ticket **Ajuste por cambio** en **Tickets financieros**. Hasta que se cierre, la solicitud conserva el monto anterior en las pantallas, el comprobante y el QR.

1. Abrí el ticket: **Montos del cambio** muestra **Antes**, **Después** y **Pagado** (lo pagado hoy) y **Ver el cambio**.
2. Decidí con Finanzas y en **Qué monto vale** elegí **Se aplica el monto nuevo** o **Se mantiene el monto anterior**.
3. Escribí el **Motivo** (lo ve solo el personal) y tocá **Cerrar ticket**.

El ticket no frena el horario ni el comprobante. Una devolución se gestiona con Finanzas, fuera de UPDS Cobija. Mientras está abierto **no se puede reabrir, observar ni anular** la solicitud, ni completar otro retiro. Los cortes de pagos no abren tickets de plan para una rematrícula realizada.

**Qué lee el estudiante**

- Mientras está *Pendiente*: **Tu pedido está en revisión**, «Tu horario sigue igual hasta que Registro lo resuelva.»
- Al resolverse: **Tu último pedido** con **Realizado** o **Rechazado** (con el motivo), y los anteriores en **Pedidos anteriores**. El portal muestra los cambios de la ventana vigente; al programarse la siguiente dejan de verse ahí.
- Después de un retiro: «Finanzas está revisando el monto de tu rematrícula. Te avisaremos cuál se aplica.», y luego «Se aplica el monto nuevo: … en el período.» o «Se mantiene el monto anterior: … en el período.» Sin diferencia: «El monto de tu rematrícula sigue igual.»
- El comprobante lleva **Último cambio** con su fecha. Uno impreso antes sigue verificando: su QR muestra los datos actuales y avisa «Este comprobante cambió después de imprimirse: estos son los datos actuales.», también cuando cambió el monto por decisión de Finanzas.

### 14b. Registrar en el SAADS y auditar con su reporte

El registro oficial se sigue haciendo en el SAADS antiguo, materia por materia. El SAADS no conoce los grupos M-1, T-1 o N-1: a cada materia abierta le asigna una **letra** (por ejemplo, Anatomía Humana I «D»). UPDS Cobija guarda qué letra corresponde a cada materia de cada grupo, la muestra en cada ticket y después compara lo registrado en el SAADS con los tickets. La misma letra se repite en otros semestres, por eso se compara siempre materia y letra, nunca la letra sola.

**Recorrido de Registro:** 1) carga las letras, 2) registra en el SAADS, 3) genera el reporte del SAADS, 4) impórtalo, 5) lee cada resultado, 6) completa en lote.

**1. Carga las letras** (una vez por ventana, en **Rematrícula → Configuración del período → Letras SAADS**):

- Toca **Descargar plantilla**: trae, por cada grupo listo, una fila «Todas las materias del grupo» y una por materia, con las columnas `Semestre`, `Grupo`, `Código materia`, `Materia` y `Letra SAADS`.
- Completa la **Letra SAADS** (1 a 3 letras). La letra de la fila del grupo vale para todas sus materias; la de una materia la reemplaza. Una celda vacía deja la letra como estaba.
- Toca **Importar plantilla**. Si alguna fila tiene un error no se importa nada y ves la lista `Fila N: …`. También puedes editarlas en la tarjeta y tocar **Guardar letras** (ahí se quita una letra).

**2. Registra en el SAADS.** Abre el ticket: en **Materias y grupos → Registro en SAADS** está, en orden, cada materia con el código como lo escribe el SAADS (`MRF-0100`), el grupo y la **letra** (o **Sin letra**). El botón copia «código letra». Una solicitud que espera pago o está anulada no muestra nada: no se registra. El Excel de solicitudes trae la columna **Letras SAADS**. Para un **cambio** pendiente, la hoja del cambio dice **Qué escribir en el SAADS**: cada materia con su letra antes y después, o **Retirar la materia**. Hazlo en el SAADS y recién entonces márcalo como realizado.

**3. Genera el reporte** de registro por grupo de materia en el SAADS (una hoja por materia abierta, con su código, período, letra y estudiantes).

**4. Impórtalo** en **Rematrícula → Auditoría SAADS**: elige el archivo y toca **Revisar archivo**. Ves el período, las materias abiertas, los estudiantes, los registros, los documentos que no son de ningún estudiante y a qué reporte reemplaza; todavía no se guardó nada. Toca **Importar reporte** (o **Importar y reemplazar**). El período tiene que ser el de la ventana (`2/1/2026` es II/2026, `1/1/2027` es I/2027); si no, se rechaza. Si alguna hoja no se puede leer no se importa nada. Queda el historial de importaciones. Límites: 10 MB, 2000 hojas y 5000 filas por hoja.

**5. Lee cada resultado.** Se auditan las solicitudes *Pendientes*, *Observadas* y *Realizadas*, con las materias y grupos que tienen hoy (los cambios completados ya cuentan). Las que esperan pago y las anuladas quedan fuera.

| Resultado | Qué significa y qué hacer |
|-----------|---------------------------|
| **Coincide** | Está en todas sus materias con la letra correcta y en nada más. |
| **Faltan materias** | Alguna materia del ticket no está registrada: regístrala. |
| **Grupo distinto** | Alguna materia está con otra letra: corrígela en el SAADS o el grupo del ticket. |
| **Materias de más** | Está en materias que el ticket no tiene (por ejemplo una retirada): quítala en el SAADS. |
| **Realizada sin registro en SAADS** | El ticket está realizado y el estudiante no aparece en el reporte. |
| **Sin letra configurada** | Falta la letra de alguna materia, o una materia del semestre no tiene materia asignada: no se puede verificar. |
| **Recursado sin grupo asignado** | Asigna el grupo en el ticket y se verifica. |

Si la solicitud tiene un **cambio pendiente**, la fila lo dice y el detalle muestra qué pide junto a la diferencia: el cambio se aplica recién al completarlo. Filtra por **Resultado**, **Semestre**, **Grupo** o **Responsable**; **Exportar Excel** descarga lo filtrado. **Sin ticket** lista, con buscador, a quienes están registrados en el SAADS sin una solicitud enviada (incluye las anuladas y las que esperan pago).

**6. Completa en lote.** Marca los tickets que **coinciden** y están *Pendientes* u *Observados* (hasta una página por vez) y toca **Marcar como realizadas**. Cada uno pasa por los mismos controles que uno por uno: pago al día, cédula o documento migratorio aprobado, ningún cambio ni ticket abierto, grupos asignados y correlativas. Al terminar ves cuáles se marcaron y, de los demás, el motivo.

Para dejar de usar la auditoría basta con no importar reportes: sin reporte no hay resultados ni se completa nada en lote.

## Cursos intensivos, de la apertura al cierre

### 15. Abrir, seguir y cerrar un curso

1. En **Cursos intensivos** tocá **Configurar montos**: tarifas por hora de teoría y práctica, **precio por materia** (1650 Bs), fechas de inscripción de la temporada y **días de pago** (3). Las fechas y los días solo completan los cursos nuevos.
2. **Abrir curso**: **Período** (`VER/2027` o `INV/2027`), materia, docente, fechas, **plazo de pago** (editable), horas (vacías = las de la malla) y **plantilla**. El precio se copia al curso y solo cambia mientras nadie haya pagado.
3. Cada curso necesita **su propia plantilla** (ni la de otro curso ni la de un concepto). Sin plantilla nadie puede pagarlo.
4. **Inscritos necesarios** = pago docente (horas × tarifa) ÷ precio, hacia arriba. Ejemplo: 51 h de teoría a 80 Bs y 34 h de práctica a 60 Bs = 6.120 Bs → 4. Solo cuentan los pagados. En la lista y la ficha, **Esperando pago** cuenta solo a quien no pagó; quien pagó y está frenado por su documento se cuenta aparte y en su fila se lee **En espera** junto a **Pagado** (el filtro **Esperando pago** igual lo muestra). El estudiante ve «Faltan N inscritos para abrir el curso» y, al cubrirse, «Mínimo alcanzado» (se mantiene aunque después baje). «Curso confirmado» recién cuando Registro confirma el curso. No hay cupo máximo; la ficha avisa si superan el aula más chica.
5. El estudiante con documento *En revisión* o *Aprobado* solicita el curso (una troncal o dos complementarias, contando las sin pagar) y queda **Por pagar**; se le pide pagar cuando el documento está aprobado. Con la **Cuota 1** pagada en plazo queda **inscrito** solo y aparece en **Solicitudes** para Registro. Una Cuota 1 cargada en **0 Bs** está saldada: queda inscrito (con el documento aprobado), lee **Sin costo** y **no cuenta para cubrir el pago docente**; la ficha del curso y el diálogo de cierre lo dicen aparte, y no se abre ningún ticket de dinero por ella.
6. **Cerrar** (después del plazo de pago; antes solo para confirmar un curso que ya cubre su costo). Antes de decidir, la pantalla muestra los números que calcula el sistema: inscritos que pagaron, pagaron frenados por su documento, pagaron fuera de plazo, sin pagar y cuántos tickets se abren. **Confirmar curso** (se dicta aunque falten; los pagos a tiempo aún no reportados siguen en camino) o **No abrir** (se anulan las solicitudes, cada pago abre **Curso no abierto** y todos reciben el aviso; si ya cubría su costo dice que Registro decidió no abrirlo). Una solicitud pagada que su documento no deja inscribir abre **Pago sin inscripción** al cerrar el curso o con un corte posterior al plazo (mientras el curso está abierto, si lo que pasó es que venció la aprobación, abre **Documento vencido con pago**); al aprobar el documento queda inscrita y el ticket se cierra.
7. Las solicitudes sin pago a tiempo las anula un corte que traiga la plantilla del curso y exportado después del último día de pago.

**La pestaña Solicitudes** abre en **Tablero**, con **Esperando pago**, **Pendiente**, **Observada**, **Realizada** y, con **Anuladas → Mostrar**, **Anulada**; con **Tabla** ves la lista. Valen los filtros **Período**, **Curso**, **Pago**, **Responsable** y **Estudiante** (**Estado**, solo en la tabla). Arrastrar una tarjeta solo hace lo que la solicitud ya permite: de **Pendiente** a **Realizada** la marca como realizada; a **Observada** abre la solicitud para que elijas el **Motivo** y escribas el **Mensaje para el estudiante**; de **Observada**, **Realizada** o **Anulada** (con su pago) a **Pendiente** la reabre. **Esperando pago** no recibe ni suelta tarjetas: las mueve el pago. Para anular, abre la solicitud. Una solicitud pagada que espera su documento dice **Detenida por su documento**.

La **plantilla** de un curso no se puede cambiar ni quitar cuando ya tiene pagos. Al asignarla, sus pagos dejan de contar para la rematrícula y las solicitudes que esperaban se vuelven a evaluar; si alguno de esos estudiantes ya había pagado en ella, la pantalla dice cuántos y pide confirmar, y su lugar ya no se libera solo.

**Reabrir** vale, aunque las fechas de inscripción hayan pasado, para una inscripción pagada que anuló Registro o el plazo de pago, y para una que canceló el estudiante y cuyo pago cerraste como *usable*. No vale si el pago quedó como no utilizable ni si el curso **no se abrió** (ahí se resuelve con Finanzas: devolución o traslado).

**Anular** (con motivo) una solicitud sin pagar avisa al estudiante; una inscripción pagada abre **Pago sin inscripción**. Las cuotas de un curso nunca cuentan para la rematrícula, y ningún pago de un estudiante queda sin revisar: sin inscripción activa abre un ticket, que se cierra solo si vuelve a solicitar el curso.

## Cerrar la planificación

### 16. Calcular la apertura de grupos

1. En **Apertura de grupos** elegí la **Ventana de rematrícula** y, si querés, **Estudiantes por grupo** (1 a 200; 40) y **Guardar**.
2. Por semestre y turno ves **Solicitudes** (pendientes y realizadas), **Recursantes** (informativo), **Grupos sugeridos**, **creados**, **Capacidad** y **Diferencia**. Los grupos que falten se crean en **Gestión académica**.

## Soporte: las consultas de los estudiantes

Registro responde en **Estudiantes → Soporte** las consultas de los estudiantes, con sesión o sin ella. Todo el personal administrador ve el mismo tablero. El chat de docentes es otra cosa y no cambia. No se avisa por WhatsApp ni por correo.

### 17. Atender el tablero

1. Abre **Estudiantes → Soporte**. El número del menú es la cantidad de consultas **nuevas**.
2. Elige **Tablero** (columnas **Nuevo**, **En atención**, **Esperando al estudiante** y **Resuelto**) o **Tabla**. Puedes filtrar por categoría, responsable, origen (**Portal del estudiante** o **Pantalla de ingreso**) y buscar por asunto, nombre o documento.
3. Toca **Tomar** para hacerte cargo. Quien responde, mueve o resuelve una consulta se la queda. Si otra persona la tomó antes, la pantalla lo dice y no se la quita sin que lo veas.
4. En el tablero puedes arrastrar a **En atención** (la tomas) o a **Nuevo** (queda sin responsable). Arrastrar a **Esperando al estudiante** o **Resuelto** solo abre la consulta, porque el estudiante tiene que leer algo.
5. **Notas internas** no las ve el estudiante. El **Historial** dice quién hizo cada cosa.

### 18. Responder y resolver

1. Abre la consulta y escribe en **Respuesta para el estudiante**. En las del portal puedes adjuntar hasta 3 archivos PDF o imagen de 10 MB; en las de la pantalla de ingreso solo texto, porque quien escribió no puede abrir archivos.
2. **Responder** la deja **Esperando al estudiante**. **Responder y resolver** la cierra.
3. Si el estudiante escribió mientras redactabas, no se cierra: «El estudiante acaba de responder: léelo antes de cerrar». Tu texto queda en el cuadro y el mensaje nuevo aparece arriba; léelo y vuelve a tocar el botón.

**Cerrar varias de la pantalla de ingreso a la vez** (por ejemplo, muchas repetidas):

1. En **Tabla**, marca las filas (o la casilla del encabezado para toda la página). Solo se pueden marcar las de la pantalla de ingreso que siguen sin resolver. La selección se conserva al cambiar de página, hasta 100; al cambiar un filtro se vacía.
2. Toca **Resolver elegidas**, escribe el **Texto de cierre** (cada persona lo lee con su código) y confirma.
3. La pantalla dice cuántas se resolvieron y cuáles no, con el motivo. Las que recibieron un mensaje después de marcarlas quedan abiertas: léelas.

### 19. «No puedo entrar»: verificar y restablecer

Estas consultas llegan sin sesión: nada prueba quién escribió. **Lo que escribió la persona** está marcado **Sin verificar**; **Identidad y acceso** dice si el documento pertenece a un estudiante, con el documento y el teléfono registrados.

1. **Llama al teléfono registrado**, nunca al contacto que dejó la persona.
2. Solo si confirmas que es el estudiante, marca **Confirmé su identidad llamando al teléfono registrado**. Queda anotado quién y cuándo.
3. Toca **Restablecer acceso** y confirma: vuelve a entrar con su fecha de nacimiento y se cierran sus sesiones.
4. Respóndele por la consulta y resuélvela.

La confirmación sirve para **un solo restablecimiento**, vence a las **24 horas** y no sirve en una consulta resuelta: para hacerlo otra vez hay que volver a llamar.

| Lo que dice la ficha | Qué hacer |
|----------------------|-----------|
| «Nunca ingresó al portal» | No hay nada que restablecer: entra con su fecha de nacimiento. Si la fecha está mal, corrígela en **Ver su ficha** |
| «La cuenta está deshabilitada» | Revísala en su ficha; desde Soporte no se restablece |
| «Sin teléfono registrado…» | No se puede confirmar desde aquí: que se presente en Registro con su documento, y atiéndelo desde su ficha |
| «Ese documento no pertenece a ningún estudiante» | Respóndele pidiendo que revise su documento o se presente en Registro |
| «El acceso con la fecha de nacimiento está desactivado…» o «…no tiene fecha de nacimiento registrada…» | Desde su ficha, genera una clave temporal (paso 4) |

Si la persona perdió su código, no se puede recuperar: que escriba de nuevo o se presente en Registro.

### 20. Categorías y respuestas comunes

En **Soporte → Categorías y respuestas** creas y editas categorías (nombre en español y portugués, orden, activa) y respuestas comunes (pregunta y respuesta, orden, activa). Las cuatro primeras categorías son **Acceso y contraseña**, **Documentos y migración**, **Consultas académicas** y **Pagos y becas**. Sin texto en portugués se muestra el español. Las respuestas activas de **Acceso y contraseña** se ven también **sin sesión**, en «No puedo entrar»: no pongas datos internos ni de personas. Una categoría en uso se desactiva, no se borra.

### Qué se cierra solo y qué límites hay

- Una consulta **Esperando al estudiante** durante 7 días se cierra sola, con un mensaje que lo dice.
- El estudiante puede reabrir una consulta resuelta respondiendo durante 30 días; después abre una nueva.
- Un estudiante puede tener 5 consultas sin resolver.
- Sin sesión: 3 consultas sin resolver por documento creadas en las últimas 24 horas, 10 mensajes seguidos sin respuesta, 500 consultas nuevas sin atender en total, y un límite de envíos por conexión (todo el campus puede compartir una). Cada rechazo indica acercarse a Registro.

### Qué ve el estudiante

- **Con sesión:** **Ayuda**, en el menú de su cuenta (y enlaces desde rematrícula y documentos). Elige el tema, lee las respuestas comunes y, si no alcanzan, escribe. Ve sus consultas como **Enviada**, **En atención**, **Te respondieron** o **Resuelta**, y un punto rojo cuando hay respuesta sin leer. No ve notas internas ni nombres del personal: firma **Registro**.
- **Sin sesión:** en el ingreso, **No puedo entrar**. Lee las respuestas de acceso, escribe su documento, nombre y lo que pasa, y recibe un **código** que se muestra una sola vez. Con **Ya tengo un código** lee las respuestas y contesta. Esas consultas nunca aparecen en su portal.
- **Avisos:** con sesión, recibe un aviso (campana y push) por cada respuesta y al cerrarse, con el asunto de la consulta ([Notificaciones](notificaciones.md)). Sin sesión no hay avisos: tiene que volver con su código, así que si es urgente llámalo.

## Reglas y bloqueos

Qué significa cada mensaje y qué hacer.

| Situación | Qué pasa | Qué hacer |
|-----------|----------|-----------|
| Soporte: «El estudiante acaba de responder: léelo antes de cerrar» | Llegó un mensaje después de lo que veías | Léelo y vuelve a resolver |
| Soporte: «Primero confirma la identidad llamando al teléfono registrado» | No hay confirmación, venció (24 horas) o ya se usó | Llama de nuevo y marca la casilla |
| Soporte: «Esta consulta está resuelta y la confirmación ya no sirve…» | No se confirma ni se restablece en una consulta resuelta | Si la persona vuelve a escribir, llámala; o restablece desde su ficha tras verificarla |
| Soporte: «El documento de esta consulta no corresponde a un estudiante con teléfono registrado» | No hay a quién llamar | Que se presente en Registro |
| Soporte: «Solo se resuelven en grupo las consultas sin sesión que siguen sin resolver» | Ya la resolvieron o es del portal | Ábrela si hace falta responder |
| El estudiante elige sin haber subido su documento (o lo tiene rechazado) | «Para elegir tu grupo primero tienes que subir tu documento de identidad» | Que suba el documento migratorio o la cédula |
| El estudiante cambia una elección congelada, o la anula | «Ya registramos tu pago: no puedes cambiar ni anular tu elección» | Observación **Cambio de materias**, o anulala vos |
| El estudiante anula con solo el carnet o la rotación pagados | «Ya registramos un pago tuyo: solo Registro puede anular tu elección» | Anulala vos si corresponde |
| **Observar** con **Cambio de materias** con la ventana cerrada | «La rematrícula está cerrada: el estudiante ya no podría cambiar sus materias. Extiende la ventana antes de pedir el cambio» | **Cambiar fechas** y observá de nuevo |
| **Reabrir** una que perdió el lugar sin pago | «No hay un pago registrado: el estudiante puede volver a elegir mientras la rematrícula esté abierta» | Importá el reporte si pagó |
| **Reabrir** con el pago cerrado como no utilizable | «Registro cerró ese pago como no utilizable: el estudiante no puede inscribirse con él. Si fue un error, corrige el resultado en el ticket; si el estudiante paga de nuevo, cierra el ticket del nuevo pago como utilizable» | **Corregir resultado** o cerrar el ticket del pago nuevo |
| **Reabrir** una que anuló el estudiante, sin pago usable | «La solicitud fue anulada por el estudiante. Se reabre solo con un pago que Registro haya cerrado como utilizable en su ticket; …» | Cerrá su ticket como *usable*, o que vuelva a elegir |
| **Reabrir** un curso que no se abrió | «El curso no se abrió: no se puede reabrir la inscripción. Resuelve el pago con Finanzas (devolución o traslado) y ciérralo en su ticket» | Resolvé el pago |
| **Reabrir** un curso sin un pago que se pueda usar | «Se reabre solo con un pago que Registro pueda usar: …» | Cerrá el ticket como *usable*; sin pago, que lo solicite de nuevo |
| **Corregir resultado** de un pago que una inscripción ya usó | «Una inscripción ya usó ese pago: no se puede marcar como no utilizable» | No corresponde |
| Cerrás un ticket de dinero sin decidir sobre el pago | «Indica qué pasa con el pago: el estudiante puede usarlo o no» | Elegí una opción |
| Cambiás la plantilla de un curso con pagos | «No se puede cambiar ni quitar la plantilla «…»: ya hay pagos registrados en ella y dejarían de contar para este curso» | Dejá la plantilla |
| Los reportes suman más de 20 MB | «Los archivos suman más de 20 MB: exporta reportes más acotados y vuelve a subirlos juntos» | Exportá menos datos por plantilla |
| Cambia grupo o materias de una solicitud ya enviada | «Tu solicitud está en revisión por Registro: no puedes cambiar el grupo ni las materias. Si necesitas cambiarla, acércate a Registro.» | Observá con **Cambio de materias** |
| Reenvía una solicitud observada sin estar al día | «Para reenviar tu solicitud tienes que estar al día en el portal de pagos: …» | Que regularice el pago e importá el reporte |
| Un extranjero la reenvía sin documento aprobado | «Para reenviar tu solicitud tienes que tener aprobado un documento migratorio.» | Revisá su documento |
| En el portal: «Registro está revisando tu situación de pagos con Finanzas. No pagues todavía; te avisaremos.» | Tiene un ticket financiero abierto | Resolvé el ticket |
| En el portal: «Recibimos tu pago y Registro lo está revisando. No pagues todavía; te avisaremos.» | Pagó en una plantilla sin concepto | Asigná el concepto en **Pagos → Plantillas** (si no es parte de la rematrícula, **Otro cobro**) |
| En el portal: «No pagues todavía: Registro está revisando tu documento. Te avisaremos.» | Es extranjero, su documento está *En revisión* y le falta pagar algo | Aprobá o rechazá el documento |
| Registro intenta mover una solicitud que espera pago | «La solicitud todavía espera el pago del estudiante» | Está en **Esperando pago** |
| La solicitud perdió su lugar | «La solicitud perdió su cupo por falta de pago», o «Registro liberó el cupo de la solicitud» | El estudiante vuelve a elegir si la ventana está abierta; si lo liberaste tú, podés **Reabrir** |
| Cierras un **Plazo vencido** sin elegir | «Indica si se libera el lugar o se le da más plazo» | Elegí una de las dos opciones |
| **Dar más plazo** sin día o con uno pasado | «Indica hasta qué día puede pagar: desde hoy en adelante» | Elegí hoy o una fecha posterior |
| **Dar más plazo** con un día a más de 60 | «Puedes dar plazo hasta 60 días desde hoy» | Elegí una fecha más cercana; si vuelve a vencer, se abre otro ticket |
| Cerrás un ticket de dinero y los pagos cambiaron mientras lo tenías abierto | «Los pagos de este ticket cambiaron desde que lo abriste: están listados arriba, revísalos y decide de nuevo» | Revisá la lista actualizada y volvé a elegir |
| Cerrás un **Plan distinto** o un **Cobro faltante** y la diferencia cambió mientras lo tenías abierto | «La diferencia de este ticket cambió desde que lo abriste: se describe arriba, revísala y decide de nuevo» | Leé la diferencia actualizada y volvé a cerrar |
| En el portal: «Tu plazo para pagar terminó. Registro está revisando tu caso y tu lugar sigue reservado. No pagues todavía; te avisaremos.» | Tiene un **Plazo vencido con pago o ticket** abierto | Decidí el ticket |
| El portal responde «El servicio está ocupado; intenta de nuevo en unos segundos.» al guardar | Un corte o un cambio de mapeo tardó demasiado; no se guardó nada | Que vuelva a intentarlo |
| **Marcar como realizada** a un nacional sin cédula aprobada | «No se puede completar: falta aprobar la cédula de identidad del estudiante» | **Ir a revisar la cédula** |
| **Marcar como realizada** con un ticket financiero abierto | «No se puede completar: hay un ticket financiero abierto» | **Ver ticket** y cerralo |
| El estudiante sube otro documento mientras uno está en revisión | «Ya tienes un documento en revisión» | Aprobá o rechazá el que está en revisión |
| **Marcar como realizada** con materias sin grupo | «Asigna grupo a: CBC 0200 Caso Básico Clínico II» | **Materias de recursado y pendientes** |
| **Marcar como realizada** a un extranjero no regularizado | «Documentos migratorios pendientes: Visa de estudiante, Carnet de extranjero (vencido el 15/10/2026)» | Aprobá su documento subido, o registrá los requeridos en su ficha |
| Confirmás un corte que cambió desde la vista previa | «Los datos cambiaron desde la vista previa: revísala de nuevo antes de confirmar» | Revisá la nueva vista y confirmá |
| Asignás un concepto a una plantilla de un curso | «La plantilla es de un curso intensivo: no necesita concepto» | No hace falta |
| Creás una ventana para un período sin grupos listos | «No hay grupos listos para I/2027: cada grupo necesita cupo y horario publicado» | Cargá la capacidad de los grupos y publicá el horario del período |
| **Marcar como realizada** sin período de pago en la ventana | «Configura el período de pago de la ventana antes de completar rematrículas» | Completá el **Año** y el **Período** y guardá |
| **Marcar como realizada** antes de importar ningún reporte | «Importa el reporte del portal de pagos antes de completar rematrículas» | Importá el reporte de pagos |
| **Marcar como realizada** a un estudiante que no está al día | «No se puede completar: Cuota 1 de MEDICINAROT sin pagar; 2 cuota(s) vencida(s) en MED SIN BECA (2026/1)» o «Sin cuotas del período 2027/1 en el reporte de pagos» | Importá reportes más recientes o pedile que regularice el pago |
| El estudiante elige un grupo que no está listo | «El grupo X todavía no está habilitado para la rematrícula» | Cargá el cupo o publicá el horario del grupo |
| El estudiante elige grupos que se superponen | «Choque de horario: A (grupo) y B (grupo) el lunes de 08:00 a 10:00» | Que elija otro grupo para una de las materias |
| El estudiante elige una materia sin las correlativas aprobadas | «X requiere aprobar Y, Z» | No puede cursarla esta gestión |
| El estudiante anula fuera de la ventana o una solicitud realizada | «Solo puedes anular tu elección antes de pagarla y mientras la rematrícula está abierta» | Si hace falta, observala o anulala vos |
| El estudiante quiere elegir de nuevo y su pago quedó a cargo de Registro | «Registro tiene a cargo el pago de tu solicitud anulada: no puedes volver a elegir. Acércate a Registro.» | Resolvé el ticket; si la anuló Registro, podés **Reabrir** |
| **Anular** una realizada | «La rematrícula ya fue realizada: primero reábrela como pendiente» | **Reabrir como pendiente** y anulá |
| Procesás una solicitud que Registro anuló | «La solicitud fue anulada por Registro» | **Reabrir** si corresponde |
| **Reabrir** y el grupo principal ya no tiene lugar | «El grupo X ya no tiene cupos. Amplía el cupo del grupo y vuelve a reabrir la solicitud» | Aumentá el cupo del grupo |
| **Reabrir** una sin pago después de la fecha límite | «El plazo de pago de la ventana ya venció y esta solicitud no tiene un pago registrado: extiende la ventana para reabrirla» | Importá el reporte si pagó, o extendé la ventana |
| Procesás una solicitud que el estudiante anuló | «La solicitud fue anulada por el estudiante» | Esperá a que vuelva a elegir |
| Asignás una materia a una electiva y ya está en otra electiva de la misma ventana | «La materia X ya está asignada a Electiva Y en esta ventana» | Quitala de la otra electiva o elegí otra materia |
| El archivo de correlatividades tiene un ciclo | «Fila N: crea un ciclo de requisitos: A → B → A»; no se carga nada | Quitá la fila que cierra el ciclo |
| El archivo de correlatividades solo tiene el encabezado | «El archivo no tiene filas de prerrequisitos» | Agregá las filas; las correlatividades cargadas no se tocan |
| El reporte de pagos no tiene una columna obligatoria | «Al reporte le falta la columna «X»»; no se importa nada | Descargá el reporte completo del portal |
| Creás una ventana para un período que ya tiene una | «Ya existe una ventana de rematrícula para I/2027» | Usá **Cambiar fechas** sobre la ventana existente |
| La fecha **Hasta** es anterior a **Desde** | «La fecha de fin debe ser igual o posterior a la de inicio» | Corregí las fechas |
| **Observar** con un mensaje corto | El botón **Enviar observación** queda deshabilitado | Escribí al menos 5 caracteres |
| Marcar una solicitud con el estado en el que ya está | «La solicitud ya está en ese estado» | Recargá la bandeja; la solicitud ya fue procesada |
| **Reabrir** una solicitud que ya está pendiente | «La solicitud ya está pendiente» | No hace falta; recargá la bandeja |
| El estudiante elige y el grupo se llenó | «El grupo X ya no tiene cupos» | Pedile que elija otro grupo, o ampliá la capacidad en **Gestión académica** |
| El estudiante intenta elegir con la ventana cerrada | «La rematrícula no está abierta» | Revisá las fechas de la ventana |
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
| Registrás documentos requeridos de un estudiante que no es extranjero | «El estudiante no es extranjero» | No corresponde: un nacional sube su cédula |
| Reimportás un CSV que cambió entre la vista previa y la confirmación | La importación se rechaza (409) | Volvé a elegir el archivo y generá otra vista previa |
| El estudiante no puede pedir un cambio de grupo (o un retiro) | «Registro todavía no puso fecha para pedirlo. Consulta en Registro.» o «El plazo terminó el …» | Cargá o extendé la fecha en la ventana, o creá el cambio con **Crear cambio** |
| Creás un cambio y ya hay uno sin resolver | «Hay un cambio pendiente: resuélvelo antes de crear otro.» | Completalo o rechazalo en **Cambios** |
| **Reabrir** una realizada con un cambio pendiente | «Primero resuelve el cambio pendiente de esta rematrícula» | Completá o rechazá el cambio |
| **Reabrir**, **Observar** o **Anular** con el ticket del retiro abierto | «Primero cierra el ticket financiero del cambio de esta rematrícula» | Cerrá el ticket **Ajuste por cambio** |
| Completás un retiro con el ticket del retiro anterior abierto | «Primero cierra el ticket financiero del cambio anterior» | Cerrá ese ticket y completá el cambio |
| Se retiran todas las materias, o quedarían solo pendientes | «No se pueden retirar todas las materias: para eso se anula la rematrícula.»; el estudiante lee que se acerque a Registro | Reabrí la solicitud como pendiente y anulala |
| Creás o completás un cambio de grupo y el grupo se llenó | «El grupo X ya no tiene cupos» | Pedile que elija otro, o ampliá el cupo |
| **Marcar como realizado** un cambio cuyo grupo de partida ya no es el mismo | «El grupo de la solicitud cambió desde que se pidió el cambio» | Rechazalo y creá uno nuevo |
| **Marcar como realizado** sin marcar la casilla | El botón queda deshabilitado | Hacé el cambio en el SAADS antiguo y marcá **Ya hice este cambio en el SAADS antiguo** |
| Importas un reporte del SAADS de otro período | «El reporte es de II/2026 y la ventana es I/2027» | Genera el reporte del período de la ventana o cambia de ventana |
| Completas en lote sin reporte importado | «Importa el reporte de SAADS antes de completar en lote» | Impórtalo en **Auditoría SAADS** |
| El ticket dejó de coincidir antes de completarlo en lote | «La auditoría de SAADS no coincide con el ticket: no se completó» | Actualiza la auditoría y revisa la diferencia |

## Preguntas frecuentes

**¿Un estudiante olvidó su contraseña?** Verificá quién es y usá **Restablecer acceso** (paso 4).

**¿Perdí la clave temporal de un estudiante?** No se puede volver a ver. Tocá **Generar nueva clave temporal**: la anterior deja de funcionar y se cierran sus sesiones.

**¿Puedo importar el historial varias veces?** Sí. Reimportar actualiza lo que cambió y nunca duplica estudiantes ni materias. Las filas con error se omiten y se listan con su número de fila.

**¿Quitar una materia de la malla borra el historial?** No. Solo deja de ofrecerse y de contarse para la rematrícula; el historial de cada estudiante queda intacto.

**¿UPDS Cobija cobra la rematrícula o los cursos intensivos?** No, el pago se hace en el portal de pagos. UPDS Cobija lee las cuotas desde su reporte: en los cursos intensivos el pago a tiempo es lo que inscribe, y en la rematrícula solo llegan a Registro las solicitudes con el pago validado.

**¿Un estudiante con su rematrícula realizada quiere cambiar de grupo? ¿Hay que reabrirla?** No. Creá un cambio (paso 14): la solicitud sigue *Realizada* mientras tanto.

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
