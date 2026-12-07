import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { closeModal } from '../../components/overlay'
import { prefetchAll, queryClient } from '../../data/queries'
import { createMemoryRepository, setRepository, type DeploymentsApi, type DraftsApi } from '../../data/repository'
import type { DraftAnalysis, DraftDetail } from '../../domain/types'
import { routes } from '../../router'

const analysis = (over: Partial<DraftAnalysis> = {}): DraftAnalysis => ({
  errors: [], lintScore: 90, lint: [], breaking: 0, warnings: 0, changes: [], suggestedVersion: '2.4.1', modified: false, ...over,
})
const BREAKING = analysis({
  modified: true, breaking: 1, suggestedVersion: '3.0.0',
  changes: [{ rule: 'response-prop-removed', severity: 'breaking', location: 'GET /orders > response 200', message: "property 'total' removed" }],
})

function fakeBackend() {
  const text = JSON.stringify({
    openapi: '3.1.0', info: { title: 'Payments', version: '2.4.0' },
    paths: { '/orders': { get: { summary: 'List orders', responses: { '200': { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } } } } } },
    components: { schemas: { Order: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, total: { type: 'number' } } } } },
  }, null, 2)
  let current: DraftDetail = { id: 'd1', base: '2.4.0', author: 'me', updatedAt: '2026-11-29T10:00:00Z', text, contractSha256: 'a'.repeat(64), analysis: analysis() }
  const drafts = {
    list: vi.fn(async () => [{ id: current.id, base: current.base, author: current.author, updatedAt: current.updatedAt }]),
    open: vi.fn(async () => current),
    get: vi.fn(async () => current),
    save: vi.fn(async (_s: string, _id: string, t: string) => {
      const broken = t.includes('/nope')
      const docsOnly = t.includes('Docs only')
      current = { ...current, text: t, analysis: broken ? analysis({ errors: ['<root>: not an object'], lintScore: null, suggestedVersion: '2.4.1' }) : docsOnly ? analysis({ modified: true }) : BREAKING }
      return current
    }),
    discard: vi.fn(async () => {}),
    publish: vi.fn(async () => {}),
  } satisfies DraftsApi
  const inForce: Record<string, string> = { dev: '2.4.0' }
  const deployments = {
    current: vi.fn(async () => Object.entries(inForce).map(([env, version]) => ({ env, version, by: 'me', at: '2026-11-29T10:00:00Z' }))),
    promote: vi.fn(async (_s: string, env: string, version: string) => {
      if (env === 'prod') throw new Error("2.4.0 must be deployed in 'staging' before 'prod'")
      const changed = inForce[env] !== version
      inForce[env] = version
      return { changed }
    }),
  } satisfies DeploymentsApi
  return { drafts, deployments }
}

async function open(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  await prefetchAll()
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>)
  return router
}

let backend: ReturnType<typeof fakeBackend>
beforeEach(() => {
  closeModal()
  queryClient.clear()
  backend = fakeBackend()
  setRepository({ ...createMemoryRepository(), ...backend })
})

async function addEndpoint(user: ReturnType<typeof userEvent.setup>, path = '/extra') {
  await user.type(await screen.findByRole('textbox', { name: 'Path of the new endpoint' }), path)
  await user.click(screen.getByRole('button', { name: 'Add endpoint' }))
}

