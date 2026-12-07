import { QueryClient, keepPreviousData, useMutation, useQuery, useQueryClient, useSuspenseQuery, type QueryKey } from '@tanstack/react-query'
import { repo } from './repository'
import { toast } from '../components/overlay'
import type { Api, Binding, DiscussionAudience, GlobalEnv, Status, VarRow } from '../domain/types'
import type { DeploymentsApi, DraftsApi, ExampleSetInput } from './repository'

export const qk = {
  apis: ['apis'], envs: ['envs'], bindings: ['bindings'], vars: ['vars'],
  trash: ['apis', 'trash'], teams: ['teams'], deps: ['deps'], audit: ['audit'], policies: ['policies'],
  notifications: ['notifications'],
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
  useRepoMutation((v: { slug: string; v: string; target: Status; meta?: { sunset: string; successor: string }; evidence?: import('./repository').TestEvidence }) => repo().advanceVersion(v.slug, v.v, v.target, v.meta, v.evidence), { invalidate: [qk.apis], success: 'Status updated' })
export const useImportVersion = () => useRepoMutation((i: Parameters<ReturnType<typeof repo>['importVersion']>[0]) => repo().importVersion(i), { invalidate: [qk.apis] })

export const useFetchContract = () => useMutation({ mutationFn: (url: string) => repo().fetchContract(url) })

export const useCreateEnv = () => useRepoMutation((e: GlobalEnv) => repo().createEnv(e), { invalidate: [qk.envs, qk.vars], success: 'Environment added' })
export const useUpdateEnv = () =>
  useRepoMutation((v: { name: string; patch: Partial<Pick<GlobalEnv, 'desc' | 'policy' | 'requiresPublished' | 'requiresDeployedIn' | 'allowsExampleSets'>> }) => repo().updateEnv(v.name, v.patch), {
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
export const useAddAudit = () => useRepoMutation((e: Parameters<ReturnType<typeof repo>['addAudit']>[0]) => repo().addAudit(e), { invalidate: [qk.audit] })

// ---- contract evolution (only with the catalog service: the mock has neither drafts nor deployments)

const need = <T,>(x: T | undefined, what: string): T => {
  if (!x) throw new Error(`${what} need the catalog service. Run “make dev” instead of the mock.`)
  return x
}
const drafts = (): DraftsApi => need(repo().drafts, 'Contract drafts')
const deployments = (): DeploymentsApi => need(repo().deployments, 'Deployments')

/** True when the backend can evolve contracts (false in the in-memory mock). */
export const canEvolve = () => Boolean(repo().drafts && repo().deployments)

export const qkDrafts = (slug: string) => ['drafts', slug] as const
export const qkDeployments = (slug: string) => ['deployments', slug] as const
export const qkDiscussions = (slug: string, audience: DiscussionAudience) => ['discussions', slug, audience] as const
export const qkConsumerTests = (slug: string) => ['consumer-tests', slug] as const
const consumerTests = () => {
  const api = repo().consumerTests
  if (!api) throw new Error('Consumer test cases need the catalog service. Run “make dev” instead of the mock.')
  return api
}
export const canManageConsumerTests = () => Boolean(repo().consumerTests)
export const useConsumerTests = (slug: string) => useQuery({
  queryKey: qkConsumerTests(slug), queryFn: () => consumerTests().list(slug), enabled: canManageConsumerTests(), staleTime: 0,
})
export const useSubmitConsumerTest = (slug: string) => useRepoMutation(
  (input: Parameters<NonNullable<ReturnType<typeof repo>['consumerTests']>['submit']>[1]) => consumerTests().submit(slug, input),
  { invalidate: [qkConsumerTests(slug)], success: 'Consumer test submitted for owner review' },
)
export const useApproveConsumerTest = (slug: string) => useRepoMutation(
  (id: string) => consumerTests().approve(slug, id), { invalidate: [qkConsumerTests(slug)], success: 'Consumer test approved' },
)
export const useDeleteConsumerTest = (slug: string) => useRepoMutation(
  (id: string) => consumerTests().remove(slug, id), { invalidate: [qkConsumerTests(slug)], success: 'Consumer test removed' },
)
export const qkExampleSets = (slug: string) => ['example-sets', slug] as const
/** Example data sets need the catalog service: the in-memory mock has none. */
export const canUseExampleSets = () => Boolean(repo().exampleSets)
const exampleSets = () => need(repo().exampleSets, 'Example data sets')
export const useExampleSets = (slug: string) => useQuery({
  queryKey: qkExampleSets(slug), queryFn: () => exampleSets().list(slug), enabled: canUseExampleSets() && !!slug,
})
export const useSaveExampleSet = (slug: string) => useRepoMutation(
  (v: { id?: string; input: ExampleSetInput }) => (v.id ? exampleSets().update(slug, v.id, v.input) : exampleSets().create(slug, v.input)),
  { invalidate: [qkExampleSets(slug)], success: 'Example data saved' },
)
export const useDeleteExampleSet = (slug: string) => useRepoMutation(
  (id: string) => exampleSets().remove(slug, id), { invalidate: [qkExampleSets(slug)], success: 'Example data removed' },
)
export const useDiscussions = (slug: string, audience: DiscussionAudience) =>
  useQuery({ queryKey: qkDiscussions(slug, audience), queryFn: () => repo().listDiscussions(slug, audience) })
export const useCreateDiscussion = (slug: string, audience: DiscussionAudience) =>
  useRepoMutation((v: { title: string; body: string }) => repo().createDiscussion(slug, audience, v.title, v.body), {
    invalidate: [qkDiscussions(slug, audience)], success: 'Question posted',
  })
export const useReplyDiscussion = (slug: string, audience: DiscussionAudience) =>
  useRepoMutation((v: { threadId: string; body: string }) => repo().replyDiscussion(slug, v.threadId, v.body), {
    invalidate: [qkDiscussions(slug, audience)], success: 'Reply posted',
  })
export const useNotifications = () => useQuery({
  queryKey: qk.notifications, queryFn: () => repo().listNotifications(),
  staleTime: 0, refetchInterval: 30_000, refetchOnWindowFocus: true,
})
export const useMarkNotificationRead = () => useRepoMutation(
  (id: string) => repo().markNotificationRead(id), { invalidate: [qk.notifications] },
)

export const useDrafts = (slug: string) =>
  useQuery({ queryKey: qkDrafts(slug), queryFn: () => drafts().list(slug), enabled: canEvolve(), staleTime: 0 })
export const useDeployments = (slug: string) =>
  useQuery({ queryKey: qkDeployments(slug), queryFn: () => deployments().current(slug), enabled: canEvolve(), staleTime: 0 })
export const useDraft = (slug: string, id: string) =>
  useQuery({ queryKey: ['draft', slug, id], queryFn: () => drafts().get(slug, id), enabled: canEvolve(), staleTime: Infinity })

export const useOpenDraft = () => useRepoMutation((v: { slug: string; base: string }) => drafts().open(v.slug, v.base))
/** No toast on error: while typing, an invalid contract is expected and shown next to the editor. */
export const useSaveDraft = (slug: string, id: string) => useMutation({ mutationFn: (text: string) => drafts().save(slug, id, text) })
export const useDiscardDraft = () =>
  useRepoMutation((v: { slug: string; id: string }) => drafts().discard(v.slug, v.id), { success: 'Draft discarded' })
export const usePublishDraft = () =>
  useRepoMutation((v: { slug: string; id: string; evidence?: import('./repository').TestEvidence }) => drafts().publish(v.slug, v.id, v.evidence), { invalidate: [qk.apis, qk.audit], success: 'Version published' })
export const usePromote = (slug: string) =>
  useRepoMutation((v: { env: string; version: string }) => deployments().promote(slug, v.env, v.version), { invalidate: [qkDeployments(slug), qk.audit], success: 'Deployment updated' })

// ---- guided designer (only with the catalog service: it generates the contract)

/** True when the backend can expand design patterns (false in the in-memory mock). */
export const canGuide = () => Boolean(repo().designer)

/** The contract for a pattern request; `undefined` request means the form is not ready yet. */
export const useGeneratedContract = (request: Record<string, unknown> | undefined) =>
  useQuery({
    queryKey: ['designer', request],
    queryFn: () => need(repo().designer, 'The guided designer').generate(request!),
    enabled: canGuide() && request !== undefined,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
  })

export const useGenerateContract = () =>
  useMutation({ mutationFn: (request: Record<string, unknown>) => need(repo().designer, 'The guided designer').generate(request) })

/** Semantic diff between two versions. Both are immutable once imported, so the result never goes stale. */
export const useVersionDiff = (slug: string, from: string, to: string) =>
  useQuery({ queryKey: ['diff', slug, from, to], queryFn: () => repo().versionDiff!(slug, from, to), enabled: !!repo().versionDiff && from !== to, staleTime: Infinity })

/** Published contracts are immutable; a draft's new hash gets a fresh cache entry. */
export const useVersionContract = (slug: string, v: string) => {
  const hash = useApi(slug)?.versions.find((version) => version.v === v)?.contractSha256
  return useQuery({ queryKey: ['contract', slug, v, hash], queryFn: () => repo().versionContract!(slug, v), enabled: !!repo().versionContract })
}
export const canEditDraftVersion = () => Boolean(repo().versionContract && repo().updateDraftVersion)
export const useUpdateDraftVersion = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { slug: string; version: string; text: string; expectedHash: string }) =>
      need(repo().updateDraftVersion, 'Draft editing')(input.slug, input.version, input.text, input.expectedHash),
    onSuccess: () => {
      toast('Draft saved')
      for (const key of [qk.apis, ['contract'], qk.audit]) void qc.invalidateQueries({ queryKey: key })
    },
  })
}
