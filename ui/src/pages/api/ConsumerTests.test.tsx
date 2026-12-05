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

describe('consumer tests', () => {
  it('explains that the mock cannot store tests', async () => {
    setRepository(createMemoryRepository())
    await open('/apis/payments/consumer-tests')
    expect(await screen.findByText(/need the catalog service/)).toBeInTheDocument()
  })

  it('saves a test from the single-screen editor', async () => {
    const submitted = withConsumerTests()
    const user = userEvent.setup()
    await open('/apis/payments/consumer-tests')
    expect(await screen.findByText(/No tests yet/)).toBeInTheDocument()
    const ops = screen.getAllByRole('option')
    await user.click(ops[ops.length - 1])
    for (const input of screen.queryAllByRole('textbox')) if (input.tagName === 'INPUT' && !(input as HTMLInputElement).value && !input.getAttribute('aria-label')) await user.type(input, 'fixture-1')
    await user.click(screen.getByRole('button', { name: 'Save for review' }))
    expect(await screen.findByText('To review', { selector: '.chip' })).toBeInTheDocument()
    expect(submitted).toHaveLength(1)
  })

  it('flags invalid JSON as you type and keeps Save disabled', async () => {
    const submitted = withConsumerTests()
    const user = userEvent.setup()
    await open('/apis/payments/consumer-tests')
    await user.click((await screen.findAllByRole('tab', { name: 'JSON' })).at(-1)!)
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
    const withBody = (await screen.findAllByRole('option')).find((o) => /POST|PUT|PATCH/.test(o.textContent ?? ''))!
    await user.click(withBody)
    const request = screen.getByText('When my app sends').closest('section')!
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
    await screen.findByText('To review', { selector: '.chip' })
    expect(JSON.stringify(submitted[0])).toContain('from-form')
  })

  it('keeps what was typed when switching endpoints', async () => {
    withConsumerTests()
    const user = userEvent.setup()
    await open('/apis/payments/consumer-tests')
    await user.click((await screen.findAllByRole('tab', { name: 'JSON' })).at(-1)!)
    const expected = screen.getByLabelText('Response body')
    await user.clear(expected)
    await user.type(expected, '"kept"')
    const ops = screen.getAllByRole('option')
    await user.click(ops[1])
    await user.click(ops[0])
    expect(screen.getByLabelText('Response body')).toHaveValue('"kept"')
  })

  it('generates many tests from the contract and saves them together', async () => {
    const submitted = withConsumerTests()
    const user = userEvent.setup()
    await open('/apis/payments/consumer-tests')
    await user.click(await screen.findByRole('tab', { name: 'All at once' }))
    for (const input of screen.queryAllByRole('textbox').filter((i) => (i.getAttribute('aria-label') ?? '').includes('{') === false && i.classList.contains('bad'))) await user.type(input, 'v1')
    const save = screen.getByRole('button', { name: /^Save \d+ tests? for review$/ })
    const n = Number(/Save (\d+)/.exec(save.textContent ?? '')![1])
    expect(n).toBeGreaterThan(1)
    await user.click(save)
    expect(await screen.findAllByText('To review', { selector: '.chip' })).toHaveLength(n)
    expect(submitted).toHaveLength(n)
  })

  it('lets the owner approve several tests at once', async () => {
    const pendingCase = (id: string): ConsumerTestCase => ({ id, submitted_by: 'x', method: 'GET', path: '/payments', request: { path_params: {}, query: {}, body: null }, expected_status: 200, expected_body: {}, approved: false, created_at: null })
    withConsumerTests([pendingCase('a'), pendingCase('b'), pendingCase('c')])
    const user = userEvent.setup()
    await open('/apis/payments/consumer-tests')
    await user.click(await screen.findByLabelText('Select all shown tests'))
    await user.click(screen.getByRole('button', { name: 'Approve 3' }))
    expect(await screen.findAllByText('Approved', { selector: '.chip' })).toHaveLength(3)
  })

  it('writes several cases for the same endpoint', async () => {
    const submitted = withConsumerTests()
    const user = userEvent.setup()
    await open('/apis/payments/consumer-tests')
    await screen.findByText(/No tests yet/)
    await user.click(screen.getByRole('button', { name: 'Duplicate' }))
    expect(screen.getAllByRole('tab', { name: /^#\d/ })).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'Save for review' }))
    await screen.findByText('To review', { selector: '.chip' })
    expect(screen.getAllByRole('tab', { name: /^#\d/ })).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Save for review' }))
    expect(await screen.findAllByText('To review', { selector: '.chip' })).toHaveLength(2)
    expect(submitted.map((s) => s.path)).toEqual([submitted[0].path, submitted[0].path])
  })

  it('adds another case of an endpoint in the bulk table', async () => {
    const submitted = withConsumerTests()
    const user = userEvent.setup()
    await open('/apis/payments/consumer-tests')
    await user.click(await screen.findByRole('tab', { name: 'All at once' }))
    const before = Number(/Save (\d+)/.exec(screen.getByRole('button', { name: /^Save \d+/ }).textContent ?? '')![1])
    await user.click(screen.getAllByRole('button', { name: '+ case' })[0])
    const save = screen.getByRole('button', { name: /^Save \d+/ })
    expect(save).toHaveTextContent(`Save ${before + 1}`)
    await user.click(save)
    expect(await screen.findAllByText('To review', { selector: '.chip' })).toHaveLength(before + 1)
    expect(submitted).toHaveLength(before + 1)
  })

  it('opens on the review queue when coming from the notification', async () => {
    const pendingCase: ConsumerTestCase = { id: 'p', submitted_by: 'x', method: 'GET', path: '/payments', request: { path_params: {}, query: {}, body: null }, expected_status: 200, expected_body: {}, approved: false, created_at: null }
    withConsumerTests([pendingCase, { ...pendingCase, id: 'a', approved: true }])
    await open('/apis/payments/consumer-tests?filter=pending')
    expect(await screen.findByRole('tab', { name: /To review/, selected: true })).toBeInTheDocument()
    expect(screen.queryByText('Approved', { selector: '.chip' })).not.toBeInTheDocument()
  })
})
