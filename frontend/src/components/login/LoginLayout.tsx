import { Fragment, type ReactNode } from 'react'

import '@/styles/login.css'

/** The same width the stylesheet switches to the phone layout at. */
const PHONE_QUERY = '(max-width: 899.98px)'
/** Enough copies of the tape to cross a very wide screen; what is left over is cut. */
const TAPE_REPEATS = 5

export interface LoginScene {
  tone: 'staff' | 'student'
  photo: { src: string; phoneSrc: string; width: number; height: number; alt: string }
  tape: { text: string; lang?: string }[]
  headline: string
}

/** The «La cinta» design both logins share: wordmark, photo, slanted tape, color block and the form side. */
export function LoginLayout({ tone, photo, tape, headline, switcher, children }: LoginScene & { switcher?: ReactNode; children: ReactNode }) {
  return (
    <main className="login-page theme-light" data-tone={tone}>
      <div className="login-mark">
        <div className="login-mark-row">
          <p className="login-wordmark"><span>UPDS</span> <span className="login-city">Cobija</span></p>
          {switcher}
        </div>
      </div>
      <div className="login-scene">
        <div className="login-photo">
          <picture>
            <source media={PHONE_QUERY} srcSet={photo.phoneSrc} />
            <img src={photo.src} width={photo.width} height={photo.height} alt={photo.alt} decoding="async" />
          </picture>
          <div className="login-tape" aria-hidden="true">
            {Array.from({ length: TAPE_REPEATS }, (_, copy) => (
              <Fragment key={copy}>
                {tape.map((item) => (
                  <Fragment key={item.text}>
                    <span lang={item.lang}>{item.text}</span>
                    <span className="login-ring" />
                  </Fragment>
                ))}
              </Fragment>
            ))}
          </div>
        </div>
        <div className="login-say">
          <svg aria-hidden="true" viewBox="0 0 840 330" preserveAspectRatio="xMaxYMid slice">
            <path d="M590 420 C590 250 700 160 900 170" />
            <path d="M720 430 C720 340 780 280 900 284" />
          </svg>
          <p className="login-headline">{headline}</p>
        </div>
      </div>
      <div className="login-body">
        <div className="login-column">{children}</div>
      </div>
      <footer className="login-foot">
        <p>© {new Date().getFullYear()} UPDS - Sede Cobija</p>
      </footer>
    </main>
  )
}
