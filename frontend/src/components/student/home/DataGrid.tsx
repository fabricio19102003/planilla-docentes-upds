import { CircleAlert, ClipboardCheck, Flag, IdCard, Mail, Phone, type LucideIcon } from 'lucide-react'

import { Eyebrow, InfoTip, Sheet } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { MessageKey } from '@/i18n/student/core'
import { dataValue } from './home-state'

export interface StudentData {
  document_number: string | null
  curriculum_plan: string | null
  phone: string | null
  academic_email: string | null
  personal_email: string | null
  nationality: string | null
}

const FIELDS: { label: MessageKey; key: keyof StudentData; icon: LucideIcon }[] = [
  { label: 'data.document', key: 'document_number', icon: IdCard },
  { label: 'data.plan', key: 'curriculum_plan', icon: ClipboardCheck },
  { label: 'data.phone', key: 'phone', icon: Phone },
  { label: 'data.academicEmail', key: 'academic_email', icon: Mail },
  { label: 'data.personalEmail', key: 'personal_email', icon: Mail },
  { label: 'data.nationality', key: 'nationality', icon: Flag },
]

/** Mis datos as an icon grid; a missing value is a styled "Sin dato" with a tip, not a bare dash. */
export function DataGrid({ data }: { data: StudentData }) {
  const t = useStudentT()
  return (
    <section aria-labelledby="sph-datos">
    <Sheet depth={2} padding="md" lift className="sph-data-sheet">
      <header className="sph-sheet-head">
        <div className="grid gap-3">
          <Eyebrow>{t('data.eyebrow')}</Eyebrow>
          <h2 id="sph-datos" className="sp-title">{t('data.title')}</h2>
        </div>
        <p className="sph-sub">{t('data.hint')}</p>
      </header>
      <ul className="sph-data">
        {FIELDS.map(({ label, key, icon: Icon }) => {
          const value = dataValue(data[key])
          return (
            <li key={key + label} className="sph-data-item">
              <span aria-hidden="true" className="sph-tile"><Icon /></span>
              <span className="sph-data-body">
                <span className="sph-data-label">{t(label)}</span>
                {value ? (
                  <span className="sph-data-value">{value}</span>
                ) : (
                  <InfoTip content={t('data.missingTip', { field: t(label).toLowerCase() })}>
                    <span className="sph-missing" tabIndex={0}>
                      <CircleAlert aria-hidden="true" />{t('data.missing')}
                    </span>
                  </InfoTip>
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </Sheet>
    </section>
  )
}
