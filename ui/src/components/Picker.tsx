import type { CSSProperties, ReactNode } from 'react'
import { SelectMenu, type MenuOptionOrGroup } from '@martia_es/react'
import { cx } from './ui'

export type PickerOption = { value: string; label: string; dot?: boolean }
export type PickerItem = PickerOption | { group: string; options: PickerOption[] }

/** Menu picker shared by environment selection, catalog filters and form selects. The menu itself is `SelectMenu` from @martia_es/react. */
export function Picker({
  value,
  options,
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
  style?: CSSProperties
  footer?: ReactNode
}) {
  return (
    <SelectMenu
      className={className}
      triggerClassName={cx('env-picker', buttonClassName)}
      style={style}
      aria-label={label}
      value={value}
      options={options as MenuOptionOrGroup<string>[]}
      placeholder={placeholder}
      disabled={disabled}
      footer={footer}
      onChange={onChange}
    />
  )
}
