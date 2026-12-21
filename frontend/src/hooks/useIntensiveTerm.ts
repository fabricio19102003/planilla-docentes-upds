import { useSearchParams } from 'react-router-dom'

import { readStored, writeStored } from '@/lib/periodContext'

const PARAM = 'term'
const STORAGE_KEY = 'upds:period:intensive-term'

/**
 * Period filter of the intensive courses (S4), shared by the «Cursos» and «Solicitudes» tabs: remembered in the URL
 * (`?term=VER/2027`) and in the session. Empty means every period.
 */
export function useIntensiveTerm(): [string, (term: string) => void] {
  const [searchParams, setSearchParams] = useSearchParams()
  const term = searchParams.get(PARAM) ?? readStored(window.sessionStorage, STORAGE_KEY) ?? ''
  const setTerm = (next: string) => {
    writeStored(window.sessionStorage, STORAGE_KEY, next)
    setSearchParams((current) => {
      const params = new URLSearchParams(current)
      if (next) params.set(PARAM, next)
      else params.delete(PARAM)
      return params
    }, { replace: true })
  }
  return [term, setTerm]
}
