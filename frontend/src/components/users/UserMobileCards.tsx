import { RotateCcw, UserCheck, UserX } from 'lucide-react'

import type { AuthUser } from '@/api/types'
import { PersonAvatar } from '@/components/shared/PersonAvatar'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

/** The users list on a phone: one card per user with its data and its two actions, instead of a 950 px table. */
export function UserMobileCards({ users, formatLastLogin, onReset, onToggleActive }: {
  users: AuthUser[]
  formatLastLogin: (value: string | null) => string
  onReset: (user: AuthUser) => void
  onToggleActive: (user: AuthUser) => void
}) {
  return (
    <ul className="space-y-3 p-4" aria-label="Usuarios del sistema">
      {users.map((u) => (
        <Card key={u.id} render={<li />} className="gap-3 p-4">
          <div className="flex items-start gap-3">
            <PersonAvatar name={u.full_name} colorKey={u.ci} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="break-words font-medium text-foreground">{u.full_name}</p>
              <p className="font-mono text-xs text-muted-foreground">{u.ci}</p>
            </div>
            <StatusBadge tone={u.is_active ? 'success' : 'neutral'}>{u.is_active ? 'Activo' : 'Inactivo'}</StatusBadge>
          </div>
          <dl className="space-y-1.5 text-sm">
            <div className="flex items-center justify-between gap-4">
              <dt className="text-muted-foreground">Rol</dt>
              <dd><StatusBadge tone={u.role === 'admin' ? 'info' : 'success'}>{u.role === 'admin' ? 'Admin' : 'Docente'}</StatusBadge></dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Vinculado a</dt>
              <dd className="text-foreground">{u.teacher_ci ?? '—'}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Último login</dt>
              <dd className="text-foreground">{formatLastLogin(u.last_login)}</dd>
            </div>
          </dl>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" aria-label={`Resetear contraseña de ${u.full_name}`} onClick={() => onReset(u)}>
              <RotateCcw aria-hidden="true" />Resetear contraseña
            </Button>
            <Button
              size="sm"
              variant={u.is_active ? 'destructive-outline' : 'outline'}
              aria-label={`${u.is_active ? 'Desactivar' : 'Activar'} a ${u.full_name}`}
              onClick={() => onToggleActive(u)}
            >
              {u.is_active ? <UserX aria-hidden="true" /> : <UserCheck aria-hidden="true" />}
              {u.is_active ? 'Desactivar' : 'Activar'}
            </Button>
          </div>
        </Card>
      ))}
    </ul>
  )
}
