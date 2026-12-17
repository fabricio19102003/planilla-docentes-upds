import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Outlet } from 'react-router-dom'

import { RouteFallback } from '@/components/layout/RouteFallback'

import {
  HTML_LANG,
  isDictionaryLoaded,
  loadStudentDictionary,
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
  // A stored non-Spanish language waits for its dictionary chunk (Spanish is bundled, so most students never wait).
  const [, setLoadedCount] = useState(0)
  const ready = isDictionaryLoaded(lang)

  useEffect(() => {
    if (ready) return
    let current = true
    void loadStudentDictionary(lang).then(() => {
      if (current) setLoadedCount((count) => count + 1)
    })
    return () => {
      current = false
    }
  }, [lang, ready])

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
    // The screen keeps its current language until the new dictionary is in, so nothing flashes in Spanish.
    void loadStudentDictionary(next).then(() => {
      setLangState(next)
      for (const queryKey of SERVER_TEXT_QUERIES) void queryClient.invalidateQueries({ queryKey })
    })
  }, [lang, queryClient])

  const value = useMemo(() => ({ lang, t: makeTranslator(lang), setLang }), [lang, setLang])
  if (!ready) return <RouteFallback />
  return <StudentLanguageContext.Provider value={value}>{children}</StudentLanguageContext.Provider>
}

/** Layout route that gives every /estudiante page the language context. */
export function StudentLanguageRoot() {
  return <StudentLanguageProvider><Outlet /></StudentLanguageProvider>
}
