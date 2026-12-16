import { useState } from 'react'

/** Manual amount adjustments of the detail table: the confirmed ones (sent on generate) and the one being edited. */
export function usePaymentOverrides() {
  const [paymentOverrides, setPaymentOverrides] = useState<Record<string, number>>({})
  const [editingOverride, setEditingOverride] = useState<string | null>(null)
  const [overrideValue, setOverrideValue] = useState('')

  return { paymentOverrides, setPaymentOverrides, editingOverride, setEditingOverride, overrideValue, setOverrideValue }
}

export type PaymentOverrides = ReturnType<typeof usePaymentOverrides>
