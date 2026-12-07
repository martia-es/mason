import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Banner, Button, Card, Dropzone, Field, Input, Textarea } from '@martia_es/react'
import { useFetchContract } from '../../data/queries'
import { parseDoc, stringify, type Doc } from '../../domain/contractEdit'
import { importOperations } from '../../domain/importOperations'
import type { ContractChange } from '../../domain/types'
import ContractPreview from '../builder/ContractPreview'
import { VisualEditor } from './VisualEditor'

export type EditMode = 'visual' | 'file' | 'url' | 'paste'
export const EDIT_MODES: { value: EditMode; label: string }[] = [
  { value: 'visual', label: 'Visual' }, { value: 'file', label: 'Upload a file' }, { value: 'url', label: 'From URL' },
  { value: 'paste', label: 'Paste text' },
]

/** Same split as "New API": what you change on the left, the resulting contract on the right. */
function Split({ openapi, children }: { openapi: string; children: ReactNode }) {
  return (
    <div className="bld-layout editsplit">
      <div className="stack bld-builder" style={{ gap: 14 }}>{children}</div>
      <aside className="stack bld-preview" aria-label="Result" style={{ gap: 14 }}><ContractPreview openapi={openapi} /></aside>
    </div>
  )
}

/** The body of both contract editors: edit by hand or bring endpoints from another contract. */
export function ContractWorkspace({ text, mode, changes, onChange, onMode }: {
  text: string; mode: EditMode; changes: ContractChange[]; onChange: (text: string) => void; onMode: (mode: EditMode) => void
}) {
  const doc = parseDoc(text)
  if (!doc) return <Split openapi={text}><Banner tone="err">This contract can’t be read as OpenAPI.</Banner></Split>
  if (mode === 'visual') return <Split openapi={text}><VisualEditor doc={doc} changes={changes} onChange={(next) => onChange(stringify(next))} /></Split>
  return <ImportEndpoints key={mode} source={mode} doc={doc} onAdd={(next) => { onChange(stringify(next)); onMode('visual') }} />
}

function ImportEndpoints({ source, doc, onAdd }: { source: 'file' | 'url' | 'paste'; doc: Doc; onAdd: (next: Doc) => void }) {
  const [incoming, setIncoming] = useState('')
  const [fileName, setFileName] = useState<string>()
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  const fetchUrl = useFetchContract()
  const request = useRef(0)
  const load = (next: string) => { setIncoming(next); setError('') }

  const loadFile = async (file?: File) => {
    if (!file) return
    const n = ++request.current
    load('')
    setFileName(file.name)
    if (file.size > 2e6) return setError('That file is over 2 MB. Choose a smaller contract.')
    try {
      const content = await file.text()
      if (n === request.current) load(content)
    } catch { if (n === request.current) setError('Could not read this file. Choose it again.') }
  }
  const loadUrl = () => {
    if (!url.trim() || fetchUrl.isPending) return
    const n = ++request.current
    load('')
    fetchUrl.mutate(url.trim(), {
      onSuccess: (result) => { if (n === request.current) load(result.text) },
      onError: (e) => { if (n === request.current) setError(e.message) },
    })
  }

  const result = useMemo(() => {
    if (!incoming.trim()) return undefined
    try { return { ...importOperations(doc, incoming), error: '' } }
    catch (e) { return { error: e instanceof Error ? e.message : 'Could not import this contract.', doc, added: [], skipped: [] } }
  }, [doc, incoming])
  const problem = error || result?.error

  return (
    <Split openapi={stringify(result && !problem ? result.doc : doc)}>
        <Card>
          <div className="stack" style={{ gap: 14 }}>
            {source === 'file' && <Dropzone title="Drop a contract here" hint="OpenAPI 3 · YAML or JSON · up to 2 MB" accept=".yaml,.yml,.json" fileName={fileName} onFiles={(files) => { void loadFile(files[0]) }} />}
            {source === 'url' && <>
              <Field label="Contract URL" help="Link to an OpenAPI contract or its documentation page.">
                <Input type="url" value={url} placeholder="https://example.com/openapi.json" autoComplete="off" onChange={(e) => { setUrl(e.target.value); request.current++; load('') }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); loadUrl() } }} />
              </Field>
              <div><Button variant="outline" disabled={!url.trim() || fetchUrl.isPending} onClick={loadUrl}>{fetchUrl.isPending ? 'Fetching…' : 'Fetch'}</Button></div>
            </>}
            {source === 'paste' && <Field label="OpenAPI contract" help="Paste an OpenAPI 3 contract in YAML or JSON.">
              <Textarea className="martia-mono" rows={14} spellCheck={false} placeholder={'openapi: 3.1.0\npaths:\n  …'} value={incoming} onChange={(e) => load(e.target.value)} />
            </Field>}
          </div>
        </Card>
        {problem && <Banner tone="err">{problem}</Banner>}
        {result && !problem && <>
          <Banner tone={result.added.length ? 'info' : 'warn'} title={result.added.length ? `${result.added.length} new ${result.added.length === 1 ? 'endpoint' : 'endpoints'}` : 'No new endpoints.'}>
            {result.added.map((key) => <div key={key} className="martia-mono">{key}</div>)}
            {result.skipped.length > 0 && <p>Already in the draft, left as they are: {result.skipped.join(', ')}</p>}
          </Banner>
          {result.added.length > 0 && <div><Button onClick={() => onAdd(result.doc)}>Add to draft</Button></div>}
        </>}
    </Split>
  )
}
