import { CircleAlert, Clock, LoaderCircle, ShieldAlert } from 'lucide-react'
import type { InputHTMLAttributes, ReactElement, ReactNode, Ref } from 'react'

export function LoginHeading({ title, lead }: { title: string; lead?: string }) {
  return (
    <header className="login-head">
      <h1 className="login-title">{title}</h1>
      {lead && <p className="login-lead">{lead}</p>}
    </header>
  )
}

type LoginFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'className'> & {
  id: string
  label: string
  trailing?: ReactNode
  ref?: Ref<HTMLInputElement>
}

export function LoginField({ id, label, trailing, ...input }: LoginFieldProps) {
  return (
    <div className="login-field">
      <label htmlFor={id} className="login-label">{label}</label>
      <div className="login-control">
        <input id={id} className="login-input" data-trailing={trailing ? '' : undefined} {...input} />
        {trailing}
      </div>
    </div>
  )
}

interface LoginPasswordFieldProps extends Omit<LoginFieldProps, 'type' | 'trailing'> {
  visible: boolean
  onToggle: () => void
  /** Accessible name of the eye, which says what it will do. */
  toggleLabel: string
  /** Puts a tooltip around the eye. */
  wrapToggle?: (toggle: ReactElement<{ children?: ReactNode }>) => ReactNode
}

export function LoginPasswordField({ visible, onToggle, toggleLabel, wrapToggle, ...field }: LoginPasswordFieldProps) {
  const toggle = (
    <button type="button" className="login-eye" aria-label={toggleLabel} aria-pressed={visible} onClick={onToggle}>
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
        <circle cx="12" cy="12" r="3" />
        {visible && <path d="M4 4l16 16" />}
      </svg>
    </button>
  )
  return <LoginField {...field} type={visible ? 'text' : 'password'} trailing={wrapToggle ? wrapToggle(toggle) : toggle} />
}

const NOTICE_ICONS = { error: CircleAlert, expired: Clock, disabled: ShieldAlert }

/** What happened with the entry, announced to screen readers. */
export function LoginNotice({ id, kind, children }: { id?: string; kind: keyof typeof NOTICE_ICONS; children: ReactNode }) {
  const Icon = NOTICE_ICONS[kind]
  return (
    <div id={id} role="alert" className="login-notice" data-tone={kind === 'error' ? 'error' : 'info'}>
      <Icon aria-hidden="true" />
      <div>{children}</div>
    </div>
  )
}

export function LoginSubmit({ sending, sendingLabel, children }: { sending: boolean; sendingLabel: string; children: ReactNode }) {
  return (
    <button type="submit" className="login-submit" disabled={sending}>
      {sending ? <><LoaderCircle aria-hidden="true" />{sendingLabel}</> : children}
    </button>
  )
}
