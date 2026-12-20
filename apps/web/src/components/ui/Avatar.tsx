import { useState } from 'react'

// 'fill' takes the size of its container (profile portrait and photo preview); its initials
// scale with the container's font size.
export type AvatarProps = { name: string; src?: string | null; size?: 'sm' | 'md' | 'lg' | 'fill'; decorative?: boolean }
const sizes = { sm: 'h-8 w-8 text-caption', md: 'h-10 w-10 text-small', lg: 'h-16 w-16 text-body', fill: 'h-full w-full text-[2.25em]' }

// Read-only avatar. Falls back to initials when src is empty or fails to load.
export function Avatar({ name, src, size = 'md', decorative = false }: AvatarProps) {
  const [failed, setFailed] = useState<string | null>(null)
  const base = `${sizes[size]} shrink-0 rounded-full`
  if (src && failed !== src) {
    return <img src={src} alt={decorative ? '' : name} onError={() => setFailed(src)} className={`${base} object-cover`} />
  }
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => word[0]?.toUpperCase() ?? '').join('')
  return <span className={`${base} inline-flex items-center justify-center bg-surface-hover font-bold text-secondary`}
    {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': name })}>{initials}</span>
}
