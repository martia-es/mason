import { QueryClient, keepPreviousData, useMutation, useQuery, useQueryClient, useSuspenseQuery, type QueryKey } from '@tanstack/react-query'
import { repo } from './repository'
import { toast } from '../components/overlay'
import type { Api, Binding, GlobalEnv, PolicyState, Status, VarRow } from '../domain/types'

export const qk = {
  apis: ['apis'], envs: ['envs'], bindings: ['bindings'], vars: ['vars'],
  trash: ['apis', 'trash'], teams: ['teams'], deps: ['deps'], audit: ['audit'], policies: ['policies'],
} as const

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  mutationCache: undefined,
})

/** Warm every query so screens render instantly and never flash empty. */
export function prefetchAll() {
  const r = repo()
  return Promise.all([
    queryClient.prefetchQuery({ queryKey: qk.apis, queryFn: () => r.listApis() }),
    queryClient.prefetchQuery({ queryKey: qk.envs, queryFn: () => r.listEnvs() }),
    queryClient.prefetchQuery({ queryKey: qk.bindings, queryFn: () => r.listBindings() }),
    queryClient.prefetchQuery({ queryKey: qk.vars, queryFn: () => r.listVars() }),
    queryClient.prefetchQuery({ queryKey: qk.teams, queryFn: () => r.listTeams() }),
    queryClient.prefetchQuery({ queryKey: qk.deps, queryFn: () => r.listDeps() }),
    queryClient.prefetchQuery({ queryKey: qk.audit, queryFn: () => r.listAudit() }),
    queryClient.prefetchQuery({ queryKey: qk.policies, queryFn: () => r.listPolicies() }),
  ])
}

export const useApis = () => useSuspenseQuery({ queryKey: qk.apis, queryFn: () => repo().listApis() }).data
export const useDeletedApis = () => useSuspenseQuery({ queryKey: qk.trash, queryFn: () => repo().listDeletedApis() }).data
export const useApi = (slug?: string): Api | undefined => useApis().find((a) => a.slug === slug)
export const useEnvs = () => useSuspenseQuery({ queryKey: qk.envs, queryFn: () => repo().listEnvs() }).data
export const useAllBindings = () => useSuspenseQuery({ queryKey: qk.bindings, queryFn: () => repo().listBindings() }).data
export const useBindings = (slug: string): Binding[] => useAllBindings()[slug] ?? []
export const useAllVars = () => useSuspenseQuery({ queryKey: qk.vars, queryFn: () => repo().listVars() }).data
export const useVars = (scope: string): VarRow[] => useAllVars()[scope] ?? []
export const useTeams = () => useSuspenseQuery({ queryKey: qk.teams, queryFn: () => repo().listTeams() }).data
/** People who can be added to a team. Not prefetched: it is only needed when the dialog opens. */
export const useUsers = (query: string) =>
  useQuery({ queryKey: ['users', query], queryFn: () => repo().listUsers(query), placeholderData: keepPreviousData })
export const useDeps = () => useSuspenseQuery({ queryKey: qk.deps, queryFn: () => repo().listDeps() }).data
export const useAudit = () => useSuspenseQuery({ queryKey: qk.audit, queryFn: () => repo().listAudit() }).data
export const usePolicies = () => useSuspenseQuery({ queryKey: qk.policies, queryFn: () => repo().listPolicies() }).data

interface MutationOptions<V> {
  invalidate?: readonly QueryKey[]
  /** Applies the change to the cache immediately; the server answer confirms it. */
  optimistic?: { key: QueryKey; apply: (old: any, v: V) => any }[]
  success?: string
}

/** One mutation shape for the whole app: optimistic patch, rollback on error, refetch to confirm. */
export function useRepoMutation<V>(fn: (v: V) => Promise<unknown>, o: MutationOptions<V> = {}) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onMutate: async (v: V) => {
      const snapshots: [QueryKey, unknown][] = []
      for (const { key, apply } of o.optimistic ?? []) {
        await qc.cancelQueries({ queryKey: key })
        snapshots.push([key, qc.getQueryData(key)])
        qc.setQueryData(key, (old: unknown) => (old === undefined ? old : apply(structuredClone(old), v)))
      }
      return { snapshots }
    },
    onError: (e, _v, ctx) => {
      ctx?.snapshots.forEach(([k, d]) => qc.setQueryData(k, d))
      toast(e instanceof Error ? e.message : 'Something went wrong')
    },
    onSuccess: () => { if (o.success) toast(o.success) },
    onSettled: () => {
      const keys = new Set<QueryKey>([...(o.invalidate ?? []), ...(o.optimistic ?? []).map((x) => x.key)])
      keys.forEach((k) => qc.invalidateQueries({ queryKey: k }))
    },
  })
}

type Vars = Record<string, VarRow[]>

export const useUpdateApi = () =>
  useRepoMutation((v: { slug: string; patch: Parameters<ReturnType<typeof repo>['updateApi']>[1] }) => repo().updateApi(v.slug, v.patch), {
    invalidate: [qk.apis], success: 'API details saved',
    optimistic: [{ key: qk.apis, apply: (l: Api[], v) => l.map((a) => (a.slug === v.slug ? { ...a, ...v.patch } : a)) }],
  })
