import { createContext, useContext } from 'react'

import { tEs, type StudentLang, type Translate } from './core'

export interface StudentLanguage {
  lang: StudentLang
  t: Translate
  setLang: (lang: StudentLang) => void
}

/** Without a provider (components rendered outside /estudiante) the portal reads as Spanish. */
export const StudentLanguageContext = createContext<StudentLanguage>({ lang: 'es', t: tEs, setLang: () => undefined })

export function useStudentLanguage(): StudentLanguage {
  return useContext(StudentLanguageContext)
}

/** The translate function of the current student language. */
export function useStudentT(): Translate {
  return useContext(StudentLanguageContext).t
}
