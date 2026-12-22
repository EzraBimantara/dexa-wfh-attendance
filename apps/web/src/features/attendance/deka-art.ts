import type { DekaPose } from './clock-card-model'
import dekaRest from '../../assets/mascot/deka-rest.webp'
import dekaSuccess from '../../assets/mascot/deka-success.webp'
import dekaWave from '../../assets/mascot/deka-wave.webp'
import dekaWorking from '../../assets/mascot/deka-working.webp'

// One local asset per pose (assets.md); the pose itself comes from clock-card-model.poseFor.
export const dekaArt: Record<DekaPose, string> = { wave: dekaWave, working: dekaWorking, rest: dekaRest, success: dekaSuccess }
