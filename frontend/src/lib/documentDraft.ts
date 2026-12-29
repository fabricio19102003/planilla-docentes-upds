// What the student has chosen for the upload and has not sent. It lives outside the components, so closing the flow or
// leaving the page keeps the files while the application stays open. Nothing is written to storage. Pure: node --test.

import type { Side } from './documentFlow.ts'
import type { SubmissionAlternative } from './migrationSubmissions.ts'

export interface PickedFile {
  file: File
  /** Object URL of the thumbnail; null for a PDF. */
  url: string | null
}

export interface DocumentDraft {
  alternative: SubmissionAlternative | null
  files: Record<Side, PickedFile | null>
  /** Why the last file chosen for a side was not taken. */
  problems: Record<Side, string | null>
  consent: boolean
  declaration: boolean
  sending: boolean
  percent: number | null
  /** Why the last send failed. */
  failure: string | null
  /** The submission just sent, for its confirmation. */
  sentId: number | null
}

const empty = (): DocumentDraft => ({
  alternative: null, files: { front: null, back: null }, problems: { front: null, back: null },
  consent: false, declaration: false, sending: false, percent: null, failure: null, sentId: null,
})

interface ObjectUrls {
  create: (file: File) => string
  revoke: (url: string) => void
}

const browserUrls: ObjectUrls = {
  create: (file) => URL.createObjectURL(file),
  revoke: (url) => URL.revokeObjectURL(url),
}

export function createDraftStore(urls: ObjectUrls = browserUrls) {
  let draft = empty()
  let owner: string | null = null
  // A send that was running when the draft changed hands must not write into the next one.
  let generation = 0
  const listeners = new Set<() => void>()
  const set = (patch: Partial<DocumentDraft>) => {
    draft = { ...draft, ...patch }
    listeners.forEach((listener) => listener())
  }
  const release = (picked: PickedFile | null) => { if (picked?.url) urls.revoke(picked.url) }
  const clear = (over: Partial<DocumentDraft> = {}) => {
    release(draft.files.front)
    release(draft.files.back)
    generation += 1
    set({ ...empty(), ...over })
  }

  return {
    get: () => draft,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    /** `student` identifies the session; another one starts empty. */
    claim(student: string | null) {
      if (owner !== null && owner !== student) clear()
      owner = student
    },
    reset: () => clear(),
    choose: (alternative: SubmissionAlternative) => set({ alternative, problems: { front: null, back: null }, failure: null }),
    setFile(side: Side, file: File) {
      release(draft.files[side])
      const url = file.type.startsWith('image/') ? urls.create(file) : null
      set({
        files: { ...draft.files, [side]: { file, url } },
        problems: { ...draft.problems, [side]: null }, failure: null,
      })
    },
    refuse: (side: Side, problem: string) => set({ problems: { ...draft.problems, [side]: problem } }),
    accept: (act: 'consent' | 'declaration', value: boolean) => set({ [act]: value }),
    progress: (percent: number | null) => set({ percent }),
    /** Sends once: a second call while one runs does nothing. A failure keeps everything chosen. */
    async send(request: () => Promise<{ id: number }>, explain: (error: unknown) => string) {
      if (draft.sending) return
      const mine = generation
      set({ sending: true, percent: null, failure: null })
      try {
        const sent = await request()
        if (mine === generation) clear({ sentId: sent.id })
      } catch (error) {
        if (mine === generation) set({ sending: false, percent: null, failure: explain(error) })
      }
    },
  }
}

export const documentDraft = createDraftStore()
