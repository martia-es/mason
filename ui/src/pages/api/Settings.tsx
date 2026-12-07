import { useState } from 'react'
import { Link, useNavigate, useOutletContext } from 'react-router-dom'
import { Card } from '../../components/ui'
import { ModalActions, closeModal, openModal, toast } from '../../components/overlay'
import { useDeleteApi, useUpdateApi } from '../../data/queries'
import type { Api } from '../../domain/types'
import { urlOk } from '../../lib/html'
import { MarkdownEditor } from '../../components/MarkdownEditor'
import { Button } from '@martia_es/react'
import { btnClass } from '../../components/ui'

function DeleteDialog({ a }: { a: Api }) {
  const del = useDeleteApi()
  const navigate = useNavigate()
  const go = () => del.mutate(a.slug, { onSuccess: () => { closeModal(); navigate('/catalog') }, onError: (e) => { closeModal(); toast(e.message) } })
  return (
    <>
      <p>“{a.name}” and its {a.versions.length} {a.versions.length === 1 ? 'version' : 'versions'} will disappear from the catalog, search and the test console.</p>
      <p className="help">Nothing is destroyed: you can restore it from <b>Catalog → Deleted</b>. The action is recorded in the audit log, and the slug <span className="mono">{a.slug}</span> stays reserved.</p>
      <ModalActions><Button variant="ghost" onClick={closeModal}>Cancel</Button><Button  onClick={go} disabled={del.isPending}>Delete API</Button></ModalActions>
    </>
  )
}

export default function Settings() {
  const a = useOutletContext<Api>()
  const update = useUpdateApi()
  const navigate = useNavigate()
  const [name, setName] = useState(a.name)
  const [desc, setDesc] = useState(a.desc)
  const [tags, setTags] = useState(a.tags.join(', '))
  const [repo, setRepo] = useState(a.repoUrl)

  const save = () => {
    if (!name.trim()) return toast('API name is required')
    if (repo.trim() && !urlOk(repo.trim())) return toast('Repository URL must be an absolute http(s) URL')
    update.mutate({ slug: a.slug, patch: { name: name.trim(), desc: desc.trim(), repoUrl: repo.trim(), tags: [...new Set(tags.split(',').map((t) => t.trim()).filter(Boolean))] } })
    navigate(`/apis/${a.slug}`)
  }

  return (
    <>
    <Card title="API details">
      <div className="b stack" style={{ gap: 16, maxWidth: 720 }}>
        <label className="f">Name<input className="input" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <div className="f"><span>Description</span><MarkdownEditor value={desc} onChange={setDesc} label="Description" rows={12} placeholder="What this API does, who it is for, useful links…" hint="Markdown supported: headings, **bold**, *italic*, `code`, lists and [links](https://…)" /></div>
        <label className="f">Tags<input className="input" value={tags} onChange={(e) => setTags(e.target.value)} /><span className="help">Separate tags with commas.</span></label>
        <label className="f">Repository URL<input className="input mono" value={repo} onChange={(e) => setRepo(e.target.value)} /><span className="help">Optional source repository for this API.</span></label>
        <div className="row"><Button  onClick={save}>Save details</Button><Link className={btnClass('outline', null)} to={`/apis/${a.slug}`}>Cancel</Link></div>
      </div>
    </Card>
    <Card title="Delete this API">
      <div className="b stack" style={{ gap: 12, maxWidth: 720 }}>
        {a.status === 'published'
          ? <span className="help">A published API has consumers. Deprecate it first, then it can be deleted.</span>
          : <span className="help">Moves the API and its versions to the trash. You can restore it later; it stays in the audit log.</span>}
        <div className="row"><Button variant="outline" disabled={a.status === 'published'} onClick={() => openModal(<DeleteDialog a={a} />)}>Delete API…</Button></div>
      </div>
    </Card>
    </>
  )
}
