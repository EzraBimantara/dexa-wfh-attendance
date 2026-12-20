import type { LucideIcon } from 'lucide-react'
import { Building2, ClipboardCheck, FlaskConical, Monitor, Settings, Users, Wallet } from 'lucide-react'
import type { Division } from '../../types'

// 06 division symbols for the outlined division Badge (Monitoring and Master Karyawan).
export const divisionIcons: Record<Division['code'], LucideIcon> = {
  IT: Monitor, HR: Users, FINANCE: Wallet, OPERATIONS: Settings, QA: ClipboardCheck, RND: FlaskConical, OTHER: Building2,
}
