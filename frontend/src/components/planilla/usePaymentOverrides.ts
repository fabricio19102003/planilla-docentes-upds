import { useState } from 'react'

/**
 * Manual amount adjustments of the detail table: the confirmed ones (sent on generate, each with its reason) and the
 * teacher whose adjustment is being edited.
 */
export function usePaymentOverrides() {
  const [paymentOverrides, setPaymentOverrides] = useState<Record<string, number>>({})
  const [paymentOverrideReasons, setPaymentOverrideReasons] = useState<Record<string, string>>({})
  const [editingOverride, setEditingOverride] = useState<string | null>(null)

  return { paymentOverrides, setPaymentOverrides, paymentOverrideReasons, setPaymentOverrideReasons, editingOverride, setEditingOverride }
}

export type PaymentOverrides = ReturnType<typeof usePaymentOverrides>
