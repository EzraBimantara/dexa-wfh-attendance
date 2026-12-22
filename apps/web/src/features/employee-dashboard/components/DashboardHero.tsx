import { ArrowUpRight } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import heroArt from '../../../assets/illustrations/dashboard-hero-art.svg'
import type { DekaPose } from '../../attendance/clock-card-model'
import { HeroBanner } from '../../attendance/components/HeroBanner'
import { dekaArt } from '../../attendance/deka-art'

export interface DashboardHeroProps {
  title: string        // greeting from the account name and the server's WIB time (the page's h1)
  intro: string        // today's attendance status line
  cta: string | null   // heroCtaFor: null hides the banner's "Absen sekarang"
  pose: DekaPose       // poseFor on the same live state as the ClockCard
  onStart: () => void  // the ClockCard's own start callback (opens the attendance dialog)
  onGuide: () => void
}

// Reference 09 .welcome-hero on the shared HeroBanner: the greeting, the status line, the optional
// second CTA and the guide link on the left; the decorative art and Deka (a button that opens the
// guide) on the right.
export function DashboardHero({ title, intro, cta, pose, onStart, onGuide }: DashboardHeroProps) {
  return <HeroBanner className="dashboard-hero" title={title} titleAs="h1" titleId="page-heading" intro={intro} art={heroArt}
    mascot={{ src: dekaArt[pose], pose, label: 'Panduan absensi dari Deka', onClick: onGuide }}>
    {cta && <div className="dashboard-hero__cta"><Button variant="primary" onClick={onStart}>{cta}</Button></div>}
    <button type="button" className="dashboard-hero__guide" onClick={onGuide}>Panduan Deka <ArrowUpRight size={15} aria-hidden="true" /></button>
  </HeroBanner>
}
