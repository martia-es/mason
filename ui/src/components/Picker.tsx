import { useState, type ReactNode } from 'react'
import { Icon, cx } from './ui'

export type PickerOption = { value: string; label: string; dot?: boolean }
export type PickerItem = PickerOption | { group: string; options: PickerOption[] }

/** Custom menu picker shared by environment selection and catalog filters. */
export function Picker({
  value,
  options: items,
  onChange,
  label,
  placeholder,
  className,
  buttonClassName,
  disabled,
  style,
  footer,
}: {
  value: string
  options: PickerItem[]
  onChange: (value: string) => void
  label: string
  placeholder?: string
  className?: string
  buttonClassName?: string
  disabled?: boolean
  style?: React.CSSProperties
  footer?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const options = items.flatMap((item) => 'group' in item ? item.options : [item])
  const selected = options.find((option) => option.value === value)

  return (
    <div className={cx('env-picker-wrap', open && 'is-open', className)}>
      <button className={cx('env-picker select-like', buttonClassName)} style={style} disabled={disabled} aria-label={label} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((state) => !state)}>
        {selected?.dot && <span className="env-picker-dot" />}
        <span className="env-picker-name">{selected?.label ?? placeholder ?? ''}</span>
        <Icon.chevron />
      </button>
      {open && <>
        <button className="env-menu-dismiss" aria-label={`Close ${label.toLowerCase()} menu`} onClick={(event) => { event.preventDefault(); setOpen(false) }} />
        <div className="env-menu" role="listbox" aria-label={label} onClick={(event) => event.preventDefault()}>
          {items.map((item) => 'group' in item ? <div key={`group-${item.group}`}>
            <div className="picker-group-label">{item.group}</div>
            {item.options.map((option) => <button key={option.value || '__empty'} role="option" aria-selected={option.value === value} className="env-menu-item" onClick={() => { onChange(option.value); setOpen(false) }}><span>{option.label}</span>{option.value === value && <span className="env-menu-check">✓</span>}</button>)}
          </div> : <button key={item.value || '__empty'} role="option" aria-selected={item.value === value} className="env-menu-item" onClick={() => { onChange(item.value); setOpen(false) }}>
            {item.dot && <span className="env-picker-dot" />}
            <span>{item.label}</span>
            {item.value === value && <span className="env-menu-check">✓</span>}
          </button>)}
          {footer}
        </div>
      </>}
    </div>
  )
}
