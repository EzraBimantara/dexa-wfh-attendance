import type { DemoScenario, User } from '../types'
import type { QueryClient } from '@tanstack/react-query'

// Session bootstrap has its own key. Domain keys always carry mode, scenario, role and
// user id so two accounts can never share a cache entry.
export const authKey = (mode: string) => ['auth', mode, 'me'] as const
export const domainKey = (mode: string, scenario: DemoScenario | null, user: User, ...parts: readonly unknown[]) =>
  ['domain', mode, scenario, user.role, user.id, ...parts] as const

export const isAuthQuery = (key: readonly unknown[]) => key[0] === 'auth'

// Cancels in-flight requests (their AbortSignal fires) and drops every user-scoped query
// and mutation. The session key itself is written by the caller.
export async function clearUserQueries(client: QueryClient): Promise<void> {
  await client.cancelQueries({ predicate: query => !isAuthQuery(query.queryKey) })
  client.removeQueries({ predicate: query => !isAuthQuery(query.queryKey) })
  client.getMutationCache().clear()
}
