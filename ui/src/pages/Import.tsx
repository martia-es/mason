import { useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Card, Chip, Icon, Method, Score, Select, cx } from '../components/ui'
import { toast } from '../components/overlay'
import { useCurrentUser } from '../auth/useCurrentUser'
import { useApis, useEnvs, useFetchContract, useImportVersion, usePolicies, useSaveBinding, useTeams } from '../data/queries'
import { SAMPLE, applyPolicy, baseUrlOf, parseSpec, secretRef, slugify, upgradeTo31 } from '../domain/openapi'
import type { FindingRef } from '../domain/types'
import { Crumb } from '../layout/AppShell'
import { Button } from '@martia_es/react'
import { btnClass } from '../components/ui'

const fmtKB = (n: number) => (n < 1024 ? n + ' B' : (n / 1024).toFixed(1) + ' KB')
interface Done { name: string; v: string; slug: string; owner: string; created: boolean; fs: [string, string][]; n: number; score: number }

function Check({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return <div className="row" style={{ alignItems: 'flex-start' }}><span className={cx('ck', ok ? 'ok' : 'bad')}>{ok ? '✓' : '✕'}</span><span>{children}</span></div>
}

export default function Import({ embedded, initial }: { embedded?: boolean; initial?: string } = {}) {
  const apis = useApis()
  const policies = usePolicies()
  const run = useImportVersion()
  const envs = useEnvs()
  const saveBinding = useSaveBinding()
  const fetchUrl = useFetchContract()
  const [url, setUrl] = useState('')
  const [fetchErr, setFetchErr] = useState('')
  const [fetched, setFetched] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const fromBuilder = initial
  const [src, setSrc] = useState<'file' | 'paste' | 'url'>(fromBuilder ? 'paste' : 'file')
  const [text, setText] = useState(fromBuilder ?? '')
  const [file, setFile] = useState('')
  const [slugInput, setSlugInput] = useState<string | null>(null)
  const [ownerPick, setOwnerPick] = useState('')
  const [drag, setDrag] = useState(false)
  const [done, setDone] = useState<Done | null>(null)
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
  const ok = !done && !st.empty && !st.errs.length && !noTeam
  const loadFile = (f?: File) => {
    if (!f) return
    if (f.size > 2e6) return toast('That file is over 2 MB')
    f.text().then((t) => { setText(t); setFile(f.name); setSlugInput(null); setDone(null) })
  }
  const loadUrl = () => {
    const u = url.trim()
    if (!u) return
    setFetchErr(''); setFetched('')
    fetchUrl.mutate(u, {
      onError: (e) => setFetchErr(e.message),
      onSuccess: (r) => { setText(r.text); setFile(''); setSlugInput(null); setDone(null); setServerErr(''); setFetched(r.sourceUrl) },
    })
  }
  const reset = () => { setUrl(''); setFetchErr(''); setFetched(''); setText(''); setFile(''); setSlugInput(null); setDone(null); setServerErr('') }

  // First environment gets the server URL and one secret reference per security scheme, so the console works right away.
  const autoBind = (slug: string, sp: ReturnType<typeof parseSpec>) => {
    const env = envs[0]?.name
    const url = baseUrlOf(sp.servers, fetched || undefined)
    if (!env || !url) return
    const creds = Object.fromEntries(sp.schemes.map((s) => [s, secretRef(slug, env, s)]))
    saveBinding.mutate({ slug, b: { name: env, url, creds } })
  }

  const doImport = () => {
    if (!ok) return
    const { sp, slug, ex, fs, score } = st
    const ops = sp.ops.map((o) => ({ ...o, stream: false }))
    const fin: FindingRef[] = fs.map(([rule], i) => [rule, i % Math.max(1, ops.length)])
    run.mutate(
      { slug, owner: ex ? ex.owner : owner, name: sp.title!, desc: sp.desc || 'Imported contract.', v: sp.version!, auth: ['bearer'], ops, tags: sp.tags, fin, contract: text },
      { onError: (e) => setServerErr(e.message), onSuccess: () => { setServerErr(''); if (!ex) autoBind(slug, sp)
        ; setDone({ name: sp.title!, v: sp.version!, slug, owner: ex ? ex.owner : owner, created: !ex, fs, n: ops.length, score }); toast(ex ? 'New version imported as a draft' : 'API imported as a draft'); navigate(`/apis/${slug}/versions`) } },
    )
  }

  const hint = done ? 'It can’t change later.' : st.ex ? `Already exists: this adds a version to ${st.ex.name}.` : 'Lowercase letters, numbers and dashes. It can’t change later.'
  const why = done ? 'Imported. Use “Import another” for the next one.' : st.empty ? 'Add a contract to start.' : st.errs.length ? 'Fix the problems on the right, then it updates.' : noTeam ? 'Pick an owner team to continue.' : 'Valid. Ready to import.'
  const { sp } = st

  const preview = done ? (
    <>
      <div className="banner ok">{Icon.info()}<div className="stack" style={{ gap: 2 }}><b>Imported as a draft.</b><span>{done.name} {done.v} was {done.created ? 'created' : 'added as a new version'}. Nothing is visible to consumers until you publish it.</span></div></div>
      <Card title="What happened" action={<span className="faint small" style={{ fontWeight: 500 }}>all or nothing</span>}>
        <div className="b stack" style={{ gap: 10 }}>
          <div className="row"><span className="ck ok">✓</span>Valid OpenAPI 3.1 with {done.n} operations</div>
          <div className="row"><span className="ck ok">✓</span>{done.created ? <>API <span className="mono">{done.slug}</span> created, owned by <span className="mono">{done.owner}</span></> : <>API <span className="mono">{done.slug}</span> already existed</>}</div>
          <div className="row"><span className="ck ok">✓</span>Version <span className="mono">{done.v}</span> saved as a draft, score <Score n={done.score} /></div>
          <p className="help">If a step fails nothing is saved, so you never end up with an API that has no versions.</p>
        </div>
      </Card>
      {done.fs.length > 0 && (
        <Card title="Design findings" count={done.fs.length} className="findings">
          {done.fs.map((f, i) => <div key={i} className="tr" style={{ gridTemplateColumns: '150px minmax(0,1fr)' }}><Chip cls="bad" mono>{f[0]}</Chip><span>{f[1]}</span></div>)}
          <div className="pad faint small" style={{ borderTop: '1px solid var(--line)' }}>The selected team’s policy decides whether this score blocks the import.</div>
        </Card>
      )}
      <div className="row"><Link className={btnClass('primary', null)} to={`/apis/${done.slug}/versions`}>Review and publish</Link><Link className={btnClass('outline', null)} to={`/apis/${done.slug}/try`}>Open endpoints</Link><Button variant="ghost" onClick={reset}>Import another</Button></div>
    </>
  ) : st.empty ? (
    <Card title="What Mason does"><div className="b"><ol className="steps">
      <li><b>Validates</b><span>The contract must be valid OpenAPI 3.1, in YAML or JSON.</span></li>
      <li><b>Scores the design</b><span>Six configurable rules apply with the selected team’s policy.</span></li>
      <li><b>Saves a draft</b><span>The API and its version are created together, or not at all. Nobody sees it until you publish.</span></li>
    </ol></div></Card>
  ) : (
    <>
      {serverErr && (
        <div className="banner bad">{Icon.info()}<div className="stack" style={{ gap: 6 }}><b>The service refused this contract. Nothing was created.</b><span>{serverErr}</span></div></div>
      )}
      {st.errs.length > 0 && (
        <div className="banner bad">{Icon.info()}<div className="stack" style={{ gap: 6 }}>
          <b>{st.errs.length} {st.errs.length === 1 ? 'problem' : 'problems'} to fix. Nothing will be created.</b>
          {st.errs.map((e, i) => <span key={i}><span className="mono">{e[0]}</span> · {e[1]}</span>)}
          {st.errs.some((e) => e[0] === 'openapi') && st.sp.ver && (
            <div className="row"><Button variant="danger" size="sm" onClick={() => { setText(upgradeTo31(text)); setDone(null) }}>Convert to 3.1</Button><span className="help">Only changes the version number. Syntax specific to 3.0, like nullable, may still need fixing.</span></div>
          )}
        </div></div>
      )}
      <Card title="Checks" action={!st.errs.length && <Score n={st.score} />}>
        <div className="b stack" style={{ gap: 10 }}>
          <Check ok={!sp.errors.some((e) => e[0] === 'openapi')}>{sp.ver ? <>OpenAPI <span className="mono">{sp.ver}</span></> : 'OpenAPI version missing'}</Check>
          <Check ok={!!sp.title && !!sp.version}>{sp.title ? <>{sp.title} <span className="mono">{sp.version || '?'}</span></> : 'info.title and info.version'}</Check>
          <Check ok={!!sp.hasPaths && sp.ops.length > 0}>{sp.ops.length} {sp.ops.length === 1 ? 'operation' : 'operations'} found</Check>
          {sp.title && (
            <Check ok={!st.errs.some((e) => e[0] === 'slug' || e[0] === 'version')}>
              {st.dup ? <>Version <span className="mono">{sp.version}</span> already exists in <b>{st.ex!.name}</b></> : st.ex ? <>New version of <b>{st.ex.name}</b></> : <>New API <span className="mono">{st.slug || '—'}</span></>}
            </Check>
          )}
          {sp.tags.length > 0 && <div className="row wrap" style={{ gap: 6, marginTop: 2 }}><span className="help">Tags</span>{sp.tags.map((t) => <Chip key={t}>{t}</Chip>)}</div>}
        </div>
      </Card>
      {sp.ops.length > 0 && (
        <Card title="Operations" count={sp.ops.length}>
          <div className="oplist">{sp.ops.map((o, i) => (
            <div key={i} className="tr" style={{ gridTemplateColumns: '64px minmax(0,1fr) minmax(0,1fr)' }}>
              <Method m={o.method} /><span className="mono ell">{o.path}</span><span className={cx('ell', !o.summary && 'faint')}>{o.summary || 'No summary'}</span>
            </div>
          ))}</div>
        </Card>
      )}
      {!st.errs.length && (
        <Card title="Design findings" count={st.fs.length || 'none'} className={st.fs.length ? 'findings' : undefined}>
          {st.fs.length ? st.fs.map((f, i) => <div key={i} className="tr" style={{ gridTemplateColumns: '150px minmax(0,1fr)' }}><Chip cls="bad" mono>{f[0]}</Chip><span>{f[1]}</span></div>) : <div className="pad muted">Nothing to review.</div>}
        </Card>
      )}
    </>
  )

  return (
    <>
      {!embedded && <Crumb items={[{ to: '/catalog', label: 'Catalog' }, { label: 'Import' }]} />}
      {!embedded && <div className="ph"><div className="t"><h1>Import an API</h1><div className="muted">Add an OpenAPI 3.1 contract. You see what Mason found before anything is saved.</div></div></div>}
      <div className="imp">
        <section className="card imp-form"><div className="b stack" style={{ gap: 26 }}>
          <div className="stack" style={{ gap: 10 }}>
            <div className="lbl">1 · Contract</div>
            <div className="stack" style={{ gap: 10 }}>
              <div className="seg" role="group" aria-label="Source">
                {([['file', 'Upload a file'], ['url', 'From URL'], ['paste', 'Paste text']] as const).map(([k, l]) => <button key={k} className={cx(src === k && 'on')} onClick={() => setSrc(k)}>{l}</button>)}
              </div>
              {src === 'url' ? (
                <>
                  <div className="row" style={{ gap: 8 }}>
                    <input className="input mono" style={{ flex: 1 }} type="url" value={url} placeholder="https://petstore3.swagger.io/api/v3/openapi.json" aria-label="Contract URL" autoComplete="off"
                      onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && loadUrl()} />
                    <Button variant="outline" disabled={!url.trim() || fetchUrl.isPending} onClick={loadUrl}>{fetchUrl.isPending ? 'Fetching…' : 'Fetch'}</Button>
                  </div>
                  <span className="help">A link to the openapi.json or .yaml, or to its docs page (/docs, /swagger-ui). Mason finds the contract and shows it below before saving anything.</span>
                  {fetchErr && <div className="banner bad">{Icon.info()}<span>{fetchErr}</span></div>}
                  {fetched && <div className="filec"><div className="stack" style={{ gap: 2, minWidth: 0 }}><b className="mono ell">{fetched}</b><span className="help">{fmtKB(text.length)} · {text.split('\n').length} lines</span></div></div>}
                </>
              ) : src === 'paste' ? (
                <>
                  <textarea className="input mono" rows={13} spellCheck={false} placeholder={'openapi: 3.1.0\ninfo:\n  title: …'} value={text} onChange={(e) => { setText(e.target.value); setDone(null); setServerErr('') }} />
                  <div className="row"><Button variant="ghost" size="sm" onClick={() => { setText(SAMPLE); setFile(''); setSlugInput(null); setDone(null) }}>Load a sample</Button><span className="sp" /><span className="help">YAML or JSON</span></div>
                </>
              ) : file ? (
                <div className="filec"><div className="stack" style={{ gap: 2, minWidth: 0 }}><b className="mono ell">{file}</b><span className="help">{fmtKB(text.length)} · {text.split('\n').length} lines</span></div><span className="sp" /><Button variant="ghost" size="sm" onClick={reset}>Remove</Button></div>
              ) : (
                <>
                  <label className={cx('dz', drag && 'over')} onDragOver={(e) => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); loadFile(e.dataTransfer.files[0]) }}>
                    {Icon.upload()}<b>Drop a contract here</b><span className="muted">or <u>browse</u> · .yaml, .yml or .json</span>
                    <input ref={fileInput} type="file" accept=".yaml,.yml,.json" hidden onChange={(e) => loadFile(e.target.files?.[0])} />
                  </label>
                  <div className="row"><Button variant="ghost" size="sm" onClick={() => { setText(SAMPLE); setSrc('paste'); setSlugInput(null); setDone(null) }}>Try a sample contract</Button></div>
                </>
              )}
            </div>
          </div>
          <div className="stack" style={{ gap: 14 }}>
            <div className="lbl">2 · Details</div>
            <label className="f">Slug<input className="input mono" value={st.slug} onChange={(e) => setSlugInput(e.target.value)} placeholder="shipping-labels" autoComplete="off" /><span className="help">{hint}</span></label>
            <label className="f">Owner team
              <Select className="input" aria-label="Owner team" disabled={!!st.ex || !choices.length} value={st.ex ? st.ex.owner : owner} onChange={(e) => setOwnerPick(e.target.value)}>
                {choices.map((t) => <option key={t.slug} value={t.slug}>{t.name} · {t.slug}</option>)}
              </Select>
              <span className="help">{st.ex && !done ? 'Kept from the existing API.' : noTeam ? <>You are not on any team yet. <Link to="/teams">Create one in Teams</Link>, or ask an owner to add you.</> : 'The team people ask when the docs are not enough.'}</span>
            </label>
          </div>
          <div className="row"><Button  disabled={!ok} onClick={doImport}>Import as draft</Button><span className="help">{why}</span></div>
        </div></section>
        <div className="stack" style={{ gap: 14, minWidth: 0 }}>{preview}</div>
      </div>
    </>
  )
}
