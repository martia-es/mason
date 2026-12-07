import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { createMemoryRepository, setRepository, type ConsumerTestCase, type ConsumerTestInput } from '../../data/repository'
import { prefetchAll, queryClient } from '../../data/queries'
import { routes } from '../../router'

async function open(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  await prefetchAll()
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>)
}

function withConsumerTests(initial: ConsumerTestCase[] = []) {
  const cases = [...initial]
  const submitted: ConsumerTestInput[] = []
  setRepository({
    ...createMemoryRepository(),
    consumerTests: {
      async list() { return [...cases] },
      async submit(_slug, input) {
        submitted.push(input)
        const row: ConsumerTestCase = { id: `case-${cases.length + 1}`, submitted_by: 'someone-else', method: input.method, path: input.path, request: { path_params: input.path_params, query: input.query, body: input.body }, expected_status: input.expected_status, expected_body: input.expected_body, approved: false, created_at: '2026-12-01T00:00:00Z' }
        cases.push(row); return row
      },
      async approve(_slug, id) { const c = cases.find((x) => x.id === id)!; c.approved = true; return c },
      async remove(_slug, id) { cases.splice(cases.findIndex((x) => x.id === id), 1) },
    },
  })
  return submitted
}

beforeEach(() => queryClient.clear())

async function newTest(user: ReturnType<typeof userEvent.setup>) {
  await user.click((await screen.findAllByRole('button', { name: /New test/ }))[0])
  await screen.findByText('New consumer test')
}

