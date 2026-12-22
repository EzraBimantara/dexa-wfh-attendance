import { ArrowUpRight } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import heroArt from '../../../assets/illustrations/dashboard-hero-art.svg'
import type { DekaPose } from '../../attendance/clock-card-model'
import { dekaArt } from '../../attendance/deka-art'

export interface DashboardHeroProps {
  title: string        // greeting from the account name and the server's WIB time (the page's h1)
  intro: string        // today's attendance status line
  cta: string | null   // heroCtaFor: null hides the banner's "Absen sekarang"
  pose: DekaPose       // poseFor on the same live state as the ClockCard
  onStart: () => void  // the ClockCard's own start callback (opens the attendance dialog)
  onGuide: () => void
}

// Reference 09 .welcome-hero: a brand-tint banner with the greeting, the status line, the optional
// second CTA and the guide link on the left; the decorative art and Deka (a button that opens the
// guide) on the right. The art is decoration only (aria-hidden, no pointer events).
export function DashboardHero({ title, intro, cta, pose, onStart, onGuide }: DashboardHeroProps) {
  return <section className="dashboard-hero" aria-labelledby="page-heading">
    <img className="dashboard-hero__art" src={heroArt} alt="" aria-hidden="true" draggable={false} />
    <div className="dashboard-hero__copy">
      <h1 id="page-heading" tabIndex={-1} className="dashboard-hero__title">{title}</h1>
      <p className="dashboard-hero__intro">{intro}</p>
      <div className="dashboard-hero__actions">
        {cta && <div className="dashboard-hero__cta"><Button variant="primary" onClick={onStart}>{cta}</Button></div>}
        <button type="button" className="dashboard-hero__guide" onClick={onGuide}>Panduan Deka <ArrowUpRight size={15} aria-hidden="true" /></button>
      </div>
    </div>
    <button type="button" className="dashboard-hero__deka" aria-label="Panduan absensi dari Deka" onClick={onGuide}>
      <img src={dekaArt[pose]} data-pose={pose} alt="" aria-hidden="true" draggable={false} />
    </button>
  </section>
}
