// Pure helpers behind the student Login and Cambiar contraseña pages. No React, so they run under node --test.

import { tEs, type Translate } from '../../../i18n/student/core.ts'

export interface PasswordRule {
  label: string
  passes: boolean
}

export type StrengthTone = 'default' | 'bad' | 'warn' | 'ok'

/** The rules the portal has always asked for, in display order. */
export function passwordRules(next: string, confirm: string, t: Translate = tEs): PasswordRule[] {
  return [
    { label: t('access.rule.length'), passes: next.length >= 8 },
    { label: t('access.rule.upper'), passes: /[A-Z]/.test(next) },
    { label: t('access.rule.lower'), passes: /[a-z]/.test(next) },
    { label: t('access.rule.digit'), passes: /\d/.test(next) },
    { label: t('access.rule.match'), passes: next !== '' && next === confirm },
  ]
}

const STRENGTH = [
  { key: 'access.strength.weak', tone: 'bad' },
  { key: 'access.strength.regular', tone: 'warn' },
  { key: 'access.strength.good', tone: 'warn' },
  { key: 'access.strength.strong', tone: 'ok' },
] as const

/** How many of the four character rules (length, upper, lower, digit) the password meets; empty reads as no score. */
export function passwordStrength(password: string, t: Translate = tEs): { score: number; label: string; tone: StrengthTone } {
  if (!password) return { score: 0, label: '', tone: 'default' }
  const score = [password.length >= 8, /[A-Z]/.test(password), /[a-z]/.test(password), /\d/.test(password)].filter(Boolean).length
  // A password that meets none of the rules is still the weakest one.
  const { key, tone } = STRENGTH[Math.max(score, 1) - 1]
  return { score, label: t(key), tone }
}

/** Accessible name and tip of the eye button; `plural` when it toggles several fields at once. */
export function eyeLabel(visible: boolean, plural = false, t: Translate = tEs): string {
  if (plural) return t(visible ? 'access.eye.hideAll' : 'access.eye.showAll')
  return t(visible ? 'access.eye.hide' : 'access.eye.show')
}
