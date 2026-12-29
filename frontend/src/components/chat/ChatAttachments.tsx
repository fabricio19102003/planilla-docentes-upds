import { fetchChatAttachment } from '@/api/hooks/useChat'
import type { ChatAttachment } from '@/api/types'
import { FileAttachments } from '@/components/shared/FileAttachments'

export function ChatAttachments({ attachments }: { attachments: ChatAttachment[] }) {
  return <FileAttachments attachments={attachments} load={fetchChatAttachment} />
}