export const useDeleteApi = () => useRepoMutation((slug: string) => repo().deleteApi(slug), { invalidate: [qk.apis, qk.audit, qk.deps], success: 'API moved to the trash' })
export const useRestoreApi = () => useRepoMutation((slug: string) => repo().restoreApi(slug), { invalidate: [qk.apis, qk.audit, qk.deps], success: 'API restored' })
export const useAdvanceApi = () => useRepoMutation((v: { slug: string; target: Status }) => repo().advanceApi(v.slug, v.target), { invalidate: [qk.apis], success: 'Status updated' })
export const useAdvanceVersion = () =>
  useRepoMutation((v: { slug: string; v: string; target: Status; meta?: { sunset: string; successor: string } }) => repo().advanceVersion(v.slug, v.v, v.target, v.meta), { invalidate: [qk.apis], success: 'Status updated' })
export const useImportVersion = () => useRepoMutation((i: Parameters<ReturnType<typeof repo>['importVersion']>[0]) => repo().importVersion(i), { invalidate: [qk.apis] })

export const useFetchContract = () => useMutation({ mutationFn: (url: string) => repo().fetchContract(url) })

export const useCreateEnv = () => useRepoMutation((e: GlobalEnv) => repo().createEnv(e), { invalidate: [qk.envs, qk.vars], success: 'Environment added' })
export const useUpdateEnv = () =>
  useRepoMutation((v: { name: string; patch: Partial<Pick<GlobalEnv, 'desc' | 'policy'>> }) => repo().updateEnv(v.name, v.patch), {
    optimistic: [{ key: qk.envs, apply: (l: GlobalEnv[], v) => l.map((e) => (e.name === v.name ? { ...e, ...v.patch } : e)) }],
  })
export const useDeleteEnv = () => useRepoMutation((name: string) => repo().deleteEnv(name), { invalidate: [qk.envs, qk.vars], success: 'Environment deleted' })

export const useSaveBinding = () => useRepoMutation((v: { slug: string; b: Binding }) => repo().saveBinding(v.slug, v.b), { invalidate: [qk.bindings], success: 'Saved' })
export const useRemoveBinding = () =>
  useRepoMutation((v: { slug: string; name: string }) => repo().removeBinding(v.slug, v.name), {
    success: 'Removed from this API',
    optimistic: [{ key: qk.bindings, apply: (m: Record<string, Binding[]>, v) => ({ ...m, [v.slug]: (m[v.slug] ?? []).filter((b) => b.name !== v.name) }) }],
  })

export const useAddVar = () =>
  useRepoMutation((v: { scope: string; key: string; secret: boolean; env?: string; value?: string }) => repo().addVar(v.scope, v.key, v.secret, v.env, v.value), { invalidate: [qk.vars] })
export const useSetVar = () =>
  useRepoMutation((v: { scope: string; key: string; env: string; value: string }) => repo().setVar(v.scope, v.key, v.env, v.value), {
    optimistic: [{ key: qk.vars, apply: (m: Vars, v) => ({ ...m, [v.scope]: (m[v.scope] ?? []).map((r) => (r.key === v.key ? { ...r, vals: { ...r.vals, [v.env]: v.value } } : r)) }) }],
  })
export const useRemoveVar = () =>
  useRepoMutation((v: { scope: string; key: string }) => repo().removeVar(v.scope, v.key), {
    success: 'Deleted from every environment',
    optimistic: [{ key: qk.vars, apply: (m: Vars, v) => ({ ...m, [v.scope]: (m[v.scope] ?? []).filter((r) => r.key !== v.key) }) }],
  })

export const useCreateTeam = () => useRepoMutation((v: { slug: string; name: string }) => repo().createTeam(v.slug, v.name), { invalidate: [qk.teams], success: 'Team created' })
export const useAddMember = () => useRepoMutation((v: { team: string; name: string; role: 'owner' | 'member' }) => repo().addMember(v.team, v.name, v.role), { invalidate: [qk.teams], success: 'Team member added' })
export const useRemoveMember = () => useRepoMutation((v: { team: string; index: number }) => repo().removeMember(v.team, v.index), { invalidate: [qk.teams], success: 'Team member removed' })
export const useAddDep = () => useRepoMutation((d: { api: string; target: string; note: string }) => repo().addDep(d), { invalidate: [qk.deps], success: 'Dependency added' })
export const useRemoveDep = () => useRepoMutation((v: { api: string; target: string }) => repo().removeDep(v.api, v.target), { invalidate: [qk.deps], success: 'Dependency removed' })
export const useSavePolicy = () => useRepoMutation((v: { scope: string; p: PolicyState }) => repo().savePolicy(v.scope, v.p), { invalidate: [qk.policies], success: 'Policy saved to the local mock' })
export const useAddAudit = () => useRepoMutation((e: Parameters<ReturnType<typeof repo>['addAudit']>[0]) => repo().addAudit(e), { invalidate: [qk.audit] })
