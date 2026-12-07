import { useSearchParams } from 'react-router-dom'
import Guided from '../features/builder/Guided'
import { Crumb } from '../layout/AppShell'

/** One workspace for designing or importing an API and saving its draft. */
export default function Create() {
  const [params] = useSearchParams()
  return (
    <>
      <Crumb items={[{ to: '/catalog', label: 'Catalog' }, { label: 'New Catalog' }]} />
      <div className="ph wide"><div className="t"><h1>New Catalog</h1><div className="muted">Design an API or bring an OpenAPI contract. Check the result and save a draft here.</div></div></div>
      <Guided initialSource={params.get('mode') === 'import' ? 'file' : 'design'} />
    </>
  )
}
