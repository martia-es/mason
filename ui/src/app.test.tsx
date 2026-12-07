import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMemoryRepository, setRepository } from './data/repository'
import { prefetchAll, queryClient } from './data/queries'
import { closeModal } from './components/overlay'
import { routes } from './router'
import { useSession } from './features/console/session'

async function open(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  await prefetchAll()
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>)
  return router
}

beforeEach(() => {
  queryClient.clear()
  setRepository(createMemoryRepository())
  useSession.setState({ left: 24, scenario: 'ok', side: 'docs', lang: 'curl', envByApi: {} })
})

describe('one layout for every tab of an API', () => {
  const tabs = ['/apis/payments', '/apis/payments/versions', '/apis/payments/dependencies', '/apis/payments/environments', '/apis/payments/settings']

  for (const path of tabs) {
    it(`${path}: same header, Catalog highlighted, same tabs`, async () => {
      await open(path)
      const heading = await screen.findByRole('heading', { level: 1, name: 'Payments' })
      expect(heading).toBeInTheDocument()
      const nav = screen.getByRole('navigation', { name: 'API sections' })
      expect(within(nav).getAllByRole('link').map((a) => a.textContent?.replace(/[\d/]+$/, ''))).toEqual(['Overview', 'Endpoints', 'Versions', 'Community', 'Settings'])
      expect(document.querySelector('.martia-nav__item[aria-current="page"] .martia-nav__label')?.textContent).toBe('Catalog')
      expect(document.querySelector('.crumb')?.textContent).toMatch(/^Catalog\/Payments\//)
    })
  }

  it('shows an unknown API as not found instead of crashing', async () => {
    await open('/apis/nope')
    expect(await screen.findByText(/No API found/)).toBeInTheDocument()
  })
})

describe('environments', () => {
  it('a variable created in one environment exists, empty, in all the others', async () => {
    const user = userEvent.setup()
    await open('/environments?env=prod')
    await screen.findByRole('heading', { name: 'Environments' })
    await user.click(screen.getByRole('button', { name: '+ Add variable' }))
    await user.type(await screen.findByPlaceholderText('TENANT_ID'), 'feature_flag')
    await user.type(screen.getByLabelText(/Value in/), 'on')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(screen.getByLabelText('FEATURE_FLAG in prod')).toHaveValue('on'))
    await user.click(screen.getByRole('button', { name: 'Compare environments' }))
    expect(await screen.findByLabelText('FEATURE_FLAG in dev')).toHaveValue('')
    expect(screen.getByLabelText('FEATURE_FLAG in staging')).toHaveValue('')
  })

  it('refuses a secret that is not a reference', async () => {
    const user = userEvent.setup()
    await open('/apis/payments/environments')
    const cell = await screen.findByLabelText('WEBHOOK_SIGNING_KEY in staging')
    await user.type(cell, 'sk_live_123')
    await user.tab()
    expect(cell).toHaveClass('bad')
    expect(await screen.findByText(/must be a reference/)).toBeInTheDocument()
  })
})

describe('test console', () => {
  it('asks before sending to an environment protected with confirmation', async () => {
    const user = userEvent.setup()
    await open('/apis/payments/try')
    await screen.findByLabelText('Environment')
    await user.click(screen.getByRole('button', { name: 'Environment' }))
    await user.click(screen.getByRole('option', { name: 'prod' }))
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByRole('heading', { name: 'Send to prod?' })).toBeInTheDocument()
  })

  it('blocks writes on a read-only environment and still sends reads', async () => {
    const user = userEvent.setup()
    await open('/environments?env=dev')
    await screen.findByRole('heading', { name: 'Environments' })
    await user.click(screen.getByRole('button', { name: /Read-only/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: /Read-only/ })).toHaveStyle({ background: 'var(--accent-soft)' }))

    const router = await open('/apis/payments/try?sel=payments:1')
    expect(router.state.location.pathname).toBe('/apis/payments/try')
    await user.click(screen.getAllByRole('button', { name: 'Send' })[0])
    expect(await screen.findByText(/is read-only in the console/)).toBeInTheDocument()
  })
})

