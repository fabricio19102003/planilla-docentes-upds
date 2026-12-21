// Wording of «Mi horario» in the teacher portal. Pure, so node --test can check it.

const ORDINALS: Record<string, number> = {
  primero: 1, primer: 1, segundo: 2, tercero: 3, tercer: 3, cuarto: 4, quinto: 5, sexto: 6,
  septimo: 7, octavo: 8, noveno: 9, decimo: 10,
}

const fold = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()

/** «Sem. 4»: the server sends a number or an ordinal word («PRIMERO»); anything else is shown as it came. */
export function semesterLabel(semester: string): string {
  const text = semester.trim()
  if (/^\d+$/.test(text)) return `Sem. ${Number(text)}`
  const ordinal = ORDINALS[fold(text).split(/\s+/)[0]]
  return ordinal ? `Sem. ${ordinal}` : text
}

/** «3 h académicas»: academic hours are not clock hours (06:30–08:55 is 3 of them). */
export function academicHoursLabel(hours: number): string {
  return `${hours} h ${hours === 1 ? 'académica' : 'académicas'}`
}

/** The readable name of the room, else its code, else nothing. */
export function roomLabel(code: string | null | undefined, name: string | null | undefined): string | null {
  return name?.trim() || code?.trim() || null
}
