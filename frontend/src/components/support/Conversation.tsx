import { FileAttachments, type AttachmentWords } from '@/components/shared/FileAttachments'
import type { SupportMessage } from '@/lib/support'
import { cn } from '@/lib/utils'

interface ConversationProps {
  label: string
  messages: SupportMessage[]
  /** Whose screen it is: their messages sit on the right. */
  viewer: 'student' | 'staff'
  author: (message: SupportMessage) => string
  time: (value: string) => string
  load?: (attachmentId: number) => Promise<Blob>
  words?: AttachmentWords
}

/** The messages of a ticket, oldest first. System messages sit in the middle, without a bubble. */
export function Conversation({ label, messages, viewer, author, time, load, words }: ConversationProps) {
  return (
    <ol aria-label={label} className="m-0 flex min-w-0 list-none flex-col gap-3 p-0">
      {messages.map((message, index) => {
        const mine = message.from === viewer
        if (message.from === 'system') {
          return (
            <li key={message.id ?? index} className="mx-auto max-w-prose rounded-xl border border-dashed px-3 py-2 text-center text-xs text-muted-foreground">
              <p className="whitespace-pre-wrap wrap-anywhere">{message.body}</p>
              <time dateTime={message.created_at}>{time(message.created_at)}</time>
            </li>
          )
        }
        return (
          <li key={message.id ?? index} className={cn('flex min-w-0 max-w-[88%] flex-col gap-1 sm:max-w-[75%]', mine ? 'items-end self-end' : 'items-start self-start')}>
            <span className="px-1 text-xs font-semibold text-muted-foreground">{author(message)}</span>
            {message.body && (
              <p className={cn(
                'max-w-full whitespace-pre-wrap rounded-2xl border px-3.5 py-2.5 text-[0.9375rem] leading-relaxed text-foreground wrap-anywhere',
                mine ? 'rounded-br-sm border-primary/25 bg-primary/10' : 'rounded-bl-sm bg-card',
              )}>{message.body}</p>
            )}
            {load && message.attachments && (
              // The wrapper keeps a long file name inside the bubble's column.
              <div className="min-w-0 max-w-full">
                <FileAttachments load={load} words={words} attachments={message.attachments.map(({ name, ...file }) => ({ ...file, filename: name }))} />
              </div>
            )}
            <time className="px-1 text-[0.6875rem] tabular-nums text-muted-foreground" dateTime={message.created_at}>{time(message.created_at)}</time>
          </li>
        )
      })}
    </ol>
  )
}
