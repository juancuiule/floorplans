import type { ThreeElements } from '@react-three/fiber'
import { useView } from '../store'

/**
 * The light of a lamp, in the evening only; <NightLights> lights it. By day an
 * empty group keeps its place, to be counted: mounted lights slow down every
 * frame of a big home even when they are not lit.
 */
export function LampLight(props: ThreeElements['pointLight']) {
  const evening = useView((s) => s.lighting === 'evening')
  const userData = { nightLight: 'point' }
  return evening ? <pointLight {...props} visible={false} userData={userData} /> : <group userData={userData} />
}
