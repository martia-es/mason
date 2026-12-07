import { Children, Fragment, isValidElement, useMemo, type CSSProperties, type ReactNode, type SelectHTMLAttributes } from 'react'
import { Picker, type PickerItem } from './Picker'
import { STATUS, scoreCls } from '../domain/rules'
import type { Status } from '../domain/types'
import { tone } from '../domain/format'

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ')

export type BtnVariant = 'primary' | 'soft' | 'outline' | 'ghost' | 'danger'
/** Clases de botón de @martia_es/react para elementos que no son <button> (p. ej. <Link>). */
export const btnClass = (variant: BtnVariant, size: 'sm' | 'lg' | null = null, extra?: string) =>
  cx('martia-btn', variant !== 'primary' && `martia-btn--${variant}`, size && `martia-btn--${size}`, extra)

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  const items = useMemo(() => {
    const textOf = (node: ReactNode): string => {
      if (typeof node === 'string' || typeof node === 'number') return String(node)
      if (Array.isArray(node)) return node.map(textOf).join('')
      if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children)
      return ''
    }
    const collect = (nodes: ReactNode[]): PickerItem[] => nodes.reduce<PickerItem[]>((result, node) => {
      if (!isValidElement<{ value?: string; label?: string; children?: ReactNode }>(node)) return result
      if (node.type === Fragment) {
        result.push(...collect(Children.toArray(node.props.children)))
        return result
      }
      if (node.type === 'optgroup') {
        result.push({ group: String(node.props.label ?? ''), options: collect(Children.toArray(node.props.children)).flatMap((item) => 'group' in item ? item.options : [item]) })
        return result
      }
      if (node.type !== 'option') return result
      const option = node as React.ReactElement<{ value?: string; children?: ReactNode }>
      const value = String(option.props.value ?? option.props.children ?? '')
      result.push({ value, label: textOf(option.props.children) || value })
      return result
    }, [])
    return collect(Children.toArray(children))
  }, [children])
  const value = String(props.value ?? props.defaultValue ?? '')
  return <Picker
    className="custom-select"
    buttonClassName={className}
    disabled={props.disabled}
    style={props.style}
    label={props['aria-label'] ?? (typeof props.title === 'string' ? props.title : 'Select option')}
    value={value}
    options={items}
    placeholder={items.flatMap((item) => 'group' in item ? item.options : [item]).find((item) => item.value === value)?.label}
    onChange={(next) => props.onChange?.({ target: { value: next }, currentTarget: { value: next } } as React.ChangeEvent<HTMLSelectElement>)}
  />
}

const svg = (size: number, vb: number, sw: number, d: ReactNode, join = false) => (
  <svg width={size} height={size} viewBox={`0 0 ${vb} ${vb}`} fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin={join ? 'round' : undefined}>
    {d}
  </svg>
)

export const Icon = {
  search: () => svg(15, 16, 1.6, <><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></>),
  plus: () => svg(14, 14, 1.8, <path d="M8 3v10M3 8h10" />),
  info: () => svg(16, 16, 1.6, <><circle cx="8" cy="8" r="6.2" /><path d="M8 7.2v3.6M8 5.2v.1" /></>),
  lock: () => svg(16, 16, 1.5, <><rect x="3" y="7" width="10" height="7" rx="1.5" /><path d="M5.5 7V5a2.5 2.5 0 015 0v2" /></>),
  book: () => svg(16, 16, 1.5, <><path d="M3 3.5h7a3 3 0 013 3v6H6a3 3 0 00-3 3z" /><path d="M13 12.5h1.5V4H13M6 6h4M6 8.5h4" /></>, true),
  chevron: () => svg(12, 12, 1.8, <path d="m2 4 4 4 4-4" />, true),
  upload: () => svg(20, 20, 1.6, <path d="M10 13V3M6 6.5 10 3l4 3.5M3.5 12v4.5h13V12" />, true),
  nav: (d: ReactNode) => svg(17, 20, 1.7, d, true),
}

export function StatusChip({ status }: { status: Status }) {
  const s = STATUS[status]
  return <span className={cx('chip st', s.cls)}>{s.label}</span>
}

export const Chip = ({ children, cls, mono, style, title }: { children: ReactNode; cls?: string; mono?: boolean; style?: CSSProperties; title?: string }) => (
  <span className={cx('chip', cls, mono && 'mono')} style={style} title={title}>{children}</span>
)
export const TagChip = ({ tag }: { tag: string }) => <span className={cx('chip', tone(tag))}>{tag}</span>

export const Score = ({ n }: { n: number }) => <span className={cx('score', scoreCls(n))}>{n}</span>

export const Method = ({ m, big }: { m: string; big?: boolean }) => <span className={cx(big ? 'mbig' : 'm', m)}>{m}</span>

export function InfoTip({ text }: { text: string }) {
  return <span className="info-tip" role="img" aria-label={text} tabIndex={0} data-tip={text}>{Icon.info()}</span>
}

export function Banner({ kind, children }: { kind?: 'info' | 'warn' | 'bad'; children: ReactNode }) {
  return (
    <div className={cx('banner', kind)}>
      {Icon.info()}
      <div>{children}</div>
    </div>
  )
}

export function Card({ title, count, action, children, className, style }: { title?: ReactNode; count?: ReactNode; action?: ReactNode; children?: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <section className={cx('card', className)} style={style}>
      {title !== undefined && (
        <div className="h">
          {title}
          {count !== undefined && <span className="chip">{count}</span>}
          <span className="sp" />
          {action}
        </div>
      )}
      {children}
    </section>
  )
}

export const Empty = ({ children }: { children: ReactNode }) => (
  <div className="pad muted" style={{ borderTop: '1px solid var(--line)' }}>{children}</div>
)

export const Hint = ({ children }: { children: ReactNode }) => (
  <div className="pad faint small" style={{ borderTop: '1px solid var(--line)' }}>{children}</div>
)
