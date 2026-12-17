# Monitoreo de UPDS Cobija (SIPAD y exámenes)

Un script de Python 3 (solo biblioteca estándar) que corre **en el VPS**, cada minuto, con el usuario `pedro` (grupo `docker`). No necesita `sudo` para instalarse ni para funcionar, no monta el socket de Docker dentro de ningún contenedor y no envía datos personales: solo textos cortos de alerta a Telegram.

## Qué vigila

| Comprobación | Detalle | Avisa cuando |
| --- | --- | --- |
| HTTPS | `https://sipad.upds-cobija.cloud/health`, `/ready` y `https://examenes.upds-cobija.cloud/api/health`, con latencia | respuesta distinta de 2xx o sin respuesta (crítico); latencia ≥ 2 s (advertencia) o ≥ 8 s (crítico) |
| Contenedores | solo `sipad-*` y `examenes-*` (los demás contenedores del VPS se ignoran) | no existe o está detenido (los esperados), `unhealthy`, reiniciándose; sube el contador de reinicios (advertencia durante 30 min) |
| Disco `/` | `df -P /` | ≥ 90 % advertencia, ≥ 95 % crítico |
| Memoria | `MemAvailable` | < 10 % advertencia, < 5 % crítico |
| Errores 5xx | últimos 5 min de `docker logs` de `sipad-app-1` (formato `main` de `deploy/nginx/app-nginx.conf`) | ≥ 5 errores y ≥ 2 % (advertencia); ≥ 10 errores y ≥ 10 % (crítico) |
| Consultas lentas | `pg_stat_statements` de `sipad-db-1` y `examenes-db-1` | **nunca alerta**: solo el resumen diario |
| Respaldos | antigüedad del archivo más nuevo de los patrones configurados | **desactivado por defecto**; ver más abajo |

Exámenes (Next.js) no escribe líneas de acceso en sus logs, por eso su comprobación de 5xx aparece como **«sin datos»** hasta que se configure la fuente opcional de la sección «5xx de exámenes». «Sin datos» nunca genera alertas.

## Cómo avisa

- Mensajes en español, cortos, por Telegram (`sendMessage`).
- **Cambio de estado**: avisa cuando una comprobación pasa de OK a advertencia/crítico tras **3 pasadas malas seguidas** (≈ 3 min), y cuando se **recupera** tras 2 pasadas buenas seguidas.
- **Recordatorio** cada 6 horas mientras siga fallando.
- **Resumen diario** a las 08:00 hora de Bolivia (UTC−4): estado general, latencias, disco, memoria y las 5 consultas más lentas de cada base (id, llamadas, media en ms y un prefijo normalizado de máximo 60 caracteres, sin valores).
- Si Telegram no responde, la alerta no se pierde: se reintenta en la pasada siguiente.
- Los mensajes llevan solo conteos, nombres de contenedor y métricas. Nunca rutas de peticiones, líneas de log, valores de consultas ni datos personales.

Todos los umbrales se pueden cambiar en `~/.config/upds-monitor/config.env` (ver `config.env.example`).

## 1. Crear el bot de Telegram

1. En Telegram, abra una conversación con **@BotFather** y envíe `/newbot`. Elija un nombre y un usuario que termine en `bot`.
2. BotFather responde con el **token** (algo como `123456:ABC...`). Es una credencial: no la comparta ni la pegue en chats, tickets o commits.
3. Abra una conversación con su bot nuevo (o agréguelo a un grupo de alertas) y envíe cualquier mensaje, por ejemplo `/start`.
4. Obtenga el **chat id**:
   - Con el bot recién creado, abra en su navegador `https://api.telegram.org/bot<SU_TOKEN>/getUpdates` y busque `"chat":{"id":...}`. Para un grupo el id es negativo (por ejemplo `-100…`).
   - Alternativa sin token en la URL: escriba a **@userinfobot** y copie su `Id` (sirve para mensajes privados).

## 2. Instalar en el VPS

Desde una copia del repositorio en el VPS (o copiando la carpeta `deploy/monitoring/`):

```sh
cd deploy/monitoring
sh install.sh --cron        # opción A: crontab del usuario (no requiere sudo)
# o bien
sh install.sh --systemd     # opción B: temporizador de systemd del usuario
```

El instalador copia el programa a `~/upds-monitor`, crea `~/.config/upds-monitor/telegram.env` **vacío y con permisos 600** si no existe (no lo lee ni lo imprime) y programa la ejecución cada minuto. Es idempotente: se puede repetir para actualizar.

- **cron**: agrega una sola línea marcada con `# upds-monitor` y no toca el resto del crontab.
- **systemd**: instala `upds-monitor.service` y `upds-monitor.timer` en `~/.config/systemd/user`. Para que siga corriendo sin una sesión abierta hace falta `loginctl enable-linger pedro` (puede pedir permisos de administrador); si no, use cron.

Elija **una** de las dos opciones, no ambas.

## 3. Cargar las credenciales

Edite el archivo (el instalador ya lo dejó en modo 600):

```sh
nano ~/.config/upds-monitor/telegram.env
```

```
TELEGRAM_BOT_TOKEN=123456:ABC...
TELEGRAM_CHAT_ID=-100...
```

Sin comillas. Si los permisos no son 600 el monitor se niega a leer el archivo y lo indica (`chmod 600 ~/.config/upds-monitor/telegram.env`).

## 4. Probar

