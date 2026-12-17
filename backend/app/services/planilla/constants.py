"""Layout, color and label constants shared by the planilla workbooks."""
from __future__ import annotations

from openpyxl.styles import Border, Side

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

# Fallback rate when a row is constructed outside a DB context (tests, legacy
# callers).  The live value comes from ``app_settings_service.get_hourly_rate``
# and is injected through ``_build_planilla_data``/``_build_row``.
RATE_PER_HOUR: float = 70.0  # Bs per academic hour

# Spanish month names
MONTH_NAMES: dict[int, str] = {
    1: "Enero", 2: "Febrero", 3: "Marzo", 4: "Abril",
    5: "Mayo", 6: "Junio", 7: "Julio", 8: "Agosto",
    9: "Septiembre", 10: "Octubre", 11: "Noviembre", 12: "Diciembre",
}

# Day-of-week letter codes (Spanish abbreviations)
# Python weekday(): 0=Mon, 1=Tue, 2=Wed, 3=Thu, 4=Fri, 5=Sat, 6=Sun
WEEKDAY_LETTERS: dict[int, str] = {
    0: "L",   # Lunes
    1: "M",   # Martes
    2: "M",   # Miércoles
    3: "J",   # Jueves
    4: "V",   # Viernes
    5: "S",   # Sábado
    6: "D",   # Domingo
}

# Column indices (1-based) for identity fields
COL_SEMESTRE = 1         # A
COL_NOMBRE = 2           # B
COL_CI = 3               # C
COL_EMAIL = 4            # D
COL_PHONE = 5            # E
COL_MATERIA = 6          # F
COL_GRUPO = 7            # G
COL_TIPO_DOCENTE = 8     # H  Externo/Permanente/Titular
COL_GENERO = 9           # I
COL_SAP = 10             # J
COL_FACTURA = 11         # K
COL_CUENTA = 12          # L
COL_NIVEL_ACAD = 13      # M
COL_PROFESION = 14       # N
COL_ESPECIALIDAD = 15    # O
COL_BANCO = 16           # P

# Day columns: Q(17) = day 1 ... AU(47) = day 31
DAY_COL_START = 17       # Q
DAY_COL_END = 47         # AU  (DAY_COL_START + 30)

# Summary columns (after days)
COL_TOTAL_HORAS = 48     # AV
COL_GRUPO_RESUMEN = 49   # AW
COL_MATERIA_RESUMEN = 50 # AX
COL_PAGO_HORA = 51       # AY
COL_HRS_TEORIA = 52      # AZ
COL_HRS_PRACT_INT = 53   # BA
COL_HRS_PRACT_EXT = 54   # BB
COL_TOTAL_HRS_CHECK = 55 # BC
COL_PAGO_CALCULADO = 56  # BD  (bruto)
COL_RETENCION_AMT = 57   # BE  (-13% RC-IVA si aplica)
COL_PAGO_NETO = 58       # BF  (final_payment = calculado - retención)
COL_PAGO_AJUSTADO = 59   # BG
COL_OBSERVACIONES = 60   # BH

TOTAL_COLS = 60  # BH

# Row layout in the worksheet
ROW_TITLE = 1
ROW_UNIVERSITY = 2
ROW_EMPTY = 3
ROW_SECTION_HEADERS = 4   # Merged section labels: DATOS DOCENTE | ASISTENCIA ... | RESUMEN
ROW_COL_HEADERS = 5       # Actual column names + day numbers
ROW_WEEKDAY = 6           # Day-of-week letters (L/M/M/J/V/S/D) under day columns
DATA_ROW_START = 7        # First data row

# ---------------------------------------------------------------------------
# Colors / Styles
# ---------------------------------------------------------------------------

COLOR_HEADER_BG = "1F4E79"          # Dark blue — main header
COLOR_SECTION_BG = "2E75B6"         # Medium blue — section headers
COLOR_COL_HEADER_BG = "BDD7EE"      # Light blue — column name headers
COLOR_WEEKDAY_BG = "DEEAF1"         # Very light blue — day-of-week row
COLOR_DAY_CLASS = "E2EFDA"          # Light green — day with classes
COLOR_DAY_ABSENT = "FCE4D6"         # Light red/orange — absent day
COLOR_DAY_LATE = "FFF2CC"           # Light yellow — late day
COLOR_DAY_WEEKEND = "F2F2F2"        # Light gray — weekend/no schedule
COLOR_DAY_EXCLUDED = "FF6B6B"       # Red — admin-excluded day
COLOR_SUMMARY_BG = "EDEDED"         # Light gray — summary columns header
COLOR_TOTAL_ROW = "FFE699"          # Amber — totals row
COLOR_WHITE = "FFFFFF"
COLOR_OUTSIDE_CUTOFF = "EFEFEF"     # Light gray — day outside cutoff window
COLOR_SPACER = "D9D9D9"             # Slightly darker gray — spacer column between month blocks

THIN_SIDE = Side(border_style="thin", color="B8B8B8")
MEDIUM_SIDE = Side(border_style="medium", color="595959")

THIN_BORDER = Border(
    left=THIN_SIDE, right=THIN_SIDE, top=THIN_SIDE, bottom=THIN_SIDE
)
MEDIUM_BORDER = Border(
    left=MEDIUM_SIDE, right=MEDIUM_SIDE, top=MEDIUM_SIDE, bottom=MEDIUM_SIDE
)
