export interface DialProps {
  percent: number | null  // 0–100; null draws the empty track
  className?: string      // size and colour; the progress stroke uses currentColor
}

// Reference 10 #stats .dial: a ring that fills clockwise from twelve o'clock with a share. The
// track is --dial-track; the value text beside the ring carries the number, so the ring is decorative.
export function Dial({ percent, className }: DialProps) {
  const share = percent === null ? 0 : Math.min(100, Math.max(0, percent))
  return <svg className={className} viewBox="0 0 48 48" aria-hidden="true">
    <g transform="rotate(-90 24 24)" fill="none" strokeWidth="5">
      <circle cx="24" cy="24" r="20" stroke="var(--dial-track)" />
      <circle cx="24" cy="24" r="20" pathLength="100" stroke="currentColor" strokeDasharray={`${share} 100`} strokeLinecap="round" />
    </g>
  </svg>
}
