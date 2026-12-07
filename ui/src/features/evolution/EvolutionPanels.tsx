import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Card, Chip, Empty, Select } from '../../components/ui'
import { canEvolve, useDeployments, useDrafts, useEnvs, useOpenDraft, usePromote } from '../../data/queries'
import { compareVersions } from '../../domain/drafts'
import type { Api, DraftDetail, Version } from '../../domain/types'
import { Button } from '@martia_es/react'
import { btnClass } from '../../components/ui'

/** Opens an editable working copy of a published version, to evolve its contract. */
export function EditContractButton({ api, version }: { api: Api; version: Version }) {
  const open = useOpenDraft()
  const go = useNavigate()
  if (!canEvolve() || (version.status !== 'published' && version.status !== 'deprecated')) return null
  return (
    <Button variant="outline" size="sm" disabled={open.isPending}
      title="A version never changes: this opens a draft you can edit and publish as a new version"
      onClick={() => open.mutate({ slug: api.slug, base: version.v }, { onSuccess: (d) => go(`/apis/${api.slug}/drafts/${(d as DraftDetail).id}`) })}>
      Edit contract…
    </Button>
  )
}

/** Drafts someone started and has not published or discarded. */
export function DraftsCard({ api }: { api: Api }) {
  const q = useDrafts(api.slug)
  if (!canEvolve() || !q.data?.length) return null
  return (
    <Card title="Open drafts" count={q.data.length}>
      {q.data.map((d) => (
        <div key={d.id} className="tr" style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
          <span className="ell"><span className="mono b">from {d.base}</span> <span className="muted">· {d.author} · {new Date(d.updatedAt).toLocaleString()}</span></span>
          <Link className={btnClass('outline', 'sm')} to={`/apis/${api.slug}/drafts/${d.id}`}>Continue</Link>
        </div>
      ))}
    </Card>
  )
}

/** Which version each environment serves, and a way to change it within the environment's rules. */
export function DeploymentsCard({ api }: { api: Api }) {
  const envs = useEnvs()
  const current = useDeployments(api.slug)
  const promote = usePromote(api.slug)
  const [choice, setChoice] = useState<Record<string, string>>({})
  if (!canEvolve()) return null
  const versions = api.versions.filter((v) => v.status !== 'retired').map((v) => v.v).sort((a, b) => compareVersions(b, a))
  const inForce = (env: string) => current.data?.find((d) => d.env === env)?.version
  return (
    <Card title="In force per environment" count={envs.length}
      action={<span className="help">Mason records which contract each environment should serve. It doesn’t deploy code.</span>}>
      {envs.length && versions.length ? envs.map((e) => {
        const now = inForce(e.name)
        const pick = choice[e.name] ?? now ?? versions[0]
        return (
          <div key={e.name} className="tr" style={{ gridTemplateColumns: '130px 110px minmax(0,1fr) auto' }}>
            <b className="mono">{e.name}</b>
            <span className="mono">{now ?? <span className="faint">—</span>}</span>
            <span className="row wrap" style={{ gap: 6 }}>
              {e.requiresPublished && <Chip cls="c-grey" title="Only published or deprecated versions">published only</Chip>}
              {e.requiresDeployedIn && <Chip cls="c-grey" title={`A version must be deployed in ${e.requiresDeployedIn} first`}>after {e.requiresDeployedIn}</Chip>}
            </span>
            <span className="deploy-pick">
              <Select className="input mono" value={pick} aria-label={`Version for ${e.name}`} onChange={(ev) => setChoice({ ...choice, [e.name]: ev.target.value })}>
                {versions.map((v) => <option key={v}>{v}</option>)}
              </Select>
              <Button variant="outline" size="sm" disabled={promote.isPending || pick === now} onClick={() => promote.mutate({ env: e.name, version: pick })}>Deploy</Button>
            </span>
          </div>
        )
      }) : <Empty>Add an environment and a version to record what each one serves.</Empty>}
    </Card>
  )
}
