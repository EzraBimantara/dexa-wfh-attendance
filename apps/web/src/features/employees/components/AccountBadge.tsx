import { CircleCheck, CircleMinus, Trash2 } from 'lucide-react'
import { Badge } from '../../../components/ui/Badge'
import type { Employee } from '../../../types'
import type { NoticeMessage } from '../use-notice'

// 04D .account-state: Aktif (green) or Nonaktif (neutral); a soft-deleted employee reads Dihapus.
export function AccountBadge({ employee }: { employee: Pick<Employee, 'active' | 'deletedAt'> }) {
  if (employee.deletedAt) return <Badge label="Dihapus" intent="neutral" icon={Trash2} />
  return employee.active
    ? <Badge label="Aktif" intent="aktif" icon={CircleCheck} />
    : <Badge label="Nonaktif" intent="nonaktif" icon={CircleMinus} />
}

// The notice pill (role=status) of the page that hosts the employee panel.
export function Notice({ notice }: { notice: NoticeMessage | null }) {
  return <div role="status" aria-live="polite" className={notice ? 'employee-notice' : 'sr-only'}>
    {notice && <span key={notice.id}>{notice.text}</span>}
  </div>
}
