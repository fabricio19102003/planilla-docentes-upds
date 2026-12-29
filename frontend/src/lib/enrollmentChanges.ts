// A change of a completed re-enrollment (enrollment-changes C1-C13): the API shapes and the rules both portals share.

export type ChangeKind = 'cambio_grupo' | 'retiro_materia'
export type ChangeStatus = 'pendiente' | 'realizado' | 'rechazado' | 'cancelado'

/** A group of `before` or `after`: its code, or the group itself. */
export type GroupValue = string | { id?: number; code: string; shift?: string | null } | null

export interface ChangeSubject {
  code: string
  name: string
}

export interface ChangeSide {
  main_group?: GroupValue
  items?: (ChangeSubject & { group: GroupValue })[]
  subjects?: ChangeSubject[]
  /** In `after`: the withdrawn retakes, paid although they are not taken (C23). */
  still_paid?: ChangeSubject[]
}

export interface ChangeAmounts {
  before: number
  after: number
  paid: number
}

export interface Change {
  id: number
  kind: ChangeKind
  status: ChangeStatus
  reason: string
  /** UTC, with or without a zone suffix. */
  created_at: string
  created_by_staff: boolean
  before: ChangeSide
  after: ChangeSide
  amounts: ChangeAmounts | null
  resolution_reason: string | null
  resolved_at: string | null
  /** A completed withdrawal whose amounts differ, while Finance's ticket is open (C10). */
  under_review?: boolean
  applied_amount?: 'nuevo' | 'anterior' | null
  /** A completed withdrawal that moved no money. */
  amount_unchanged?: boolean
}

export interface ChangeGroup {
  id: number
  code: string
  shift: string
  /** Free places; null when the group has no capacity data. */
  places: number | null
  clashes: string[]
}

export interface ChangeOptions {
  main: { current: GroupValue; groups: ChangeGroup[] }
  items: { item_id: number; code: string; name: string; current: GroupValue; groups: ChangeGroup[] }[]
  withdrawable: { code: string; name: string; kind: string }[]
  /** Regular subjects without a code: they are not offered and always stay. */
  codeless_regular?: number
}

export interface ChangeTarget {
  id: string
  scope: 'main' | 'item'
  item_id?: number
  /** The subject of a recursada or pendiente; null for the main group. */
  name: string | null
  current: GroupValue
  groups: ChangeGroup[]
}

export interface ChangeBody {
  kind: ChangeKind
  target?: { scope: 'main' | 'item'; item_id?: number; group_id: number }
  subject_codes?: string[]
  reason: string
}

export interface ChangeDraft {
  kind: ChangeKind
  targetId: string
  groupId: number | null
  codes: string[]
  reason: string
}

export const CHANGE_REASON_MIN = 5
export const CHANGE_REASON_MAX = 500

export const emptyDraft = (kind: ChangeKind): ChangeDraft => ({ kind, targetId: 'main', groupId: null, codes: [], reason: '' })

export function groupCode(value: GroupValue | undefined): string | null {
  return typeof value === 'string' ? value : value?.code ?? null
}

export function pendingChange(change: Change | null | undefined): Change | null {
  return change?.status === 'pendiente' ? change : null
}

/** What a group change can move: the main group and each recursada or pendiente subject. */
export function targetsOf(options: ChangeOptions): ChangeTarget[] {
  return [
    { id: 'main', scope: 'main', name: null, current: options.main.current, groups: options.main.groups },
    ...options.items.map((item): ChangeTarget => ({
      id: `item-${item.item_id}`, scope: 'item', item_id: item.item_id, name: item.name, current: item.current, groups: item.groups,
    })),
  ]
}

export type GroupPickBlock = 'current' | 'full' | 'clash' | null

export function groupPickBlock(group: ChangeGroup, current: GroupValue): GroupPickBlock {
  const own = typeof current === 'object' && current?.id !== undefined ? current.id === group.id : groupCode(current) === group.code
  if (own) return 'current'
  if (group.places !== null && group.places <= 0) return 'full'
  return group.clashes.length > 0 ? 'clash' : null
}

export function draftTarget(draft: ChangeDraft, options: ChangeOptions): { target: ChangeTarget; group: ChangeGroup | null } {
  const targets = targetsOf(options)
  const target = targets.find((item) => item.id === draft.targetId) ?? targets[0]
  return { target, group: target.groups.find((item) => item.id === draft.groupId) ?? null }
}

export type DraftProblem = 'group' | 'full' | 'clash' | 'subjects' | 'all' | 'reason' | null

/** Why the change cannot be sent yet; the server checks everything again. */
export function draftProblem(draft: ChangeDraft, options: ChangeOptions): DraftProblem {
  if (draft.kind === 'cambio_grupo') {
    const { target, group } = draftTarget(draft, options)
    const block = group ? groupPickBlock(group, target.current) : 'current'
    if (block) return block === 'current' ? 'group' : block
  } else {
    if (draft.codes.length === 0) return 'subjects'
    // What stays must be a choice a student could send: pendientes alone are not one (C6, C14).
    const staysOwn = options.withdrawable.some((subject) => subject.kind !== 'pendiente' && !draft.codes.includes(subject.code))
    if (!staysOwn && !options.codeless_regular) return 'all'
  }
  const length = draft.reason.trim().length
  return length < CHANGE_REASON_MIN || length > CHANGE_REASON_MAX ? 'reason' : null
}

/** The failed subjects a withdrawal draft takes out: their charge stays (C23). */
export function paidRetakes(draft: ChangeDraft, options: ChangeOptions): ChangeSubject[] {
  if (draft.kind !== 'retiro_materia') return []
  return options.withdrawable.filter((subject) => subject.kind === 'recursado' && draft.codes.includes(subject.code))
}

export function changeBody(draft: ChangeDraft, options: ChangeOptions): ChangeBody {
  const reason = draft.reason.trim()
  if (draft.kind === 'retiro_materia') return { kind: draft.kind, subject_codes: draft.codes, reason }
  const { target } = draftTarget(draft, options)
  const item = target.scope === 'item' ? { item_id: target.item_id } : {}
  return { kind: draft.kind, target: { scope: target.scope, ...item, group_id: draft.groupId! }, reason }
}

export interface GroupMove {
  /** The subject; null for the main group. */
  name: string | null
  from: string | null
  to: string | null
}

/** The groups that differ between `before` and `after`. */
export function groupMoves({ before, after }: Pick<Change, 'before' | 'after'>): GroupMove[] {
  const main: GroupMove = { name: null, from: groupCode(before.main_group), to: groupCode(after.main_group) }
  const items = (after.items ?? []).map((item): GroupMove => ({
    name: item.name, from: groupCode(before.items?.find((old) => old.code === item.code)?.group), to: groupCode(item.group),
  }))
  return [main, ...items].filter((move) => move.from !== move.to)
}

/** The subjects of `before` that `after` no longer has. */
export function removedSubjects({ before, after }: Pick<Change, 'before' | 'after'>): ChangeSubject[] {
  const kept = new Set((after.subjects ?? []).map((subject) => subject.code))
  return (before.subjects ?? []).filter((subject) => !kept.has(subject.code))
}
