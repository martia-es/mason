import { authEnabled, login } from '../auth/auth'
import { createClient } from './http/client'
import { createHttpRepository } from './http/repository'
import { createMemoryRepository, type Repository } from './repository'

/**
 * `VITE_DATA=http` talks to services/catalog (see `npm run dev:api`);
 * anything else uses the in-browser mock data.
 */
export function selectRepository(): Repository {
  if (import.meta.env.VITE_DATA === 'http') return createHttpRepository(createClient(import.meta.env.VITE_API_URL ?? '/api', undefined, () => { if (authEnabled()) login() }))
  return createMemoryRepository()
}
