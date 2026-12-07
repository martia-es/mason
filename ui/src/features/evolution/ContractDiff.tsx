import { useMemo, useState } from 'react'
import { Card, Chip, Empty, Select } from '../../components/ui'
import { repo } from '../../data/repository'
import { useVersionContract } from '../../data/queries'
import { diffLines, toHunks } from '../../domain/textDiff'
import type { Api } from '../../domain/types'

/** `git diff -U3` between the stored contracts of two versions, as canonical JSON. */
export function ContractDiff({ api, from: initialFrom, to, fixed }: { api: Api; from: string; to: string; /** The parent picks the versions: no picker here. */ fixed?: boolean }) {
  const [picked, setFrom] = useState(initialFrom)
  const from = fixed ? initialFrom : picked
  const base = from === to && !fixed ? initialFrom : from
  const versions = api.versions.map((x) => x.v).filter((v) => v !== to)
  const a = useVersionContract(api.slug, base)
  const b = useVersionContract(api.slug, to)
  const hunks = useMemo(() => (a.data !== undefined && b.data !== undefined ? toHunks(diffLines(a.data, b.data)) : undefined), [a.data, b.data])
  const stats = useMemo(() => {
    let add = 0, del = 0
    for (const h of hunks ?? []) for (const l of h.lines) { if (l.kind === 'add') add++; else if (l.kind === 'del') del++ }
    return { add, del }
  }, [hunks])

  const picker = (
    <span className="row" style={{ gap: 8 }}>
      <Select className="input mono" aria-label="Base version" value={base} onChange={(e) => setFrom(e.target.value)}>{versions.map((v) => <option key={v}>{v}</option>)}</Select>
      <span className="faint">→</span><span className="mono b">{to}</span>
    </span>
  )
  const body = !repo().versionContract ? <Empty>The text diff needs the catalog service. Run “make dev” instead of the mock.</Empty>
    : a.error || b.error ? <Empty>Could not load the contracts: {String((a.error ?? b.error)?.message ?? '')}</Empty>
      : !hunks ? <Empty>Loading contracts…</Empty>
        : !hunks.length ? <Empty>The two contracts are identical.</Empty>
          : (
            <div className="cdiff" role="table" aria-label={`Diff ${base} → ${to}`}>
              {hunks.map((h, i) => (
                <div key={i}>
                  <div className="cdiff-h">@@ -{h.aStart},{h.aLen} +{h.bStart},{h.bLen} @@</div>
                  {h.lines.map((l, j) => (
                    <div key={j} className={`cdiff-l ${l.kind}`}>
                      <span className="n">{l.kind !== 'add' ? l.a : ''}</span>
                      <span className="n">{l.kind !== 'del' ? l.b : ''}</span>
                      <span className="t">{l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '}{l.text}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )

  return (
    <Card title={<>Contract diff {hunks && hunks.length > 0 && <><Chip cls="tone-ok" mono>+{stats.add}</Chip><Chip cls="bad" mono>-{stats.del}</Chip></>}</>} action={fixed ? undefined : picker}>
      {body}
    </Card>
  )
}
