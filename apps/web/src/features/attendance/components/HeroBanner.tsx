import type { ReactNode } from 'react'
import './hero-banner.css'

export interface HeroMascot {
  src: string          // local Deka asset for the current pose
  pose?: string        // data-pose hook for pose-specific styling
  label: string        // accessible name of the button
  onClick: () => void
}

export interface HeroBannerProps {
  className?: string   // variant hook (dashboard-hero, history-hero) for width and height overrides
  title: string
  titleAs?: 'h1' | 'h2'  // h1 is the page heading (#page-heading) that AppShell focuses after navigation
  titleId: string
  intro: string
  introLive?: boolean  // announce intro changes (the history recap follows the chosen month)
  art: string          // decorative scenery, a local asset (09 .cover-art svg)
  figure?: string      // decorative figure standing in the scenery (09 .cover-art img)
  mascot?: HeroMascot  // interactive Deka in front of the banner (09 .hero-mascot)
  children?: ReactNode // actions under the intro (09 .hero-actions)
}

// Reference 09 .hero-card: a brand-tint banner with the copy on the left and a decorative scene on the
// right, behind the copy. The scene and the figure inside it are hidden from assistive technology and
// ignore pointer events; the optional mascot is a real button and stands in front of the scene.
export function HeroBanner({
  className, title, titleAs: Title = 'h1', titleId, intro, introLive, art, figure, mascot, children,
}: HeroBannerProps) {
  return <div className={className ? `hero-banner ${className}` : 'hero-banner'}>
    <div className="hero-banner__scene" aria-hidden="true">
      <img className="hero-banner__art" src={art} alt="" draggable={false} />
      {figure && <img className="hero-banner__figure" src={figure} alt="" draggable={false} />}
    </div>
    <div className="hero-banner__copy">
      <Title id={titleId} tabIndex={Title === 'h1' ? -1 : undefined} className="hero-banner__title">{title}</Title>
      <p className="hero-banner__intro" aria-live={introLive ? 'polite' : undefined}>{intro}</p>
      {children && <div className="hero-banner__actions">{children}</div>}
    </div>
    {mascot && <button type="button" className="hero-banner__mascot" aria-label={mascot.label} onClick={mascot.onClick}>
      <img src={mascot.src} data-pose={mascot.pose} alt="" aria-hidden="true" draggable={false} />
    </button>}
  </div>
}
