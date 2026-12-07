import { useMemo } from 'react'
import { useCurrentUser } from '../auth/useCurrentUser'
import { shown } from '../domain/rules'
import type { Api } from '../domain/types'
import { useApis, useDeps, useTeams } from './queries'

export interface AttentionItem { key: string; kind: 'Migration' | 'Draft'; title: string; meta: string; to: string }

/** Teams the signed-in user belongs to, and the APIs those teams own. */
export function useMyApis() {
  const me = useCurrentUser()
  const apis = useApis()
  const teams = useTeams()
  return useMemo(() => {
    const mine = teams.filter((t) => t.members.some((m) => (me.subject ? m.subject === me.subject : m.name === me.name)))
    const slugs = new Set(mine.map((t) => t.slug))
    return { teams: mine, owned: apis.filter((a) => slugs.has(a.owner)) }
  }, [me, apis, teams])
}

/** Work the platform derives for you that is not a notification: APIs you use that are going away, and your unpublished drafts. */
export function useAttention(): AttentionItem[] {
  const apis = useApis()
  const deps = useDeps()
  const { owned } = useMyApis()
  return useMemo(() => {
    const ownedSlugs = new Set(owned.map((a) => a.slug))
    const targets = new Map<string, Api>()
    deps.filter((d) => ownedSlugs.has(d.api)).forEach((d) => {
      const t = apis.find((a) => a.slug === d.target)
      if (t && !ownedSlugs.has(t.slug)) targets.set(t.slug, t)
    })
    const migrations = [...targets.values()].filter((t) => t.status === 'deprecated' || t.status === 'retired').map((t): AttentionItem => {
      const plan = t.versions.find((v) => v.sunset || v.successor)
      return {
        key: `mig-${t.slug}`, kind: 'Migration', title: `${t.name} is ${t.status}`, to: '/migrations',
        meta: [plan?.sunset && `Stops working ${plan.sunset}`, plan?.successor && `move to ${plan.successor}`].filter(Boolean).join(' · ') || 'Ask the owning team for a replacement',
      }
    })
    const drafts = owned.filter((a) => a.status === 'draft').map((a): AttentionItem => ({
      key: `draft-${a.slug}`, kind: 'Draft', title: `${a.name} is not published yet`, to: `/apis/${a.slug}/versions`,
      meta: `Draft ${shown(a).v} · other teams can’t find it yet`,
    }))
    return [...migrations, ...drafts]
  }, [apis, deps, owned])
}
