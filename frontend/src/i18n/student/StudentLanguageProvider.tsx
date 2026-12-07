import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Outlet } from 'react-router-dom'

import {
  HTML_LANG,
  makeTranslator,
  readStudentLang,
  writeStudentLang,
  type StudentLang,
} from './core'
import { StudentLanguageContext } from './useStudentLanguage'

/** Student query keys whose payload carries server text: they come back in the new language after a switch. */
const SERVER_TEXT_QUERIES = [['student-portal'], ['student-migration-submissions']] as const

export function StudentLanguageProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [lang, setLangState] = useState<StudentLang>(() => readStudentLang())

  useEffect(() => {
    const previous = document.documentElement.lang
    document.documentElement.lang = HTML_LANG[lang]
    return () => {
      document.documentElement.lang = previous || 'es'
    }
  }, [lang])

  const setLang = useCallback((next: StudentLang) => {
    if (next === lang) return
    // Storage first: the refetches below read the new language for their Accept-Language header.
    writeStudentLang(next)
    setLangState(next)
    for (const queryKey of SERVER_TEXT_QUERIES) void queryClient.invalidateQueries({ queryKey })
  }, [lang, queryClient])

  const value = useMemo(() => ({ lang, t: makeTranslator(lang), setLang }), [lang, setLang])
  return <StudentLanguageContext.Provider value={value}>{children}</StudentLanguageContext.Provider>
}

/** Layout route that gives every /estudiante page the language context. */
export function StudentLanguageRoot() {
  return <StudentLanguageProvider><Outlet /></StudentLanguageProvider>
}
