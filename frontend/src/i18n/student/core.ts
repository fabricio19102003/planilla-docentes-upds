// Pure core of the student portal i18n: lookups, interpolation and the persisted language.
// No React and no alias imports, so node scripts can import it directly.
import { es } from './es.ts'

export type StudentLang = 'es' | 'pt-BR'
export type MessageKey = keyof typeof es
export type MessageParams = Record<string, string | number>
export type Translate = (key: MessageKey, params?: MessageParams) => string

export const STUDENT_LANGS: readonly StudentLang[] = ['es', 'pt-BR']
export const DEFAULT_STUDENT_LANG: StudentLang = 'es'
/** localStorage key of the language the student picked (the student API client reads the same one). */
export const STUDENT_LANG_KEY = 'sipad.student.lang'
/** Value of `document.documentElement.lang` for each language. */
export const HTML_LANG: Record<StudentLang, string> = { es: 'es', 'pt-BR': 'pt-BR' }

type Dictionary = Record<MessageKey, string>

// Spanish is the source and the fallback, so it ships with the entry; the other dictionaries are separate chunks that
// load before their language is shown (see loadStudentDictionary).
const DICTIONARIES: Partial<Record<StudentLang, Dictionary>> = { es }
const LOADERS: Partial<Record<StudentLang, () => Promise<Dictionary>>> = {
  'pt-BR': () => import('./pt-BR.ts').then((module) => module.ptBR),
}

export function isDictionaryLoaded(lang: StudentLang): boolean {
  return lang in DICTIONARIES
}

/** Loads the dictionary of `lang` once. A failed load leaves the language on the Spanish fallback instead of throwing. */
export async function loadStudentDictionary(lang: StudentLang): Promise<void> {
  if (isDictionaryLoaded(lang)) return
  try {
    DICTIONARIES[lang] = await LOADERS[lang]!()
  } catch {
    DICTIONARIES[lang] = {} as Dictionary
  }
}

export function isStudentLang(value: unknown): value is StudentLang {
  return value === 'es' || value === 'pt-BR'
}

/** Replaces every `{name}` of the template with its parameter; an unknown placeholder is kept as written. */
export function interpolate(template: string, params?: MessageParams): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole))
}

export function translate(lang: StudentLang, key: MessageKey, params?: MessageParams): string {
  return interpolate(DICTIONARIES[lang]?.[key] ?? es[key], params)
}

export function makeTranslator(lang: StudentLang): Translate {
  return (key, params) => translate(lang, key, params)
}

/** Spanish translator: the default of the pure helpers and of components rendered without a provider. */
export const tEs: Translate = makeTranslator('es')

/** Simple plural: `one` when the count is 1, `other` otherwise. */
export function plural(t: Translate, count: number, one: MessageKey, other: MessageKey, params?: MessageParams): string {
  return t(count === 1 ? one : other, { count, ...params })
}

interface LangStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function browserStorage(): LangStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

/** The persisted language, or Spanish when nothing valid is stored or the storage is blocked. */
export function readStudentLang(storage: LangStorage | undefined = browserStorage()): StudentLang {
  try {
    const stored = storage?.getItem(STUDENT_LANG_KEY)
    return isStudentLang(stored) ? stored : DEFAULT_STUDENT_LANG
  } catch {
    return DEFAULT_STUDENT_LANG
  }
}

export function writeStudentLang(lang: StudentLang, storage: LangStorage | undefined = browserStorage()): void {
  try {
    storage?.setItem(STUDENT_LANG_KEY, lang)
  } catch {
    // Blocked or full storage: the choice only lasts for this visit.
  }
}
