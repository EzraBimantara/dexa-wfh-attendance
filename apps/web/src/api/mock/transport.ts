import type { RequestOptions, Role, User } from '../../types'
import { ApiError } from '../errors'

export function abortableDelay(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException('Request dibatalkan.', 'AbortError')); return }
    const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(new DOMException('Request dibatalkan.', 'AbortError')) }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve() }, milliseconds)
    signal?.addEventListener('abort', abort, { once: true })
  })
}

export function createTransport(options: {
  session: () => User | null
  random?: () => number
  delay?: typeof abortableDelay
}) {
  let failureEnabled = false
  const random = options.random ?? Math.random
  const delay = options.delay ?? abortableDelay
  function authorize(role?: Role): User {
    const session = options.session()
    if (!session) throw new ApiError(401, 'UNAUTHENTICATED', 'Silakan masuk terlebih dahulu.')
    if (role && session.role !== role) throw new ApiError(403, 'FORBIDDEN', 'Akses tidak diizinkan.')
    return session
  }
  return {
    setFailureEnabled(value: boolean) { failureEnabled = value },
    async request<T>(action: (user: User | null) => T | Promise<T>, config: {
      role?: Role; guest?: boolean; failureExempt?: boolean; opt?: RequestOptions
    } = {}): Promise<T> {
      config.opt?.signal?.throwIfAborted()
      if (!config.guest) authorize(config.role)
      await delay(300 + Math.floor(Math.min(0.999999, Math.max(0, random())) * 401), config.opt?.signal)
      config.opt?.signal?.throwIfAborted()
      const user = config.guest ? null : authorize(config.role)
      if (failureEnabled && !config.failureExempt && random() < 0.2) {
        throw new ApiError(500, 'SIMULATED_FAILURE', 'Gangguan simulasi. Silakan coba lagi.')
      }
      return action(user)
    },
  }
}