```sh
~/upds-monitor/upds_monitor.py --test-alert   # envía un mensaje de prueba a Telegram
~/upds-monitor/upds_monitor.py --dry-run      # corre las comprobaciones y muestra qué enviaría; no envía ni guarda estado
~/upds-monitor/upds_monitor.py status         # qué vio la última pasada
~/upds-monitor/upds_monitor.py --daily        # fuerza el resumen diario ahora
```

Para ver una alerta completa sin esperar 3 minutos: `UPDS_MONITOR_FAIL_AFTER=1 ~/upds-monitor/upds_monitor.py --dry-run`.

El estado y el registro rotativo están en `~/.local/state/upds-monitor/` (`state.json`, `monitor.log`).

## Consultas lentas (`pg_stat_statements`)

El resumen diario necesita la extensión y un rol de solo lectura en cada base. Mientras no existan, el resumen dice «pg_stat_statements no disponible» y sigue funcionando.

1. Precargar la extensión en Postgres (`shared_preload_libraries = 'pg_stat_statements'`, con `compute_query_id = on`); es parte de la configuración de la base de datos de producción y requiere reiniciar el contenedor `db`.
2. Crear la extensión y el rol `upds_monitor` (sin contraseña, sin superusuario, solo lectura, con `pg_read_all_stats`), una vez por base:

```sh
docker exec -i sipad-db-1    sh -c 'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -v dbname="$POSTGRES_DB"' < ~/upds-monitor/sql/monitor-role.sql
docker exec -i examenes-db-1 sh -c 'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -v dbname="$POSTGRES_DB"' < ~/upds-monitor/sql/monitor-role.sql
```

El rol hereda `pg_read_all_stats` (sin eso `pg_stat_statements` muestra `<insufficient privilege>` en lugar del texto de cada consulta). Si ya ejecutó una versión anterior de este archivo, vuelva a ejecutarlo: es idempotente y corrige el rol existente.

El monitor consulta con `docker exec ... psql -U upds_monitor` por el socket local del contenedor, con transacciones de solo lectura y `statement_timeout` de 5 s. El texto de cada consulta se normaliza (se enmascaran literales, números y correos) y se recorta a 60 caracteres antes de salir hacia Telegram.

## 5xx de exámenes (opcional)

Los contenedores de exámenes no registran peticiones, pero el nginx del servidor sí. El vhost de ejemplo (`examenes.upds-cobija.cloud.conf.example` del repositorio de exámenes) no define `access_log`, así que sus peticiones caen en `/var/log/nginx/access.log`, compartido con las demás aplicaciones. Para aislar las de exámenes (una sola vez, por el administrador):

1. Agregar dentro de los dos bloques `server` del vhost de exámenes: `access_log /var/log/nginx/examenes.access.log combined;` y recargar nginx (`sudo nginx -t && sudo systemctl reload nginx`). El `logrotate` estándar de nginx ya rota `/var/log/nginx/*.log`.
2. Permitir la lectura al usuario del monitor. En Ubuntu esos archivos son `root:adm` con modo 640, así que basta `sudo usermod -aG adm pedro` (cron lo toma en el siguiente inicio de sesión; el temporizador de systemd del usuario requiere reiniciar la sesión).
3. Activar la fuente en `~/.config/upds-monitor/config.env`:

```
UPDS_MONITOR_ACCESS_LOGS=examenes-host=/var/log/nginx/examenes.access.log:combined
```

El formato puede ser `combined` (por defecto en nginx) o `main` (el de `deploy/nginx/app-nginx.conf`). Solo se cuentan las líneas de los últimos 5 minutos. Si el archivo no existe o no se puede leer, la comprobación queda en «sin datos» (sin alertas) y `status` muestra el motivo. Es opcional: nada del monitor depende de este paso.

## Respaldos (opcional)

Con los respaldos de `deploy/scripts/backup-cron.sh` instalados, active la comprobación con uno o más patrones:

```
UPDS_MONITOR_BACKUP_GLOBS=/var/backups/sipad/sipad-*.dump.*
UPDS_MONITOR_BACKUP_MAX_AGE_HOURS=36
```

Avisa (advertencia) si el archivo más nuevo supera 36 h y (crítico) si supera el doble, o si no hay archivos que coincidan. Si el directorio solo lo lee `root`, el monitor lo verá como «sin archivos»; en ese caso conviene dejar el directorio legible para el grupo del usuario o vigilar solo `last_backup.status`.

## Desinstalar

```sh
cd deploy/monitoring && sh install.sh --uninstall
```

Quita la línea de cron o el temporizador y borra `~/upds-monitor`. **Conserva** `~/.config/upds-monitor/` (credenciales) y `~/.local/state/upds-monitor/`; bórrelos a mano si ya no los necesita.

## Problemas frecuentes

| Síntoma | Causa probable |
| --- | --- |
| `Telegram sin configurar` | `telegram.env` vacío o sin las dos claves. |
| `tiene permisos inseguros ... chmod 600` | El archivo es legible por otros usuarios. |
| `docker` crítico «no responde» | El usuario no está en el grupo `docker` o el demonio está caído. |
| `pg_stat_statements no disponible` | Falta precargar la extensión o crear el rol `upds_monitor` (sección de consultas lentas). |
| No llegan mensajes pero `--test-alert` funciona | Aún no hay 3 pasadas malas seguidas; pruebe con `UPDS_MONITOR_FAIL_AFTER=1 ... --dry-run`. |

## Pruebas

```sh
python3 -m unittest discover deploy/monitoring/tests
```

Usan solo la biblioteca estándar: un servidor HTTP falso de Telegram en `localhost` y `docker`, `curl` y `df` falsos en el `PATH`. No tocan el VPS ni Telegram.
