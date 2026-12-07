import { Fragment } from 'react'

/** Renders `**bold**` spans of a dictionary message (the only inline markup the student copy uses). */
export function RichText({ text }: { text: string }) {
  return (
    <>
      {text.split(/\*\*(.+?)\*\*/g).map((part, index) => (index % 2 === 1 ? <b key={index}>{part}</b> : <Fragment key={index}>{part}</Fragment>))}
    </>
  )
}
