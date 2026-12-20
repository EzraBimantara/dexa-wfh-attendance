import type { LucideIcon } from 'lucide-react'
import { BriefcaseBusiness, Building2, Megaphone, Monitor, Settings, Users, Wallet } from 'lucide-react'
import type { Division } from '../../types'

// 04D division icons for the division Badge (Monitoring and Master Karyawan).
export const divisionIcons: Record<Division['code'], LucideIcon> = {
  IT: Monitor, HR: Settings, FINANCE: Wallet, OPERATIONS: Megaphone, QA: Users, RND: BriefcaseBusiness, OTHER: Building2,
}
