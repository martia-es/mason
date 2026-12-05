import { Method } from '../../components/ui'
import EnvManager from '../environments/EnvManager'
import { type Draft, type Hit } from './model'
import { OperationDocs } from './OperationDocs'

export function DocsPanel({ h, onClose }: { h: Hit; draft: Draft; setDraft: (d: Draft) => void; onClose: () => void }) {
  return (
    <>
      <div className="dx-h"><Method m={h.o.method} /><span className="mono ell grow" title={h.o.path}>{h.o.path}</span><button className="btn ghost sm" aria-label="Close documentation" onClick={onClose}>Close ✕</button></div>
      <div className="dx"><OperationDocs a={h.a} o={h.o} /></div>
    </>
  )
}

export function EnvPanel({ h, sel, onSel, onClose }: { h: Hit; sel: string; onSel: (n: string) => void; onClose: () => void }) {
  return (
    <>
      <div className="dx-h"><b>Environments</b><span className="faint ell">{h.a.name}</span><span className="sp" /><button className="btn ghost sm" onClick={onClose}>Close</button></div>
      <div className="dx"><EnvManager api={h.a} sel={sel} onSel={onSel} compact /></div>
    </>
  )
}
