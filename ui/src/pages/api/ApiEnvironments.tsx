import { Link, useOutletContext, useSearchParams } from 'react-router-dom'
import { Banner } from '../../components/ui'
import EnvManager from '../../features/environments/EnvManager'
import type { Api } from '../../domain/types'

export default function ApiEnvironments() {
  const a = useOutletContext<Api>()
  const [params, setParams] = useSearchParams()
  return (
    <>
      <Banner>
        <b>Environments are shared across Mason.</b> Pick one and set the base URL and credential references this API uses there. New environments are added on the{' '}
        <Link className="b" to="/environments" style={{ textDecoration: 'underline' }}>Environments</Link> page. When it’s ready,{' '}
        <Link className="b" to={`/apis/${a.slug}/try`} style={{ textDecoration: 'underline' }}>open Try API →</Link> to send a request. Mason never stores a secret: it keeps a reference such as{' '}
        <span className="mono">env://MASON_SECRET_PAYMENTS_DEV_TOKEN</span> and the server reads the value only when a request is sent.
      </Banner>
      <EnvManager api={a} sel={params.get('env') ?? ''} onSel={(n) => setParams({ env: n }, { replace: true })} />
    </>
  )
}
