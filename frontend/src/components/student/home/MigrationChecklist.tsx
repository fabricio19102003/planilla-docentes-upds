import { CalendarX2, CircleCheck, FileX2 } from 'lucide-react'

import { Eyebrow, Sheet } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { formatExpiry, type PendingDocuments } from '@/lib/migrationDocumentsState'

/** Documentos migratorios of a foreign student: a checklist of what is missing or expired, or an all-clear. */
export function MigrationChecklist({ migration }: { migration: PendingDocuments }) {
  const t = useStudentT()
  if (!migration.applies) return null
  const labels = [...migration.missing, ...migration.expired.map((item) => t('migcheck.expiredOn', { name: item.name, date: formatExpiry(item.expires_on) }))]

  return (
    <section aria-labelledby="sph-migracion">
      <Sheet depth={2} padding="md" className="sph-check-sheet" >
        <header className="sph-sheet-head">
          <div className="grid gap-3">
            <Eyebrow>{t('migcheck.eyebrow')}</Eyebrow>
            <h2 id="sph-migracion" className="sp-title">{t('migcheck.title')}</h2>
          </div>
          <span className="sph-pill sp-pop" data-tone={migration.regularizado ? 'ok' : 'bad'}>
            {migration.regularizado ? <CircleCheck aria-hidden="true" /> : <FileX2 aria-hidden="true" />}{t(migration.regularizado ? 'migration.badge.ok' : 'migration.badge.pending')}
          </span>
        </header>
        {migration.regularizado ? (
          <p className="sph-check-ok"><CircleCheck aria-hidden="true" />{t('migcheck.ok')}</p>
        ) : (
          <>
            <p className="sph-sub">{t('migcheck.missing')}</p>
            <ul className="sph-check" aria-label={t('migcheck.pendingLabel')}>
              {labels.map((label, index) => {
                const missing = index < migration.missing.length
                return (
                  <li key={label} className="sph-check-item" data-tone={missing ? 'bad' : 'warn'}>
                    <span aria-hidden="true" className="sph-tile">{missing ? <FileX2 /> : <CalendarX2 />}</span>
                    <span className="sph-check-text">{label}</span>
                    <span className="sph-pill" data-tone={missing ? 'bad' : 'warn'}>{t(missing ? 'migcheck.tagMissing' : 'migcheck.tagExpired')}</span>
                  </li>
                )
              })}
            </ul>
            <p className="sph-sub">{t('migcheck.bring')}</p>
          </>
        )}
      </Sheet>
    </section>
  )
}