describe('consumer tests', () => {
  it('explains that the mock cannot store tests', async () => {
    setRepository(createMemoryRepository())
    await open('/apis/payments/consumer-tests')
    expect(await screen.findByText(/need the catalog service/)).toBeInTheDocument()
  })

  it('starts empty with a single way to add tests', async () => {
    withConsumerTests()
    await open('/apis/payments/consumer-tests')
    expect(await screen.findByText(/No consumer tests yet/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /New test/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Generate from contract' })).not.toBeInTheDocument()
  })

  it('saves a new test and goes back to the list', async () => {
    const submitted = withConsumerTests()
    const user = userEvent.setup()
    await open('/apis/payments/consumer-tests')
    await newTest(user)
    await user.click(screen.getByRole('button', { name: 'Endpoint' }))
    const ops = screen.getAllByRole('option')
    await user.click(ops[ops.length - 1])
    for (const input of screen.queryAllByRole('textbox')) if (input.tagName === 'INPUT' && !(input as HTMLInputElement).value && !input.getAttribute('aria-label')) await user.type(input, 'fixture-1')
    await user.click(screen.getByRole('button', { name: 'Save for review' }))
    expect(await screen.findByText('To review', { selector: '.martia-badge' })).toBeInTheDocument()
    expect(screen.queryByText('New consumer test')).not.toBeInTheDocument()
    expect(submitted).toHaveLength(1)
  })

  it('filters the endpoint picker', async () => {
    withConsumerTests()
    const user = userEvent.setup()
    await open('/apis/payments/consumer-tests')
    await newTest(user)
    await user.click(screen.getByRole('button', { name: 'Endpoint' }))
    const all = screen.getAllByRole('option').length
    await user.type(screen.getByLabelText('Filter endpoints'), 'zzz-nothing')
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(all).toBeGreaterThan(0)
  })

  it('flags invalid JSON as you type and keeps Save disabled', async () => {
    const submitted = withConsumerTests()
    const user = userEvent.setup()
    await open('/apis/payments/consumer-tests')
    await newTest(user)
    await user.click(screen.getAllByRole('tab', { name: 'JSON' }).at(-1)!)
    const expected = screen.getByLabelText('Response body')
    await user.clear(expected)
    await user.type(expected, 'not json')
    expect(screen.getAllByText(/Invalid JSON/).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Save for review' })).toBeDisabled()
    expect(submitted).toHaveLength(0)
  })

  it('edits the body through a form built from the contract', async () => {
    const submitted = withConsumerTests()
    const user = userEvent.setup()
    await open('/apis/payments/consumer-tests')
    await newTest(user)
    await user.click(screen.getByRole('button', { name: 'Endpoint' }))
    await user.click(screen.getAllByRole('option').find((o) => /POST|PUT|PATCH/.test(o.textContent ?? ''))!)
    const request = screen.getByText('Request', { selector: 'h4' }).closest('section')!
    await user.click(within(request).getByRole('tab', { name: 'JSON' }))
    const raw = within(request).getByLabelText('Request body')
    await user.clear(raw)
    await user.type(raw, '{{"name": "x", "tags": [[{{"id": 1}]}')
    await user.click(within(request).getByRole('tab', { name: 'Form' }))
    const name = within(request).getByLabelText('name')
    await user.clear(name)
    await user.type(name, 'from-form')
    await user.click(within(request).getByRole('button', { name: '+ Add item' }))
    expect(within(request).getAllByLabelText('tags[].id')).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'Save for review' }))
    await screen.findByText('To review', { selector: '.martia-badge' })
    expect(JSON.stringify(submitted[0])).toContain('from-form')
  })

  it('keeps what was typed when switching endpoints', async () => {
    withConsumerTests()
    const user = userEvent.setup()
    await open('/apis/payments/consumer-tests')
    await newTest(user)
    await user.click(screen.getAllByRole('tab', { name: 'JSON' }).at(-1)!)
    const expected = screen.getByLabelText('Response body')
    await user.clear(expected)
    await user.type(expected, '"kept"')
    await user.click(screen.getByRole('button', { name: 'Endpoint' }))
    await user.click(screen.getAllByRole('option')[1])
    await user.click(screen.getByRole('button', { name: 'Endpoint' }))
    await user.click(screen.getAllByRole('option')[0])
    expect(screen.getByLabelText('Response body')).toHaveValue('"kept"')
  })

  it('saves several cases of the same endpoint with Save & add another', async () => {
    const submitted = withConsumerTests()
    const user = userEvent.setup()
    await open('/apis/payments/consumer-tests')
    await newTest(user)
    await user.click(screen.getByRole('button', { name: 'Save & add another' }))
    expect(await screen.findByText(/Saved\. Change what differs/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save for review' }))
    expect(await screen.findAllByText('To review', { selector: '.martia-badge' })).toHaveLength(2)
    expect(submitted.map((s) => s.path)).toEqual([submitted[0].path, submitted[0].path])
  })

  it('duplicates a saved test into the editor', async () => {
    const saved: ConsumerTestCase = { id: 'a', submitted_by: 'x', method: 'GET', path: '/payments', request: { path_params: {}, query: {}, body: null }, expected_status: 200, expected_body: { marker: 'dup' }, approved: true, created_at: null }
    const submitted = withConsumerTests([saved])
    const user = userEvent.setup()
    await open('/apis/payments/consumer-tests')
    await user.click(await screen.findByRole('button', { name: 'Duplicate' }))
    expect(screen.getByRole('button', { name: 'Endpoint' })).toHaveTextContent('/payments')
    await user.click(screen.getByRole('button', { name: 'Save for review' }))
    await screen.findByText('To review', { selector: '.martia-badge' })
    expect(JSON.stringify(submitted[0].expected_body)).toContain('dup')
  })

  it('lets the owner approve several tests at once', async () => {
    const pendingCase = (id: string): ConsumerTestCase => ({ id, submitted_by: 'x', method: 'GET', path: '/payments', request: { path_params: {}, query: {}, body: null }, expected_status: 200, expected_body: {}, approved: false, created_at: null })
    withConsumerTests([pendingCase('a'), pendingCase('b'), pendingCase('c')])
    const user = userEvent.setup()
    await open('/apis/payments/consumer-tests')
    await user.click(await screen.findByLabelText('Select all shown tests'))
    await user.click(screen.getByRole('button', { name: 'Approve 3' }))
    expect(await screen.findAllByText('Approved', { selector: '.martia-badge' })).toHaveLength(3)
  })

  it('opens on the review queue when coming from the notification', async () => {
    const pendingCase: ConsumerTestCase = { id: 'p', submitted_by: 'x', method: 'GET', path: '/payments', request: { path_params: {}, query: {}, body: null }, expected_status: 200, expected_body: {}, approved: false, created_at: null }
    withConsumerTests([pendingCase, { ...pendingCase, id: 'a', approved: true }])
    await open('/apis/payments/consumer-tests?filter=pending')
    expect(await screen.findByRole('tab', { name: /To review/, selected: true })).toBeInTheDocument()
    expect(screen.queryByText('Approved', { selector: '.martia-badge' })).not.toBeInTheDocument()
  })
})
