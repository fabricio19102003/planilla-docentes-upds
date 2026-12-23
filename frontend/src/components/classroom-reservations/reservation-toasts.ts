import { ToastPrimitive } from '@/components/ui/toast'

/** Notices of the reservation page: its own provider sits at the top, the app's one covers «Cancelar» at the bottom right. */
export const reservationToasts = ToastPrimitive.createToastManager()
