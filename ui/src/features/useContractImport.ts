import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useCurrentUser } from '../auth/useCurrentUser'
import { toast } from '../components/overlay'
import { useApis, useEnvs, useImportVersion, usePolicies, useSaveBinding, useTeams } from '../data/queries'
import { applyPolicy, baseUrlOf, parseSpec, secretRef, slugify } from '../domain/openapi'
import type { FindingRef } from '../domain/types'

export interface ImportResult { name: string; v: string; slug: string; owner: string; created: boolean; fs: [string, string][]; n: number; score: number }

/** Shared preflight and persistence for guided design and existing contracts. */
export function useContractImport(text: string, slugInput: string | null, ownerPick: string, fetched = '') {
  const apis = useApis()
  const policies = usePolicies()
  const run = useImportVersion()
  const envs = useEnvs()
  const saveBinding = useSaveBinding()
  const navigate = useNavigate()
  const [serverErr, setServerErr] = useState('')
  // The teams you can publish for: yours (all of them for a platform admin). The service enforces it too.
  const me = useCurrentUser()
  const teams = useTeams()
  const choices = useMemo(() => teams.filter((t) => !me.subject || me.admin || t.members.some((m) => m.subject === me.subject)), [teams, me.subject, me.admin])
  const owner = choices.some((t) => t.slug === ownerPick) ? ownerPick : (choices[0]?.slug ?? '')

  // Everything below is derived from the inputs, so there is nothing to keep in sync by hand.
  const st = useMemo(() => {
    const sp = parseSpec(text)
    const slug = slugInput ?? slugify(sp.title)
    const ex = apis.find((a) => a.slug === slug)
    const errs = [...sp.errors]
    if (text.trim() && sp.title && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) errs.push(['slug', 'Use lowercase letters, numbers and dashes.'])
    const dup = !!(ex && sp.version && ex.versions.some((x) => x.v === sp.version))
    if (dup) errs.push(['version', `${ex!.name} ${sp.version} already exists. Change info.version, for example to ${sp.version}.1.`])
    const { fs, score, threshold } = applyPolicy(sp, policies[ex ? ex.owner : owner], policies.default)
    if (threshold !== '' && score < Number(threshold)) errs.push(['policy', `Team policy blocks this import: score ${score} is below ${threshold}.`])
    return { sp, slug, ex, errs, dup, fs, score, empty: !text.trim() }
  }, [text, slugInput, owner, apis, policies])

  const noTeam = !st.ex && !owner
  const ok = !st.empty && !st.errs.length && !noTeam && !run.isPending
  // First environment gets the server URL and one secret reference per security scheme, so the console works right away.
  const autoBind = (slug: string, sp: ReturnType<typeof parseSpec>) => {
    const env = envs[0]?.name
    const url = baseUrlOf(sp.servers, fetched || undefined)
    if (!env || !url) return
    const creds = Object.fromEntries(sp.schemes.map((s) => [s, secretRef(slug, env, s)]))
    saveBinding.mutate({ slug, b: { name: env, url, creds } })
  }

  const submit = (onSuccess?: (result: ImportResult) => void) => {
    if (!ok) return
    setServerErr('')
    const { sp, slug, ex, fs, score } = st
    const ops = sp.ops.map((o) => ({ ...o, stream: false }))
    const fin: FindingRef[] = fs.map(([rule], i) => [rule, i % Math.max(1, ops.length)])
    run.mutate(
      { slug, owner: ex ? ex.owner : owner, name: sp.title!, desc: sp.desc || 'Imported contract.', v: sp.version!, auth: ['bearer'], ops, tags: sp.tags, fin, contract: text },
      {
        onError: (e) => setServerErr(e.message),
        onSuccess: () => {
          setServerErr('')
          if (!ex) autoBind(slug, sp)
          onSuccess?.({ name: sp.title!, v: sp.version!, slug, owner: ex ? ex.owner : owner, created: !ex, fs, n: ops.length, score })
          toast(ex ? 'New version imported as a draft' : 'API created as a draft')
          navigate(`/apis/${slug}/versions`)
        },
      },
    )
  }

  return { st, choices, owner, noTeam, ok, submit, pending: run.isPending, serverErr, setServerErr }
}
