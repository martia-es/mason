import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import { createMemoryRepository, setRepository } from '../../data/repository'
import { prefetchAll, queryClient } from '../../data/queries'
import type { PolicyState } from '../../domain/types'
import Create from '../../pages/Create'

const generated = (resource = 'payments', errors = true) => JSON.stringify({
  openapi: '3.1.0', info: { title: 'Payments', version: '1.0.0' },
  paths: { [`/${resource}`]: { get: { summary: `List ${resource}`, responses: { '200': { description: 'OK' }, ...(errors ? { '400': { description: 'Bad request' } } : {}) } } } },
})

let memory: ReturnType<typeof createMemoryRepository>
let generate: ReturnType<typeof vi.fn<(request: Record<string, unknown>) => Promise<string>>>
let save: ReturnType<typeof vi.fn<ReturnType<typeof createMemoryRepository>['importVersion']>>
beforeEach(() => {
  queryClient.clear()
  memory = createMemoryRepository()
  generate = vi.fn(async (request) => generated(String(request.resource)))
  save = vi.fn(memory.importVersion)
  setRepository({ ...memory, designer: { generate }, importVersion: save,
    listTeams: async () => [{ slug: 'sales', name: 'Sales', members: [] }, { slug: 'platform', name: 'Platform', members: [] }],
  })
})

async function open() {
  const router = createMemoryRouter([
    { path: '/new', element: <Create /> },
    { path: '/apis/:slug/versions', element: <div>Saved draft</div> },
  ], { initialEntries: ['/new'] })
  await prefetchAll()
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>)
  fireEvent.change(screen.getByPlaceholderText('Shipping Labels'), { target: { value: 'Payments' } })
  fireEvent.change(screen.getByPlaceholderText('Products'), { target: { value: 'payments' } })
  await waitFor(() => expect(generate).toHaveBeenCalled())
  return router
}

it('creates directly from the designer with the chosen slug and team', async () => {
  const user = userEvent.setup()
  const router = await open()
  expect(screen.getByLabelText(/^Slug/)).toHaveValue('payments')
  fireEvent.change(screen.getByLabelText(/^Slug/), { target: { value: 'bank-payments' } })
  await user.click(screen.getByRole('button', { name: 'Owner team' }))
  await user.click(screen.getByRole('option', { name: 'Platform · platform' }))
  const create = screen.getByRole('button', { name: 'Create draft' })
  await waitFor(() => expect(create).toBeEnabled())
  expect(screen.getByRole('radio', { name: 'Design' })).toHaveAttribute('aria-checked', 'true')
  expect(screen.queryByText('Design findings')).not.toBeInTheDocument()
  await user.click(create)
  await waitFor(() => expect(router.state.location.pathname).toBe('/apis/bank-payments/versions'))
  expect(save).toHaveBeenCalledTimes(1)
  expect(save.mock.calls[0][0]).toMatchObject({ slug: 'bank-payments', owner: 'platform', v: '1.0.0' })
  expect((await memory.listApis()).find((a) => a.slug === 'bank-payments')?.versions[0].status).toBe('draft')
})

it('blocks duplicate versions and allows choosing a new slug', async () => {
  const existing = (await memory.listApis()).find((a) => a.slug === 'payments')!
  setRepository({ ...memory, designer: { generate }, importVersion: save, listApis: async () => [{ ...existing, versions: [{ ...existing.versions[0], v: '1.0.0' }] }] })
  await open()
  await screen.findAllByText(/Payments 1.0.0 already exists/)
  expect(screen.getByRole('button', { name: 'Create draft' })).toBeDisabled()
  fireEvent.change(screen.getByLabelText(/^Slug/), { target: { value: 'new-payments' } })
  await waitFor(() => expect(screen.getByRole('button', { name: 'Create draft' })).toBeEnabled())
})