describe('import from a URL', () => {
  it('loads the fetched contract into the normal preview, ready to import', async () => {
    const user = userEvent.setup()
    const repo = createMemoryRepository()
    const contract = JSON.stringify({ openapi: '3.1.0', info: { title: 'Pets', version: '1.0.0' }, paths: { '/pets': { get: { summary: 'List pets' } } } })
    setRepository({ ...repo, fetchContract: async (url) => ({ sourceUrl: url.replace('/docs', '/openapi.json'), text: contract }) })
    await open('/new')
    await user.click(await screen.findByRole('button', { name: 'Import a contract' }))
    await user.click(await screen.findByRole('button', { name: 'From URL' }))
    const fetchBtn = screen.getByRole('button', { name: 'Fetch' })
    expect(fetchBtn).toBeDisabled()
    await user.type(screen.getByLabelText('Contract URL'), 'https://x.io/docs')
    await user.click(fetchBtn)
    expect(await screen.findByText('https://x.io/openapi.json')).toBeInTheDocument()
    expect(await screen.findByText('List pets')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Import as draft' })).toBeEnabled()
  })

  it('shows the service error and keeps nothing loaded', async () => {
    const user = userEvent.setup()
    await open('/new')
    await user.click(await screen.findByRole('button', { name: 'Import a contract' }))
    await user.click(await screen.findByRole('button', { name: 'From URL' }))
    await user.type(screen.getByLabelText('Contract URL'), 'https://x.io/docs')
    await user.click(screen.getByRole('button', { name: 'Fetch' }))
    expect(await screen.findByText(/needs the catalog service/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Import as draft' })).toBeDisabled()
  })
})

describe('new API: one design mode', () => {
  it('designs without mode tabs, and keeps requests and models in the same editor', async () => {
    const user = userEvent.setup()
    await open('/new')
    // No mode tabs: the designer is the page, and importing is one button away.
    expect(screen.queryByRole('group', { name: 'How to create it' })).not.toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Import a contract' })).toBeInTheDocument()

    await user.type(screen.getByPlaceholderText('Shipping Labels'), 'Labels')
    await user.click(screen.getAllByRole('button', { name: '+ New request' })[0])
    await user.clear(screen.getByLabelText('Path'))
    await user.type(screen.getByLabelText('Path'), '/labels')
    await user.type(screen.getByLabelText('Summary'), 'Labels')
    await user.click(screen.getByRole('button', { name: 'responses' }))
    const example = screen.getByPlaceholderText(/lbl_123/)
    await user.click(example)
    await user.paste('{"id": "lbl_1", "weight": 1.5}')
    await user.click(screen.getByRole('button', { name: /Use as 200 response/ }))

    // The inferred model shows up under Models and can be edited without leaving the page.
    const list = document.querySelector('.bld-list') as HTMLElement
    await user.click(within(list).getByRole('button', { name: /Labels200/ }))
    expect(screen.getByLabelText('Model name')).toHaveValue('Labels200')
    expect(screen.getAllByLabelText('Field name').map((i) => (i as HTMLInputElement).value)).toEqual(['id', 'weight'])

    // Back on the request, the response points at that model and can be switched with the select.
    await user.click(within(list).getByRole('button', { name: /\/labels/ }))
    await user.click(screen.getByRole('button', { name: 'responses' }))
    expect(screen.getByRole('button', { name: 'Response model' })).toHaveTextContent('Labels200')
    expect(screen.getByRole('button', { name: 'Review and import' })).toBeEnabled()
  })

  it('renaming a model updates the request that uses it', async () => {
    const user = userEvent.setup()
    await open('/new')
    await user.type(await screen.findByPlaceholderText('Shipping Labels'), 'L')
    await user.click(screen.getAllByRole('button', { name: '+ New request' })[0])
    await user.click(screen.getByRole('button', { name: '+ New model' }))
    const list = document.querySelector('.bld-list') as HTMLElement
    await user.click(within(list).getByRole('button', { name: /^GET/ }))
    await user.click(screen.getByRole('button', { name: 'body' }))
    await user.click(screen.getByRole('button', { name: 'Request body model' }))
    await user.click(screen.getByRole('option', { name: 'Model1' }))
    await user.click(within(list).getByRole('button', { name: /Model1/ }))
    const name = screen.getByLabelText('Model name')
    await user.clear(name)
    await user.type(name, 'Label')
    await user.click(within(list).getByRole('button', { name: /^GET/ }))
    await user.click(screen.getByRole('button', { name: 'body' }))
    expect(screen.getByRole('button', { name: 'Request body model' })).toHaveTextContent('Label')
  })
})


describe('add a team member', () => {
  afterEach(() => closeModal()) // the overlay store outlives a test

  it('picks a person from the list instead of typing an identifier, hiding people already on the team', async () => {
    const user = userEvent.setup()
    await open('/teams/team-payments')
    await user.click(await screen.findByRole('button', { name: 'Add member' }))
    const people = within(await screen.findByRole('listbox', { name: 'People' }))
    const names = (await people.findAllByRole('option')).map((o) => o.textContent ?? '')
    expect(names.some((n) => n.includes('Ana Ruiz'))).toBe(true)
    expect(names.some((n) => n.includes('Lena Fischer'))).toBe(false) // already a member
    const confirm = () => screen.getAllByRole('button', { name: /^Add / }).at(-1)!
    expect(confirm()).toBeDisabled() // nobody picked yet
    await user.type(screen.getByPlaceholderText('Search by name or email'), 'noah')
    await waitFor(() => expect(people.getAllByRole('option')).toHaveLength(1))
    await user.click(people.getByRole('option'))
    expect(confirm()).toHaveTextContent('Add Noah Brandt')
    await user.click(confirm())
    expect(await screen.findByText('Noah Brandt')).toBeInTheDocument()
  })

  it('says why the list is empty when nobody else has signed in yet', async () => {
    const user = userEvent.setup()
    const repo = createMemoryRepository()
    setRepository({ ...repo, listUsers: async () => [] })
    await open('/teams/team-payments')
    await user.click(await screen.findByRole('button', { name: 'Add member' }))
    expect(await screen.findByText(/People show up here after their first sign-in/)).toBeInTheDocument()
  })
})


describe('new API: owner team', () => {
  const contract = JSON.stringify({ openapi: '3.1.0', info: { title: 'Pets', version: '1.0.0' }, paths: { '/pets': { get: { summary: 'List pets' } } } })

  async function paste(user: ReturnType<typeof userEvent.setup>) {
    await open('/new')
    await user.click(await screen.findByRole('button', { name: 'Import a contract' }))
    await user.click(await screen.findByRole('button', { name: 'Paste text' }))
    await user.click(screen.getByPlaceholderText(/openapi: 3\.1\.0/))
    await user.paste(contract)
  }

  it('offers the real teams (not the ones of existing APIs) and imports for the first by default', async () => {
    const user = userEvent.setup()
    const repo = createMemoryRepository()
    const calls: string[] = []
    setRepository({
      ...repo,
      listApis: async () => [],
      listTeams: async () => [{ slug: 'sales', name: 'Sales', members: [] }],
      importVersion: async (i) => { calls.push(i.owner); return (await repo.listApis())[0] },
    })
    await paste(user)
    expect(await screen.findByRole('button', { name: 'Owner team' })).toHaveTextContent('Sales · sales')
    await user.click(screen.getByRole('button', { name: 'Import as draft' }))
    await waitFor(() => expect(calls).toEqual(['sales']))
  })

  it('says so and blocks the import when you are on no team', async () => {
    const user = userEvent.setup()
    setRepository({ ...createMemoryRepository(), listApis: async () => [], listTeams: async () => [] })
    await paste(user)
    expect(await screen.findByText(/You are not on any team yet/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Import as draft' })).toBeDisabled()
  })
})