describe('evolving a contract', () => {
  it('is not offered when the backend cannot do it (the in-memory mock)', async () => {
    setRepository(createMemoryRepository())
    await open('/apis/payments/versions?v=2.4.0')
    await screen.findByRole('heading', { level: 2, name: '2.4.0' })
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
    expect(screen.queryByText('In force per environment')).toBeNull()
  })

  it('opens a draft from a published version and lands in the editor', async () => {
    const user = userEvent.setup()
    const router = await open('/apis/payments/versions?v=2.4.0')
    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/apis/payments/drafts/d1'))
    expect(backend.drafts.open).toHaveBeenCalledWith('payments', '2.4.0')
    expect(await screen.findByRole('heading', { name: 'Editing a contract' })).toBeInTheDocument()
    // editing takes the whole page: no section tabs
    expect(screen.queryByRole('navigation', { name: 'API sections' })).not.toBeInTheDocument()
  })

  it('does not offer to edit a version that is not published', async () => {
    await open('/apis/payments/versions?v=2.5.0') // a draft version
    await screen.findByRole('heading', { level: 2, name: '2.5.0' })
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
  })

  it('edits visually by default, endpoint by endpoint', async () => {
    const user = userEvent.setup()
    await open('/apis/payments/drafts/d1')
    expect(await screen.findByRole('button', { name: /GET\s*\/orders/ })).toHaveAttribute('aria-pressed', 'true')
    const summary = screen.getByDisplayValue('List orders')
    await user.clear(summary)
    await user.type(summary, 'All orders{Enter}')
    await waitFor(() => expect(backend.drafts.save).toHaveBeenCalledTimes(1), { timeout: 3000 })
    expect(JSON.parse(backend.drafts.save.mock.calls[0][2]).paths['/orders'].get.summary).toBe('All orders')
    expect(JSON.parse(backend.drafts.save.mock.calls[0][2]).components.schemas.Order.required).toEqual(['id']) // the rest is untouched
  })

  it('shows what Publish needs, and turns it on once info.version has a fitting number', async () => {
    const user = userEvent.setup()
    await open('/apis/payments/drafts/d1')
    expect(await screen.findByText('No edits yet: this is still exactly 2.4.0.')).toBeInTheDocument()
    expect(screen.getByText('Draft saved')).toBeInTheDocument()
    expect(screen.getByText('Valid OpenAPI 3.1')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled()
    const version = screen.getByLabelText('New version number')
    await user.clear(version)
    await user.type(version, '2.4.1{Enter}') // the service answers that these changes are breaking: a patch is not enough
    expect(await screen.findByText(/needs a new major version, 3.0.0 or higher/, undefined, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Publish 2.4.1' })).toBeDisabled()
    await user.clear(screen.getByLabelText('New version number'))
    await user.type(screen.getByLabelText('New version number'), '3.0.0{Enter}')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Publish 3.0.0' })).toBeEnabled(), { timeout: 3000 })
    expect(JSON.parse(backend.drafts.save.mock.calls.at(-1)![2]).info.version).toBe('3.0.0')
  })

  it('explains that documentation-only edits are invisible to clients', async () => {
    const user = userEvent.setup()
    await open('/apis/payments/drafts/d1')
    const summary = await screen.findByDisplayValue('List orders')
    await user.clear(summary)
    await user.type(summary, 'Docs only{Enter}')
    expect(await screen.findByText(/only touch documentation/, undefined, { timeout: 3000 })).toBeInTheDocument()
  })

  it('changes a response field, and says the schema is shared', async () => {
    const user = userEvent.setup()
    await open('/apis/payments/drafts/d1')
    expect(await screen.findByText(/Shared schema/)).toHaveTextContent('Order')
    await user.click(screen.getByRole('button', { name: 'Type of total' }))
    await user.click(screen.getByRole('option', { name: 'integer' }))
    await user.click(screen.getByLabelText('total is required'))
    await waitFor(() => expect(backend.drafts.save).toHaveBeenCalled(), { timeout: 3000 })
    const saved = JSON.parse(backend.drafts.save.mock.calls.at(-1)![2]).components.schemas.Order
    expect(saved).toMatchObject({ required: ['id', 'total'], properties: { total: { type: 'integer' } } })
  })

  it('adds an endpoint and removes one after confirming', async () => {
    const user = userEvent.setup()
    await open('/apis/payments/drafts/d1')
    await user.click(await screen.findByRole('button', { name: 'Method of the new endpoint' }))
    await user.click(screen.getByRole('option', { name: 'POST' }))
    await user.type(screen.getByLabelText('Path of the new endpoint'), '/refunds{Enter}')
    expect(await screen.findByRole('button', { name: /POST\s*\/refunds/ })).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(backend.drafts.save).toHaveBeenCalled(), { timeout: 3000 })
    expect(Object.keys(JSON.parse(backend.drafts.save.mock.calls.at(-1)![2]).paths)).toEqual(['/orders', '/refunds'])
    await user.click(screen.getByRole('button', { name: 'Remove endpoint' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(backend.drafts.save).toHaveBeenCalledTimes(2), { timeout: 3000 })
    expect(Object.keys(JSON.parse(backend.drafts.save.mock.calls.at(-1)![2]).paths)).toEqual(['/orders'])
  })

  it('marks the endpoints a change touches', async () => {
    const user = userEvent.setup()
    await open('/apis/payments/drafts/d1')
    await user.click(await screen.findByLabelText('total is required'))
    const row = await screen.findByRole('button', { name: /GET\s*\/orders/ })
    await waitFor(() => expect(within(row).getByTitle('Breaking changes in this endpoint')).toHaveTextContent('1'), { timeout: 3000 })
  })

  it('adds the endpoints of a pasted contract and saves them', async () => {
    const user = userEvent.setup()
    await open('/apis/payments/drafts/d1')
    await user.click(await screen.findByRole('radio', { name: 'Paste text' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'OpenAPI contract' }), { target: { value: 'openapi: 3.1.0\npaths:\n  /refunds:\n    get: {summary: List refunds}\n' } })
    await user.click(await screen.findByRole('button', { name: 'Add to draft' }))
    await waitFor(() => expect(backend.drafts.save).toHaveBeenCalled(), { timeout: 3000 })
    expect(Object.keys(JSON.parse(backend.drafts.save.mock.calls[0][2]).paths)).toEqual(['/orders', '/refunds'])
  })

  it('saves what you type after a pause and shows what it does to clients', async () => {
    const user = userEvent.setup()
    await open('/apis/payments/drafts/d1')
    expect(await screen.findByText(/No change against 2.4.0/)).toBeInTheDocument()
    await addEndpoint(user)
    await waitFor(() => expect(backend.drafts.save).toHaveBeenCalledTimes(1), { timeout: 3000 })
    expect(backend.drafts.save.mock.calls[0][2]).toMatch(/^\{/)
    expect(await screen.findByText("property 'total' removed")).toBeInTheDocument()
    expect(screen.getByText('1 breaking')).toBeInTheDocument()
    expect(screen.getByText('All changes saved')).toBeInTheDocument()
  })

  it('shows contract errors instead of changes, and blocks publishing', async () => {
    const user = userEvent.setup()
    await open('/apis/payments/drafts/d1')
    await addEndpoint(user, '/nope')
    expect(await screen.findByText(/Not a valid OpenAPI 3.1 document yet/, undefined, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getByText('Fix the errors to see what changes.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Publish/ })).toBeDisabled()
  })

  it('will not publish the version it was based on, and offers the version the changes call for', async () => {
    const user = userEvent.setup()
    await open('/apis/payments/drafts/d1')
    expect(await screen.findByRole('button', { name: /^Publish/ })).toBeDisabled() // info.version is still 2.4.0
    await addEndpoint(user) // the service now reports a breaking change
    await screen.findByText("property 'total' removed", undefined, { timeout: 3000 })
    expect(screen.getByText(/already exists and can’t be replaced/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Use 3.0.0' }))
    await waitFor(() => expect(backend.drafts.save).toHaveBeenCalledTimes(2), { timeout: 3000 })
    expect(JSON.parse(backend.drafts.save.mock.calls[1][2]).info.version).toBe('3.0.0')
  })

  it('publishes after confirming, then goes to the new version', async () => {
    const user = userEvent.setup()
    const router = await open('/apis/payments/drafts/d1')
    await addEndpoint(user)
    await screen.findByText("property 'total' removed", undefined, { timeout: 3000 })
    await user.click(screen.getByRole('button', { name: 'Use 3.0.0' }))
    const publish = await screen.findByRole('button', { name: 'Publish 3.0.0' }, { timeout: 3000 })
    await waitFor(() => expect(publish).toBeEnabled(), { timeout: 3000 })
    fireEvent.change(screen.getByRole('textbox', { name: /Successful CI report/ }), { target: { value: JSON.stringify({
      contract_sha256: 'a'.repeat(64), covered_operations: ['GET /orders'], owner_tests_total: 1, owner_tests_passed: 1,
    }) } })
    await user.click(publish)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/1 breaking change/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Publish 3.0.0' }))
    await waitFor(() => expect(backend.drafts.publish).toHaveBeenCalledWith('payments', 'd1', expect.objectContaining({ contract_sha256: 'a'.repeat(64) })))
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/apis/payments/versions?v=3.0.0'))
  })

  it('lists open drafts on the Versions tab so work in progress is not lost', async () => {
    await open('/apis/payments/versions?v=2.4.0')
    expect(await screen.findByText('Open drafts')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', '/apis/payments/drafts/d1')
  })
})

describe('what each environment serves', () => {
  it('shows the version in force and deploys another one', async () => {
    const user = userEvent.setup()
    await open('/apis/payments/versions?v=2.4.0')
    const card = (await screen.findByText('In force per environment')).closest('.card') as HTMLElement
    const dev = within(card).getByText('dev').closest('.tr') as HTMLElement
    expect(within(dev).getByText('2.4.0', { selector: 'span.mono' })).toBeInTheDocument()
    expect(within(dev).getByRole('button', { name: 'Deploy' })).toBeDisabled() // already in force
    const staging = within(card).getByText('staging').closest('.tr') as HTMLElement
    await user.click(within(staging).getByRole('button', { name: 'Deploy' }))
    await waitFor(() => expect(backend.deployments.promote).toHaveBeenCalledWith('payments', 'staging', '2.5.0'))
  })

  it('reports the environment’s rule when it refuses a version', async () => {
    const user = userEvent.setup()
    await open('/apis/payments/versions?v=2.4.0')
    const card = (await screen.findByText('In force per environment')).closest('.card') as HTMLElement
    const prod = within(card).getByText('prod').closest('.tr') as HTMLElement
    await user.click(within(prod).getByRole('button', { name: 'Deploy' }))
    expect(await screen.findByText(/must be deployed in 'staging' before 'prod'/)).toBeInTheDocument()
  })
})

describe('editing an unpublished API', () => {
  async function editableBackend() {
    const memory = createMemoryRepository()
    const original = (await memory.listApis())[0]
    let api = { ...original, status: 'draft' as const, versions: [{ ...original.versions[0], v: '1.0.0', status: 'draft' as const, contractSha256: 'a'.repeat(64) }] }
    let text = JSON.stringify({ openapi: '3.1.0', info: { title: api.name, version: '1.0.0' }, paths: { '/payments': { get: { summary: 'List payments', responses: { '200': { description: 'OK' } } } } } })
    const update = vi.fn(async (_slug: string, _version: string, contract: string, _hash: string) => {
      text = contract
      api = { ...api, versions: [{ ...api.versions[0], contractSha256: 'b'.repeat(64) }] }
    })
    const versionContract = vi.fn(async () => text)
    setRepository({ ...memory, listApis: async () => [api], versionContract, updateDraftVersion: update })
    return { api, update, versionContract }
  }

  async function setSummary(user: ReturnType<typeof userEvent.setup>, value: string) {
    const input = await screen.findByRole('textbox', { name: 'Summary' })
    await user.clear(input)
    await user.type(input, value)
    await user.tab()
  }

  it('offers one Edit action in the header and saves the same version without publishing', async () => {
    const backend = await editableBackend()
    const user = userEvent.setup()
    const router = await open(`/apis/${backend.api.slug}`)
    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/apis/${backend.api.slug}/versions/1.0.0/edit`))
    await setSummary(user, 'All bank payments')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/apis/${backend.api.slug}`))
    expect(backend.update).toHaveBeenCalledWith(backend.api.slug, '1.0.0', expect.stringContaining('All bank payments'), 'a'.repeat(64))
    expect(screen.getByText('This API is a draft.')).toBeInTheDocument()
    // Reopening fetches the new hash's contract, rather than a cached version of the old draft.
    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    expect(await screen.findByDisplayValue('All bank payments')).toBeInTheDocument()
    expect(backend.versionContract.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('adds a guided resource to the draft without touching what exists', async () => {
    const backend = await editableBackend()
    const user = userEvent.setup()
    await open(`/apis/${backend.api.slug}/versions/1.0.0/edit`)
    await user.click(await screen.findByRole('button', { name: 'Add resource' }))
    await user.click(screen.getByRole('button', { name: 'Add to draft' }))
    expect(screen.getByRole('region', { name: 'New resource' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled()
  })

  it('keeps unsaved text when the service rejects a conflicting save', async () => {
    const backend = await editableBackend()
    backend.update.mockRejectedValueOnce(new Error('The draft changed. Reload before saving'))
    const user = userEvent.setup()
    await open(`/apis/${backend.api.slug}/versions/1.0.0/edit`)
    await setSummary(user, 'Unsaved changes')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    await screen.findByText('The draft was not saved.')
    expect(screen.getByDisplayValue('Unsaved changes')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled()
  })
})
