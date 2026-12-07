import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import Guided from '../features/builder/Guided'
import Import from './Import'
import { Crumb } from '../layout/AppShell'
import { Button } from '@martia_es/react'

/**
 * One flow: design the API (or bring an existing contract) and then review it before saving.
 * The designer stays mounted while reviewing, so "Back to design" keeps everything you entered.
 */
export default function Create() {
  const [params] = useSearchParams()
  const [step, setStep] = useState<'design' | 'review'>(params.get('mode') === 'import' ? 'review' : 'design')
  const [handoff, setHandoff] = useState<string | undefined>()
  const review = (contract?: string) => { setHandoff(contract); setStep('review') }

  return (
    <>
      <Crumb items={[{ to: '/catalog', label: 'Catalog' }, { label: 'New Catalog' }]} />
      <div className="ph wide"><div className="t"><h1>New Catalog</h1><div className="muted">Design it here or bring an OpenAPI contract. You review the result before anything is saved.</div></div></div>
      <div className="stack" style={{ gap: 18, display: step === 'design' ? undefined : 'none' }}>
        <div className="bld-import-cta">
          <span><b>Already have an OpenAPI contract?</b> <span className="help">Upload a file, paste it or fetch it from a URL, and go straight to the review.</span></span>
          <Button type="button" variant="outline" size="sm" onClick={() => review()}>Import a contract</Button>
        </div>
        <Guided onReview={review} />
      </div>
      {step === 'review' && (
        <div className="stack" style={{ gap: 14 }}>
          <div><Button type="button" variant="ghost" size="sm" onClick={() => setStep('design')}>← Back to design</Button></div>
          <Import key={handoff ?? 'blank'} embedded initial={handoff} />
        </div>
      )}
    </>
  )
}
