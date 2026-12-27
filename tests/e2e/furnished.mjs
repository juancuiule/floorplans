import { readFileSync } from 'node:fs'
import { layoutFile } from './space.mjs'

/** The example's layout with what it lacks: a table, lamps of each mount, a TV playing a video. */
export function furnished() {
  const data = JSON.parse(readFileSync(layoutFile(null), 'utf8'))
  const finish = { body: '#c49c6c', metal: '#1d1d1d', fabric: '#e6e0d4' }
  const lamp = (id, type, at, more) => ({
    ...{ kind: 'lamp', id, type, at, rotation: 0, on: true, brightness: 1, warmth: 2700, color: '#d8a23a' },
    ...more,
  })
  // Clocks tell the time: their hands move between one picture and the next.
  data.items = data.items.filter((i) => !/clock/i.test(i.type ?? ''))
  const tv = data.items.find((i) => i.type === 'tvWall')
  tv.options = { ...tv.options, screen: 'youtube', youtube: 'https://youtu.be/dQw4w9WgXcQ' }
  data.items.push(
    ...[lamp('pendant', 'pendant', [4.75, 2.6, 1.55]), lamp('globe', 'globe', [3.6, 2.6, 2])],
    ...[lamp('tripod', 'tripod', [5, 0, 0.5]), lamp('on-desk', 'table', [6.75, 0.76, 0.25])],
    lamp('sconce', 'sconce', [4.9, 1.6, 0], { facing: 'z+', host: 'side-bath' }),
    ...[{ kind: 'furniture', id: 'table', type: 'diningTable', at: [5.9, 0, 1.95] }].map((i) => ({
      ...i,
      ...{ rotation: 0, size: [0.9, 0.74, 0.7], finish, options: {} },
    })),
    ...[{ kind: 'plant', id: 'on-table', species: 'succulent', pot: 'clay', at: [5.9, 0.74, 1.95] }].map((i) => ({
      ...i,
      ...{ rotation: 0, scale: 1 },
    })),
  )
  return data
}