it('blocks creation when there is no owner team', async () => {
  setRepository({ ...memory, designer: { generate }, importVersion: save, listApis: async () => [], listTeams: async () => [] })
  await open()
  expect(screen.getByText(/You are not on any team yet/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Create draft' })).toBeDisabled()
  expect(save).not.toHaveBeenCalled()
})

it('applies the selected team policy and shows findings beside the design', async () => {
  const policy: PolicyState = { threshold: '100', rules: { 'error-responses': { enabled: true, severity: 'error' } } }
  generate.mockImplementation(async () => generated('payments', false))
  setRepository({ ...memory, designer: { generate }, importVersion: save, listApis: async () => [],
    listTeams: async () => [{ slug: 'sales', name: 'Sales', members: [] }],
    listPolicies: async () => ({ default: { threshold: '', rules: {} }, sales: policy }),
  })
  await open()
  await screen.findAllByText(/Team policy blocks this import/)
  expect(screen.getByText('Design findings')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Create draft' })).toBeDisabled()
  expect(save).not.toHaveBeenCalled()
})

it('keeps the design after a service rejection and disables repeat submission while saving', async () => {
  let reject!: (e: Error) => void
  save.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
  await open()
  fireEvent.change(screen.getByLabelText(/^Slug/), { target: { value: 'bank-payments' } })
  await waitFor(() => expect(screen.getByRole('button', { name: 'Create draft' })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: 'Create draft' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Creating…' })).toBeDisabled())
  reject(new Error('Contract rejected by team policy'))
  await screen.findByText(/Contract rejected by team policy/)
  expect(screen.getByPlaceholderText('Products')).toHaveValue('payments')
  expect(screen.getByLabelText(/^Slug/)).toHaveValue('bank-payments')
  expect(screen.getByRole('button', { name: 'Create draft' })).toBeEnabled()
  expect(save).toHaveBeenCalledTimes(1)
})

it('cannot save a previous contract while resource changes are being generated', async () => {
  await open()
  fireEvent.change(screen.getByLabelText(/^Slug/), { target: { value: 'bank-payments' } })
  await waitFor(() => expect(screen.getByRole('button', { name: 'Create draft' })).toBeEnabled())
  let resolve!: (text: string) => void
  generate.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
  fireEvent.change(screen.getByPlaceholderText('Products'), { target: { value: 'transfers' } })
  expect(screen.getByRole('button', { name: 'Create draft' })).toBeDisabled()
  await waitFor(() => expect(generate).toHaveBeenCalledTimes(2))
  expect(screen.getByRole('button', { name: 'Create draft' })).toBeDisabled()
  resolve(generated('transfers'))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Create draft' })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: 'Create draft' }))
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
  expect(JSON.parse(save.mock.calls[0][0].contract).paths).toHaveProperty('/transfers')
})


it('imports pasted JSON through the same details, preview and save action', async () => {
  const user = userEvent.setup()
  const router = await open()
  await user.click(screen.getByRole('radio', { name: 'Paste text' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'OpenAPI contract' }), { target: { value: generated('pets') } })
  expect(screen.getByLabelText('API name')).toHaveValue('Payments')
  expect(screen.getByLabelText('API name')).toHaveAttribute('readonly')
  expect(screen.getByText('/pets')).toBeInTheDocument()
  expect(screen.queryByText('Back to design')).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Slug'), { target: { value: 'imported-pets' } })
  await user.click(screen.getByRole('button', { name: 'Create draft' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/apis/imported-pets/versions'))
  expect(save.mock.calls[0][0]).toMatchObject({ slug: 'imported-pets', owner: 'sales', contract: generated('pets') })
})

it('keeps design inputs, chosen owner and pasted text when switching sources', async () => {
  const user = userEvent.setup()
  await open()
  fireEvent.change(screen.getByLabelText('Slug'), { target: { value: 'new-payments' } })
  await user.click(screen.getByRole('button', { name: 'Owner team' }))
  await user.click(screen.getByRole('option', { name: 'Platform · platform' }))
  await user.click(screen.getByRole('radio', { name: 'Paste text' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'OpenAPI contract' }), { target: { value: generated('pets') } })
  await user.click(screen.getByRole('radio', { name: 'Design' }))
  expect(screen.getByPlaceholderText('Products')).toHaveValue('payments')
  expect(screen.getByRole('button', { name: 'Owner team' })).toHaveTextContent('Platform')
  await user.click(screen.getByRole('radio', { name: 'Paste text' }))
  expect(screen.getByRole('textbox', { name: 'OpenAPI contract' })).toHaveValue(generated('pets'))
})

it('loads a file into the shared preview and removes it without a second screen', async () => {
  const user = userEvent.setup()
  await open()
  await user.click(screen.getByRole('radio', { name: 'Upload a file' }))
  const file = new File([generated('pets')], 'pets.json', { type: 'application/json' })
  // jsdom does not implement File.text; simulate the browser's file read.
  Object.defineProperty(file, 'text', { value: async () => generated('pets') })
  await user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, file)
  await screen.findByText('/pets')
  fireEvent.change(screen.getByLabelText('Slug'), { target: { value: 'uploaded-pets' } })
  expect(screen.getByRole('button', { name: 'Create draft' })).toBeEnabled()
  await user.click(screen.getByRole('button', { name: 'Remove file' }))
  expect(screen.getByRole('button', { name: 'Create draft' })).toBeDisabled()
  expect(screen.queryByText('/pets')).not.toBeInTheDocument()
})

it('ignores a URL response after its source URL has been edited', async () => {
  let finish!: (value: { text: string; sourceUrl: string }) => void
  setRepository({ ...memory, designer: { generate }, importVersion: save,
    fetchContract: () => new Promise((resolve) => { finish = resolve }),
  })
  const user = userEvent.setup()
  await open()
  await user.click(screen.getByRole('radio', { name: 'From URL' }))
  fireEvent.change(screen.getByLabelText('Contract URL'), { target: { value: 'https://old.example/openapi.json' } })
  await user.click(screen.getByRole('button', { name: 'Fetch' }))
  fireEvent.change(screen.getByLabelText('Contract URL'), { target: { value: 'https://new.example/openapi.json' } })
  finish({ text: generated('stale'), sourceUrl: 'https://old.example/openapi.json' })
  await waitFor(() => expect(screen.getByRole('button', { name: 'Fetch' })).toBeEnabled())
  expect(screen.queryByText('/stale')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Create draft' })).toBeDisabled()
})

it('accepts YAML and documents it like JSON', async () => {
  const user = userEvent.setup()
  await open()
  await user.click(screen.getByRole('radio', { name: 'Paste text' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'OpenAPI contract' }), { target: { value: 'openapi: 3.1.0\ninfo:\n  title: Pets\n  version: 1.0.0\npaths:\n  /pets:\n    get:\n      summary: List pets\n      responses:\n        "200": {description: OK}\n' } })
  expect(screen.getByRole('button', { name: 'Create draft' })).toBeEnabled()
  await user.click(screen.getByRole('radio', { name: 'Documentation' }))
  expect(screen.getByText('List pets', { selector: '.sw-sum' })).toBeInTheDocument()
})
