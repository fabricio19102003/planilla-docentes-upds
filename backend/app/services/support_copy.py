"""The texts of the support tickets that a student or a visitor reads, in Spanish. ``student_i18n`` translates them;
this module imports nothing, so that both sides can use it."""

NOT_FOUND = "Ticket no encontrado"
CLOSED = "Se cerró hace más de 30 días y ya no se puede reabrir. Abre uno nuevo."
STUDENT_LIMIT = "Ya tienes {limit} tickets sin resolver. Espera a que se resuelva alguno para abrir o reabrir otro."
DOCUMENT_LIMIT = ("Ya hay {limit} consultas recientes con este documento. Usa tu código de seguimiento para continuar "
                  "o acércate a Registro.")
PUBLIC_FULL = "Hay demasiadas consultas en espera. Inténtalo más tarde o acércate a Registro."
WAIT_FOR_ANSWER = "Ya enviaste {limit} mensajes. Espera la respuesta o acércate a Registro."
SUBJECT_REQUIRED = "Escribe un asunto de hasta {limit} caracteres"
UNKNOWN_CATEGORY = "Elige una categoría disponible"
WRONG_CODE = "No encontramos una consulta con ese código."
INVALID_DOCUMENT = "Escribe tu número de documento (hasta {limit} caracteres)"
INVALID_NAME = "Escribe tu nombre (hasta {limit} caracteres)"
INVALID_CONTACT = "El dato de contacto no puede superar los {limit} caracteres"
INVALID_BODY = "Escribe lo que te pasa (hasta {limit} caracteres)"
INVALID_FORM = "Revisa los datos que escribiste"
TOO_LARGE = "El envío es demasiado grande"
AUTO_CLOSED = ("Cerramos este ticket porque pasaron 7 días sin tu respuesta. Si todavía necesitas ayuda, escribe "
               "dentro de 30 días para reabrirlo.")
