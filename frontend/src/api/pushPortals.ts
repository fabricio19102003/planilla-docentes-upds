import { api } from '@/api/client'
import { STUDENT_TOKEN_KEY, studentApi } from '@/api/studentClient'
import type { PushPortal } from '@/lib/pushNotifications'
import { browserPushDeps, releasePortalSubscription, type PushPortalConfig } from '@/lib/pushSubscription'

/** The push endpoints of each portal (API contract): the teacher's under `/api/portal/push`, the student's under `/api/student-portal/push`. */
export const PUSH_PORTALS: Record<PushPortal, PushPortalConfig & { tokenKey: string }> = {
  teacher: { portal: 'teacher', http: api, basePath: '/portal/push', tokenKey: 'auth_token' },
  student: { portal: 'student', http: studentApi, basePath: '/push', tokenKey: STUDENT_TOKEN_KEY },
}

/** Logout: drops this portal's push registration of the device. Call it before the session token is cleared; it never throws. */
export function releasePush(portal: PushPortal): void {
  const config = PUSH_PORTALS[portal]
  void releasePortalSubscription(config, browserPushDeps(config.tokenKey))
}
