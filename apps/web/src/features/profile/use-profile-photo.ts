import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { authKey } from '../../api/query-keys'
import type { User } from '../../types'
import { useAuth } from '../auth/auth-context'
import { attendanceKeys } from '../attendance/queries'
import { isAbortError, isUnauthorized, queryIssue } from '../attendance/query-issue'

const MODE = import.meta.env.VITE_API_MODE ?? ''

// Saves the own profile photo through the ApiClient directly (not useMutation), so the File
// never enters the Query or Mutation cache. On success the new avatar replaces employees.self
// and the session identity in the cache: profile, topbar and dialogs update without a logout.
// Resolves to null on success (or when aborted), otherwise to the message to show.
export function useProfilePhotoSave() {
  const { api, user, retry, onSessionEnd } = useAuth()
  const client = useQueryClient()
  const inflight = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => onSessionEnd(() => { inflight.current?.abort() }), [onSessionEnd])
  useEffect(() => () => { inflight.current?.abort() }, [])

  const save = useCallback(async (file: File): Promise<string | null> => {
    if (inflight.current || !user || user.role !== 'EMPLOYEE') return null
    const controller = new AbortController()
    inflight.current = controller
    setBusy(true)
    try {
      const employee = await api.employees.updateOwnPhoto(file, { signal: controller.signal })
      if (controller.signal.aborted) return null
      client.setQueryData(attendanceKeys.self(user), employee)
      client.setQueryData<User | null>(authKey(MODE), current =>
        current && current.id === user.id ? { ...current, avatarUrl: employee.avatarUrl } : current)
      return null
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) return null
      if (isUnauthorized(error)) retry()
      return queryIssue(error)?.message ?? 'Foto profil belum tersimpan.'
    } finally {
      if (inflight.current === controller) inflight.current = null
      setBusy(false)
    }
  }, [api, client, retry, user])

  return { save, busy }
}
