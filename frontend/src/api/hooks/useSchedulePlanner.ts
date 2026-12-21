import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import { bulkBodyFromError } from '@/lib/schedulePlannerBulk'
import type {
  AcademicScheduleAssignment,
  AcademicScheduleBlock,
  AcademicScheduleDraft,
  AcademicSchedulePublication,
  BatchBlocksRequest,
  BatchBlocksResult,
  BulkReplaceRequest,
  BulkReplaceResult,
  BulkRevertRequest,
  BulkRevertResult,
  CompatibleScheduleTeachersPage,
  SchedulePublicationPreview,
  ScheduleWorkloadResponse,
} from '@/api/types'

const root = '/admin/academic-management/schedule-drafts'
const publicationsRoot = '/admin/academic-management/schedule-publications'
const conflictsKey = ['academic-management', 'schedule-conflicts']
const draftKey = (draftId: number | null) => ['academic-management', 'schedule-drafts', draftId]

/**
 * Everything the planner shows about a draft depends on its blocks and assignments, so any mutation of
 * either refreshes all of it: blocks, the one assignments list, dry-run previews, workload and clashes.
 */
function invalidatePlanner(client: QueryClient, draftId: number | null) {
  void client.invalidateQueries({ queryKey: draftKey(draftId) })
  void client.invalidateQueries({ queryKey: ['academic-management', 'schedule-workload', draftId] })
  void client.invalidateQueries({ queryKey: ['academic-management', 'compatible-schedule-teachers'] })
  void client.invalidateQueries({ queryKey: conflictsKey })
}

export function useScheduleDrafts() {
  return useQuery({
    queryKey: ['academic-management', 'schedule-drafts'],
    queryFn: async () => (await api.get<AcademicScheduleDraft[]>(root)).data,
  })
}

export function useScheduleBlocks(draftId: number | null) {
  return useQuery({
    queryKey: ['academic-management', 'schedule-drafts', draftId, 'blocks'],
    queryFn: async () => (await api.get<AcademicScheduleBlock[]>(`${root}/${draftId}/blocks`)).data,
    enabled: draftId !== null,
  })
}

export function useSaveScheduleDraft() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, payload }: { id?: number; payload: Record<string, unknown> }) => (
      id ? await api.put<AcademicScheduleDraft>(`${root}/${id}`, payload) : await api.post<AcademicScheduleDraft>(root, payload)
    ).data,
    onSuccess: () => void client.invalidateQueries({ queryKey: ['academic-management', 'schedule-drafts'] }),
  })
}

export function useArchiveScheduleDraft() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (id: number) => (await api.post<AcademicScheduleDraft>(`${root}/${id}/archive`)).data,
    onSuccess: () => void client.invalidateQueries({ queryKey: ['academic-management', 'schedule-drafts'] }),
  })
}

export function useSaveScheduleBlock(draftId: number | null) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, payload, referenceDate }: { id?: number; payload: Record<string, unknown>; referenceDate?: string }) => {
      if (draftId === null) throw new Error('Debe seleccionar un borrador.')
      return (id
        // The reference date tells the server which assignments are "current or future" when a block with teachers is edited.
        ? await api.put<AcademicScheduleBlock>(`${root}/${draftId}/blocks/${id}`, payload, { params: referenceDate ? { reference_date: referenceDate } : undefined })
        : await api.post<AcademicScheduleBlock>(`${root}/${draftId}/blocks`, payload)
      ).data
    },
    onSuccess: () => invalidatePlanner(client, draftId),
  })
}

export function useDeleteScheduleBlock(draftId: number | null) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (id: number) => {
      if (draftId === null) throw new Error('Debe seleccionar un borrador.')
      await api.delete(`${root}/${draftId}/blocks/${id}`)
    },
    onSuccess: () => invalidatePlanner(client, draftId),
  })
}

/** Every assignment of the draft in one request; the page groups them by `block_id`. */
export function useScheduleAssignments(draftId: number | null) {
  return useQuery({
    queryKey: [...draftKey(draftId), 'assignments'],
    queryFn: async () => (await api.get<AcademicScheduleAssignment[]>(`${root}/${draftId}/assignments`)).data,
    enabled: draftId !== null,
  })
}

export function useCompatibleScheduleTeachers(
  draftId: number | null,
  blockId: number | null,
  effectiveFrom: string,
  effectiveTo: string,
  search: string,
  page: number,
  /** Also list active teachers without availability for the block, labelled as such. */
  includeUnavailable = false,
) {
  return useQuery({
    queryKey: ['academic-management', 'compatible-schedule-teachers', draftId, blockId, effectiveFrom, effectiveTo, search, page, includeUnavailable],
    queryFn: async () => (await api.get<CompatibleScheduleTeachersPage>(
      `${root}/${draftId}/blocks/${blockId}/compatible-teachers`,
      {
        params: {
          effective_from: effectiveFrom, effective_to: effectiveTo || undefined, search: search || undefined, page, per_page: 20,
          explain: true, include_unavailable: includeUnavailable || undefined,
        },
      },
    )).data,
    enabled: draftId !== null && blockId !== null && Boolean(effectiveFrom),
  })
}

export function useSaveScheduleAssignment(draftId: number | null, blockId: number | null) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ replace, payload }: { replace: boolean; payload: Record<string, unknown> }) => {
      if (draftId === null || blockId === null) throw new Error('Debe seleccionar un bloque.')
      const suffix = replace ? '/replace' : ''
      return (await api.post<AcademicScheduleAssignment>(
        `${root}/${draftId}/blocks/${blockId}/assignments${suffix}`, payload,
      )).data
    },
    onSuccess: () => invalidatePlanner(client, draftId),
  })
}

