import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, it } from 'vitest'
import { CodeArea } from './CodeArea'

function Host() {
  const [value, setValue] = useState('{"a":1}')
  return <CodeArea json label="Body" value={value} onChange={setValue} />
}

it('formats, flags invalid JSON and indents on Enter', async () => {
  const user = userEvent.setup()
  render(<Host />)
  const box = screen.getByRole('textbox', { name: 'Body' }) as HTMLTextAreaElement
  await user.click(screen.getByRole('button', { name: 'Format' }))
  expect(box.value).toBe('{\n  "a": 1\n}')
  fireEvent.change(box, { target: { value: '{' } })
  expect(screen.getByText('Not valid JSON yet')).toBeInTheDocument()
  box.setSelectionRange(1, 1)
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(box.value).toBe('{\n  ')
})
