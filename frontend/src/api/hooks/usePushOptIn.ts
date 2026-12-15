import { useCallback, useEffect, useMemo, useState } from 'react'

import { PUSH_PORTALS } from '@/api/pushPortals'
import type { OptInState, PushPortal } from '@/lib/pushNotifications'
import { PushError, browserPushDeps, enablePush, inspectPush } from '@/lib/pushSubscription'

export type PushOptInView = OptInState | 'checking'
export type PushOptInFailure = 'server-not-configured' | 'failed'

/** State of the «Activar notificaciones» control of one portal, and the tap handler that asks for the permission. */
export function usePushOptIn(portal: PushPortal, owner: string | number | undefined) {
  const [state, setState] = useState<PushOptInView>('checking')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<PushOptInFailure | null>(null)
  const ownerKey = owner === undefined ? undefined : String(owner)
  const config = useMemo(() => ({ ...PUSH_PORTALS[portal], owner: ownerKey }), [portal, ownerKey])

  const refresh = useCallback(async () => {
    const deps = browserPushDeps(config.tokenKey)
    const inspection = await inspectPush(config, deps).catch(() => null)
    if (!inspection) return setState('unsupported')
    setState(inspection.state)
    // The browser rotated the subscription (or the worker said so): register the new one. The permission is already
    // granted, so there is no prompt.
    if (inspection.needsResync) {
      const next = await enablePush(config, deps).catch(() => null)
      if (next) setState(next)
    }
  }, [config])

  useEffect(() => {
    // Wait for the session: the registration on this device only counts for the user who made it.
    if (ownerKey === undefined) return
    void refresh()
    if (!('serviceWorker' in navigator)) return
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'PUSH_SUBSCRIPTION_CHANGE') void refresh()
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [refresh, ownerKey])

  const enable = useCallback(async () => {
    if (ownerKey === undefined) return
    setBusy(true)
    setFailure(null)
    try {
      setState(await enablePush(config, browserPushDeps(config.tokenKey)))
    } catch (error) {
      setFailure(error instanceof PushError ? error.code : 'failed')
    } finally {
      setBusy(false)
    }
  }, [config, ownerKey])

  return { state, busy, failure, enable }
}
