import { create } from 'zustand'
import type { Lang } from '../../domain/samples'

export type SidePanel = 'docs' | 'env' | null

interface Session {
  /** Requests left this minute (mock of the proxy's per-user rate limit). */
  left: number
  scenario: string
  side: SidePanel
  lang: Lang
  /** Environment chosen per API, remembered while moving between endpoints. */
  envByApi: Record<string, string>
  spend: () => void
  set: (p: Partial<Pick<Session, 'scenario' | 'side' | 'lang'>>) => void
  pickEnv: (slug: string, env: string) => void
}

export const useSession = create<Session>((set) => ({
  left: 24,
  scenario: 'ok',
  side: 'docs',
  lang: 'curl',
  envByApi: {},
  spend: () => set((s) => ({ left: Math.max(0, s.left - 1) })),
  set: (p) => set(p),
  pickEnv: (slug, env) => set((s) => ({ envByApi: { ...s.envByApi, [slug]: env } })),
}))
