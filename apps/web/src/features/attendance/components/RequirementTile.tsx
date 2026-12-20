import { Camera, CircleAlert, LoaderCircle, MapPin, Send } from 'lucide-react'
import type { RequirementTileProps } from '../clock-card-model'
import { requirementStateText, requirementTitles } from '../clock-card-model'
import locationPattern from '../../../assets/illustrations/location-pattern.svg'
import cameraPattern from '../../../assets/illustrations/camera-pattern.svg'
import sendPattern from '../../../assets/illustrations/send-pattern.svg'
import './clock-card.css'

const artwork = {
  location: { Icon: MapPin, pattern: locationPattern },
  photo: { Icon: Camera, pattern: cameraPattern },
  send: { Icon: Send, pattern: sendPattern },
} as const

// Read-only requirement tile (components.md §10.2, 04D #steps li): white near-square tile with a
// faint pattern, a line icon, the title and a detail text. The state is always written out: the
// detail text, plus a check (done) or an icon (loading, error) and a hidden state word. Renders
// an <li> for the ClockCard list; pass as="div" outside a list.
export function RequirementTile({ kind, state, detail, as: Tag = 'li' }: RequirementTileProps & { as?: 'li' | 'div' }) {
  const { Icon, pattern } = artwork[kind]
  const stateText = requirementStateText[state]
  return <Tag className="requirement-tile" data-state={state}>
    <img className="requirement-tile__pattern" src={pattern} alt="" aria-hidden="true" draggable={false} />
    <Icon className="requirement-tile__icon" aria-hidden="true" strokeWidth={1.75} />
    {state === 'loading' && <LoaderCircle className="requirement-tile__mark" aria-hidden="true" strokeWidth={2} />}
    {state === 'error' && <CircleAlert className="requirement-tile__mark" aria-hidden="true" strokeWidth={2} />}
    <p className="requirement-tile__title">{requirementTitles[kind]}</p>
    <p className="requirement-tile__detail">{detail}{stateText && <span className="sr-only"> ({stateText})</span>}</p>
  </Tag>
}
