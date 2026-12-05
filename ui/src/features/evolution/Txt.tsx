import type { InputHTMLAttributes } from 'react'

/**
 * A text input that applies its value when you leave it (or press Enter), not on every key: a half-typed
 * name must not rewrite the contract. It re-mounts when the stored value changes, so it never shows stale text.
 */
export function Txt({ value, onCommit, ...rest }: { value: string; onCommit: (v: string) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'defaultValue' | 'onChange'>) {
  return (
    <input key={value} defaultValue={value} autoComplete="off" spellCheck={false} {...rest}
      onBlur={(e) => { if (e.target.value !== value) onCommit(e.target.value) }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
  )
}
