import { useEffect, type ReactNode } from 'react'
import { create } from 'zustand'
import { Toast } from '@martia_es/react'

interface ToastItem { id: number; msg: string }
interface UiState {
  toasts: ToastItem[]
  modal: ReactNode | null
  standalone: boolean
}
const useUi = create<UiState>(() => ({ toasts: [], modal: null, standalone: false }))

let seq = 0
/** Callable from anywhere, including outside React (query error handlers). */
export function toast(msg: string) {
  const id = ++seq
  useUi.setState((s) => ({ toasts: [...s.toasts, { id, msg }] }))
  setTimeout(() => useUi.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 2600)
}
export const openModal = (node: ReactNode, options?: { standalone?: boolean }) => useUi.setState({ modal: node, standalone: options?.standalone ?? false })
export const closeModal = () => useUi.setState({ modal: null, standalone: false })

export function OverlayHost() {
  const { toasts, modal, standalone } = useUi()
  useEffect(() => {
    if (!modal || standalone) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeModal()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [modal, standalone])
  return (
    <>
      {modal && (standalone ? modal : (
        <div className="overlay martia-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeModal()}>
          <div className="modal martia-modal martia-modal--plain" role="dialog" aria-modal="true">{modal}</div>
        </div>
      ))}
      <div className="martia-toast-region" aria-live="polite">
        {toasts.map((t) => <Toast key={t.id} title={t.msg} />)}
      </div>
    </>
  )
}

/** Standard footer for modals. */
export function ModalActions({ children }: { children: ReactNode }) {
  return <div className="row" style={{ justifyContent: 'flex-end' }}>{children}</div>
}
