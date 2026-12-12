import { TriangleAlert, Users } from 'lucide-react'

import type { MinimumView } from '@/lib/studentIntensive'

/** «N de mínimo M inscritos» and, while the course is under its minimum, the warning that Registro decides. */
export function CourseMinimum({ view }: { view: MinimumView }) {
  return (
    <div className="ci-min" data-below={view.notice !== null}>
      <p className="ci-min-count"><Users aria-hidden="true" />{view.label}</p>
      {view.notice && <p className="ci-min-notice" role="note"><TriangleAlert aria-hidden="true" />{view.notice}</p>}
    </div>
  )
}
