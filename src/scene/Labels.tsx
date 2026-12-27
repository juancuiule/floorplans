import { Html } from '@react-three/drei'
import { createPortal, useFrame, useThree } from '@react-three/fiber'
import { useState } from 'react'
import * as THREE from 'three'
import { project } from '../project'
import { useView } from '../store'

const fmt = (n: number) => n.toFixed(2)

/** Labels are overlays that ignore walls, so they only make sense from above. */
const MIN_CAMERA_Y = 3

export function Labels() {
  const show = useView((s) => s.showDims)
  const [above, setAbove] = useState(true)
  useFrame(({ camera }) => {
    const next = camera.position.y > MIN_CAMERA_Y
    if (next !== above) setAbove(next)
  })
  const visible = show && above
  // drei's <Html> updates the matrices of its whole scene when it mounts. As
  // portals into a group of their own, the labels take that group for the
  // scene, so opening a big home does not walk every object once per room.
  const [group] = useState(() => new THREE.Group())
  // A portal keeps the first value of this, from before the canvas has one.
  const connected = useThree((s) => s.events.connected)
  return (
    <>
      <primitive object={group} />
      {createPortal(
        project.shell.rooms
          .filter((r) => r.label)
          .map((r) => {
            const [x0, z0, x1, z1] = r.rect
            const [x, z] = r.labelAt ?? [(x0 + x1) / 2, (z0 + z1) / 2]
            const dims = r.labelDims ?? `${fmt(x1 - x0)} × ${fmt(z1 - z0)}`
            return (
              <Html
                key={r.id}
                portal={{ current: connected }}
                position={[x, 0.02, z]}
                center
                zIndexRange={[10, 0]}
                className="room-label"
                style={{ display: visible ? undefined : 'none' }}
              >
                <strong>{r.name}</strong>
                <span>{dims}</span>
              </Html>
            )
          }),
        group,
      )}
    </>
  )
}
