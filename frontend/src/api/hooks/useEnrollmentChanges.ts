import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'
import type { ChangeBody, ChangeOptions, ChangeStatus } from '@/lib/enrollmentChanges'
import { changeQueryParams, type ChangeDetail, type ChangeFilters, type ChangeList, type ChangeRow } from '@/lib/enrollmentChangeStaff'
import { BOARD_PAGE_SIZE, nextBoardPage } from '@/lib/reenrollmentBoard'

const root = '/admin/reenrollment/changes'
// Under the re-enrollment key: whatever refreshes those screens refreshes the changes too.
const key = ['reenrollment', 'changes'] as const

export function useChangeList(windowId: number, filters: ChangeFilters, enabled: boolean) {
  return useQuery({
    queryKey: [...key, 'list', windowId, filters],
    queryFn: async () => (await api.get<ChangeList>(root, { params: changeQueryParams(windowId, filters) })).data,
    placeholderData: keepPreviousData,
    enabled,
  })
}

/** One board column, page by page («Ver más»). */
export function useChangeColumn(windowId: number, status: ChangeStatus, filters: ChangeFilters) {
  const columnFilters = { ...filters, status, page: 1 }
  return useInfiniteQuery({
    queryKey: [...key, 'board', windowId, status, columnFilters],
    queryFn: async ({ pageParam }) =>
      (await api.get<ChangeList>(root, { params: changeQueryParams(windowId, { ...columnFilters, page: pageParam }, BOARD_PAGE_SIZE) })).data,
    initialPageParam: 1,
    getNextPageParam: (last) => nextBoardPage(last.page, last.page_size, last.total),
  })
}

export function usePendingChangeCount(windowId: number | undefined) {
  return useQuery({
    queryKey: [...key, 'pending-count', windowId],
    queryFn: async () => (await api.get<{ count: number }>(`${root}/pending-count`, { params: { window_id: windowId } })).data.count,
    enabled: windowId !== undefined,
    retry: false,
  })
}

export function useChange(changeId: number | null) {
  return useQuery({
    queryKey: [...key, 'detail', changeId],
    queryFn: async () => (await api.get<ChangeDetail>(`${root}/${changeId}`)).data,
    enabled: changeId !== null,
  })
}

export function useStaffChangeOptions(requestId: number) {
  return useQuery({
    queryKey: [...key, 'options', requestId],
    queryFn: async () => (await api.get<ChangeOptions>(`${root}/options`, { params: { request_id: requestId } })).data,
    gcTime: 0,
    retry: false,
  })
}

/** Also after a refusal: what changed meanwhile must show. */
function useChangeMutation<Variables>(run: (variables: Variables) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['reenrollment'] })
      void queryClient.invalidateQueries({ queryKey: ['financial-tickets'] })
    },
  })
}

export const useCreateStaffChange = () => useChangeMutation(async (body: ChangeBody & { request_id: number }) => (await api.post<ChangeRow>(root, body)).data)

export const useCompleteChange = () => useChangeMutation(async (id: number) => (await api.post(`${root}/${id}/complete`, { saads_done: true })).data)

export const useRejectChange = () => useChangeMutation(async ({ id, reason }: { id: number; reason: string }) => (await api.post(`${root}/${id}/reject`, { reason })).data)

export const useAssignChange = () => useChangeMutation(async ({ id, userId }: { id: number; userId: number | null }) =>
  (await api.put(`${root}/${id}/assignee`, { user_id: userId })).data)

export const useAddChangeNote = () => useChangeMutation(async ({ id, message }: { id: number; message: string }) =>
  (await api.post(`${root}/${id}/notes`, { message })).data)