export function useCorrectScheduleAssignment(draftId: number | null, blockId: number | null) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, payload }: { id: number; payload: Record<string, unknown> }) => {
      if (draftId === null || blockId === null) throw new Error('Debe seleccionar un bloque.')
      return (await api.put<AcademicScheduleAssignment>(
        `${root}/${draftId}/blocks/${blockId}/assignments/${id}`, payload,
      )).data
    },
    onSuccess: () => invalidatePlanner(client, draftId),
  })
}

export function useDeleteScheduleAssignment(draftId: number | null, blockId: number | null) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (id: number) => {
      if (draftId === null || blockId === null) throw new Error('Debe seleccionar un bloque.')
      await api.delete(`${root}/${draftId}/blocks/${blockId}/assignments/${id}`)
    },
    onSuccess: () => invalidatePlanner(client, draftId),
  })
}

/**
 * Dry run of a bulk teacher replace: nothing is written. Keyed by the request so each change of teacher,
 * date or blocks shows its own review and a stale answer never replaces a newer one.
 */
export function useBulkReplacePreview(draftId: number | null, request: BulkReplaceRequest | null) {
  return useQuery({
    queryKey: [...draftKey(draftId), 'bulk-replace-preview', request],
    queryFn: async () => {
      try {
        return (await api.post<BulkReplaceResult>(`${root}/${draftId}/assignments/bulk-replace`, request)).data
      } catch (caught) {
        // A rejected body (409) still says which blocks are fine and which are not: that is the review.
        const body = bulkBodyFromError(caught)
        if (body) return body as BulkReplaceResult
        throw caught
      }
    },
    enabled: draftId !== null && request !== null,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  })
}

/** Applies the replace in one transaction; a 409 carries the same body under `detail` (see `bulkBodyFromError`). */
export function useBulkReplaceAssignments(draftId: number | null) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (request: BulkReplaceRequest) => {
      if (draftId === null) throw new Error('Debe seleccionar un borrador.')
      return (await api.post<BulkReplaceResult>(`${root}/${draftId}/assignments/bulk-replace`, request)).data
    },
    onSuccess: () => invalidatePlanner(client, draftId),
  })
}

/** Undo of a bulk replace: restores the replaced assignments' end and deletes the created ones. */
export function useBulkRevertAssignments(draftId: number | null) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (request: BulkRevertRequest) => {
      if (draftId === null) throw new Error('Debe seleccionar un borrador.')
      return (await api.post<BulkRevertResult>(`${root}/${draftId}/assignments/bulk-revert`, request)).data
    },
    onSuccess: () => invalidatePlanner(client, draftId),
  })
}

/** Creates, updates and deletes of blocks in one all-or-nothing request (classroom change, move, copies, undo). */
export function useBatchScheduleBlocks(draftId: number | null) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (request: BatchBlocksRequest) => {
      if (draftId === null) throw new Error('Debe seleccionar un borrador.')
      return (await api.post<BatchBlocksResult>(`${root}/${draftId}/blocks/batch`, request)).data
    },
    onSuccess: () => invalidatePlanner(client, draftId),
  })
}

/** Dry run of a batch (copies): says per item whether it would be created and, if not, why. */
export function useBatchBlocksPreview(draftId: number | null, request: BatchBlocksRequest | null) {
  return useQuery({
    queryKey: [...draftKey(draftId), 'blocks-batch-preview', request],
    queryFn: async () => {
      try {
        return (await api.post<BatchBlocksResult>(`${root}/${draftId}/blocks/batch`, request)).data
      } catch (caught) {
        const body = bulkBodyFromError(caught)
        if (body) return body as BatchBlocksResult
        throw caught
      }
    },
    enabled: draftId !== null && request !== null,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  })
}

export function useScheduleWorkload(draftId: number | null, referenceDate: string) {
  return useQuery({
    queryKey: ['academic-management', 'schedule-workload', draftId, referenceDate],
    queryFn: async () => (await api.get<ScheduleWorkloadResponse>(
      `${root}/${draftId}/workload`, { params: { reference_date: referenceDate } },
    )).data,
    enabled: draftId !== null && Boolean(referenceDate),
  })
}

export function useSchedulePublications() {
  return useQuery({
    queryKey: ['academic-management', 'schedule-publications'],
    queryFn: async () => (await api.get<AcademicSchedulePublication[]>(publicationsRoot)).data,
  })
}

export function usePreviewSchedulePublication(draftId: number | null) {
  return useMutation({
    mutationFn: async (effectiveFrom: string) => {
      if (draftId === null) throw new Error('Debe seleccionar un borrador.')
      return (await api.post<SchedulePublicationPreview>(
        `${root}/${draftId}/publication-preview`, { effective_from: effectiveFrom },
      )).data
    },
  })
}

export function usePublishScheduleDraft(draftId: number | null) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ effectiveFrom, digest }: { effectiveFrom: string; digest: string }) => {
      if (draftId === null) throw new Error('Debe seleccionar un borrador.')
      return (await api.post<AcademicSchedulePublication>(`${root}/${draftId}/publish`, {
        effective_from: effectiveFrom, preview_digest: digest,
      })).data
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['academic-management', 'schedule-drafts'] })
      void client.invalidateQueries({ queryKey: ['academic-management', 'schedule-publications'] })
    },
  })
}

export function useCloneSchedulePublication() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ publicationId, name }: { publicationId: number; name: string }) => (
      await api.post<AcademicScheduleDraft>(`${publicationsRoot}/${publicationId}/clone`, { name })
    ).data,
    onSuccess: () => void client.invalidateQueries({
      queryKey: ['academic-management', 'schedule-drafts'],
    }),
  })
}
