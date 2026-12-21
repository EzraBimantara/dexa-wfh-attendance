import { useCallback, useEffect, useState } from 'react'

export interface NoticeMessage { id: number; text: string }

// 04D #notice: one short confirmation after a save or delete, gone after 3.5 s.
export function useNotice(): { notice: NoticeMessage | null; notify: (text: string) => void } {
  const [notice, setNotice] = useState<NoticeMessage | null>(null)
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 3500)
    return () => window.clearTimeout(timer)
  }, [notice])
  const notify = useCallback((text: string) => setNotice(previous => ({ id: (previous?.id ?? 0) + 1, text })), [])
  return { notice, notify }
}
