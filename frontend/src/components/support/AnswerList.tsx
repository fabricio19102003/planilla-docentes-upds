import { ChevronDown } from 'lucide-react'

import type { SupportAnswer } from '@/lib/support'

/** The common answers as the student reads them: the question opens its answer. Also the preview of staff. */
export function AnswerList({ answers }: { answers: SupportAnswer[] }) {
  return (
    <ul className="list-none space-y-2 p-0">
      {answers.map(({ id, question, answer }) => (
        <li key={id}>
          <details className="group rounded-2xl border bg-card">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm font-bold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 wrap-anywhere">{question}</span>
              <ChevronDown aria-hidden="true" className="size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
            </summary>
            <p className="whitespace-pre-wrap px-4 pb-4 text-sm leading-relaxed text-foreground wrap-anywhere">{answer}</p>
          </details>
        </li>
      ))}
    </ul>
  )
}
