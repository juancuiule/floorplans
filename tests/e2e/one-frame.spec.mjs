// Every edit draws one frame (docs/adr/0006), so that frame has to be complete.
// This plays random edits of every kind and compares what it left on screen, and
// in the sun's shadow map, with what extra frames draw, and with what the same
// layout looks like when every item is built from scratch.
//
// By default it makes each kind of edit once, in one view. For a long hunt in
// every view: EDITS=300 SEED=7 pnpm test:e2e one-frame
import { expect, test } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { BASE_URL, watchErrors } from './lib.mjs'
import { appUrl, layoutFile } from './space.mjs'

const EDITS = Number(process.env.EDITS ?? 30)
const SEED = Number(process.env.SEED ?? 1)
/** The GPU rounds a few pixels differently from one draw to the next, and more when the meshes are new and draw in another order. */
const PIXELS = { extra: 12, rebuilt: 200 }

const VIEWS = {
  day: 'view=iso-balcony&sun=16:30&date=2026-06-21',
  evening: 'view=iso-entry&light=evening',
  xray: 'view=iso-balcony&mode=xray&sun=10:00&date=2026-12-21',
}

/** Runs in the page: reads what is on screen, and edits the layout through the store at random. */
async function install(seed) {
  const [{ FURNITURE }, catalog, shadows, plans] = await Promise.all([
    import('/src/decor/furnitureCatalog.ts'),
    import('/src/decor/catalog.ts'),
    import('/src/scene/shadows.ts'),
    import('/src/project/plan.ts'),
  ])
  const store = window.__edit.decor
  const s = () => store.getState()
  const raf = window.requestAnimationFrame.bind(window)
  const canvas = document.querySelector('canvas')
  const gl = canvas.getContext('webgl2')
  const renderer = window.__scene.__r3f.root.getState().gl

  // ---- Reading the picture. The canvas is only readable in the task that drew it.
  let seen = 0
  let picture = null
  window.requestAnimationFrame = (cb) =>
    raf((t) => {
      cb(t)
      if (window.__frames === seen) return
      seen = window.__frames
      picture ??= new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4)
      renderer.resetState()
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, picture)
      renderer.resetState()
    })
  /** Resolves once nothing has drawn for a few refreshes. */
  const quiet = (n = 6) =>
    new Promise((done) => {
      let last = window.__frames
      let still = 0
      const look = () => {
        still = window.__frames === last ? still + 1 : 0
        last = window.__frames
        if (still >= n) done()
        else raf(look)
      }
      raf(look)
    })

  // The shadow map is a depth texture: a small program turns it into colors that can be read.
  const shader = (type, source) => {
    const x = gl.createShader(type)
    gl.shaderSource(x, `#version 300 es\nprecision highp float;\n${source}`)
    gl.compileShader(x)
    return x
  }
  const program = gl.createProgram()
  gl.attachShader(
    program,
    shader(
      gl.VERTEX_SHADER,
      'void main() { gl_Position = vec4(vec2(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1), 0, 1); }',
    ),
  )
  gl.attachShader(
    program,
    shader(
      gl.FRAGMENT_SHADER,
      `uniform highp sampler2D map; out vec4 color;
      void main() {
        vec3 d = fract(texelFetch(map, ivec2(gl_FragCoord.xy), 0).r * vec3(1, 255, 65025));
        color = vec4(d - d.yzz * vec3(1. / 255., 1. / 255., 0), 1);
      }`,
    ),
  )
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program))
  const sampler = gl.createSampler() // reads depths, where three.js asks the texture for comparisons
  for (const [k, v] of [
    [gl.TEXTURE_MIN_FILTER, gl.NEAREST],
    [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
    [gl.TEXTURE_COMPARE_MODE, gl.NONE],
  ])
    gl.samplerParameteri(sampler, k, v)
  const target = gl.createFramebuffer()
  const targetTexture = gl.createTexture()
  const vao = gl.createVertexArray()
  let targetSize = 0
  const shadowMap = () => {
    let sun = null
    window.__scene.traverse((o) => (sun ??= o.isDirectionalLight && o.castShadow && o.shadow.map ? o : null))
    if (!sun) return null
    const size = sun.shadow.map.width
    renderer.resetState()
    gl.bindVertexArray(vao)
    gl.activeTexture(gl.TEXTURE0)
    if (targetSize !== size) {
      targetSize = size
      gl.bindTexture(gl.TEXTURE_2D, targetTexture)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.bindFramebuffer(gl.FRAMEBUFFER, target)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, targetTexture, 0)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, target)
    gl.viewport(0, 0, size, size)
    gl.useProgram(program)
    gl.bindTexture(gl.TEXTURE_2D, renderer.properties.get(sun.shadow.map.depthTexture).__webglTexture)
    gl.bindSampler(0, sampler)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    const out = new Uint8Array(size * size * 4)
    gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, out)
    gl.bindSampler(0, null)
    renderer.resetState()
    return out
  }
  const look = () => ({
    picture: picture.slice(),
    shadow: shadowMap(),
    overlay: [...document.querySelectorAll('.tv-video')]
      .map((e) => (e.style.visibility === 'hidden' ? 'hidden' : e.style.transform))
      .join(),
  })
  /** What differs, or '' when it is the same picture. */
  const compare = (a, b, allowed) => {
    const count = (x, y, width, tolerance) => {
      if (!x || !y) return { n: x === y ? 0 : Infinity }
      let n = 0
      const box = [Infinity, Infinity, -Infinity, -Infinity]
      for (let i = 0; i < x.length; i += 4)
        if (
          Math.abs(x[i] - y[i]) > tolerance ||
          Math.abs(x[i + 1] - y[i + 1]) > tolerance ||
          Math.abs(x[i + 2] - y[i + 2]) > tolerance
        ) {
          n++
          const [px, py] = [(i / 4) % width, Math.floor(i / 4 / width)]
          box[0] = Math.min(box[0], px)
          box[1] = Math.min(box[1], py)
          box[2] = Math.max(box[2], px)
          box[3] = Math.max(box[3], py)
        }
      return { n, box: box.join() }
    }
    const pixels = count(a.picture, b.picture, gl.drawingBufferWidth, 8)
    // Only the first byte of a depth: a step of 1/255 of the sun's range, or more.
    const depths = count(a.shadow, b.shadow, targetSize, 0)
    return [
      pixels.n > allowed && `${pixels.n} pixels in ${pixels.box}`,
      depths.n > 0 && `${depths.n} shadow texels in ${depths.box}`,
      a.overlay !== b.overlay && 'the video',
    ]
      .filter(Boolean)
      .join(', ')
  }

  // ---- Editing at random (mulberry32, so a seed repeats).
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const pick = (list) => list[Math.floor(random() * list.length)]
  const between = (a, b) => Math.round((a + random() * (b - a)) * 1000) / 1000
  const some = (test) => pick(s().items.filter(test))
  const furniture = (i) => i.kind === 'furniture'
  const PENDANTS = ['pendant', 'globe', 'lantern']
  const onFloor = (i) => !i.facing && i.at[1] < 0.02 && i.kind !== 'artwork'
  /** Off the wall by a little, never the same: of two overlapping frames in one plane, draw order picks the one on top. */
  const offWall = (i) => (i.facing[1] === '+' ? 1 : -1) * between(0.002, 0.03)
  /** Somewhere else for an item: along its wall, or over the floor at its height. */
  const elsewhere = (i) =>
    i.facing
      ? i.facing[0] === 'z'
        ? [between(2.6, 6.6), Math.max(0.3, i.at[1] + between(-0.3, 0.3)), (i.at[2] > 1.5 ? 3 : 0) + offWall(i)]
        : [i.at[0], i.at[1], between(0.5, 2.5)]
      : [between(2.7, 6.8), i.at[1], between(0.4, 2.6)]
  const color = () =>
    `#${Math.floor(random() * 0xffffff)
      .toString(16)
      .padStart(6, '0')}`
  const frame = () => new Promise((r) => raf(r))
  let made = 0
  const base = () => ({ id: `new-${made++}`, rotation: pick([0, 90, 180, 270]) })
  /** Adds an item the way a hand does: it follows the pointer, then lands. */
  const place = async (item) => {
    s().startPlacing(item)
    await frame()
    s().update(item.id, { at: elsewhere(item) })
    s().stopMoving()
  }
  const wall = () =>
    pick([
      { facing: 'z-', host: 'side-kitchen', at: [4, 1.2, 3] },
      { facing: 'z+', host: 'side-bath', at: [4, 1.2, 0] },
    ])
  const images = [
    ...new Set(
      s()
        .items.filter((i) => i.kind === 'artwork')
        .map((i) => i.image),
    ),
  ]

  const edits = {
    move: () => ((i) => s().update(i.id, { at: elsewhere(i) }))(some(() => true)),
    'move a table under a lamp': () => {
      const table = some((i) => i.type === 'diningTable')
      const lamp = some((i) => PENDANTS.includes(i.type) && i.drop === undefined) // its cord follows the table
      if (table && lamp) s().update(table.id, { at: [lamp.at[0], 0, lamp.at[2]] })
    },
    'move a support': () => {
      const i = some((x) => ['standingDesk', 'bookshelf', 'sideboard', 'diningTable', 'blockShelf'].includes(x.type))
      if (i) s().update(i.id, { at: elsewhere(i) })
    },
    drag: async () => {
      const item = some(() => true)
      const to = elsewhere(item)
      const steps = 1 + Math.floor(random() * 6)
      s().startDragging(item.id)
      for (let k = 1; k <= steps; k++) {
        s().applyPatches({ [item.id]: { at: item.at.map((v, a) => v + ((to[a] - v) * k) / steps) } })
        await frame()
      }
      s().stopMoving()
    },
    'move a group': async () => {
      const member = some((i) => i.groupId)
      if (!member) return
      s().pick(member.id)
      const [dx, dy] = [between(-0.6, 0.6), between(-0.1, 0.1)]
      s().nudgeMany(Object.fromEntries(s().selectedIds.map((id) => [id, [dx, dy, 0]])))
    },
    rotate: () => ((i) => i && s().rotateBy(i.id, pick([15, 90, 180])))(some((i) => 'rotation' in i && !i.facing)),
    resize: () => {
      const i = some(furniture)
      s().update(i.id, { size: i.size.map((v) => Math.round(v * between(0.7, 1.3) * 1000) / 1000) })
    },
    'raise a desk': () =>
      ((i) => i && s().update(i.id, { size: [i.size[0], between(0.65, 1.2), i.size[2]] }))(
        some((i) => i.type === 'standingDesk'),
      ),
    options: () => {
      const i = some((x) => furniture(x) && FURNITURE[x.type].optionSpecs.some((o) => o.kind !== 'text'))
      const o = pick(FURNITURE[i.type].optionSpecs.filter((x) => x.kind !== 'text'))
      const now = i.options[o.key] ?? FURNITURE[i.type].options[o.key]
      const next = o.kind === 'toggle' ? !now : o.kind === 'chips' ? pick(o.choices).id : pick([o.min, o.max])
      s().update(i.id, { options: { ...i.options, [o.key]: next } })
    },
    'paint a piece': () =>
      s().update(some(furniture).id, { finish: { body: color(), metal: color(), fabric: color() } }),
    delete: () => s().removeMany([some((i) => i.type !== 'diningTable').id]),
    'delete several': () =>
      s().removeMany([some(() => true), some(onFloor), some(() => true)].filter(Boolean).map((i) => i.id)),
    undo: () => s().undo(),
    'undo several': async () => {
      for (let k = 0; k < 4; k++) {
        s().undo()
        if (random() < 0.5) await frame()
      }
    },
    redo: () => s().redo(),
    paste: async () => {
      const i = some(() => true)
      s().select(i.id)
      s().copy(i.id)
      s().paste()
      await frame()
      const { movingId } = s()
      if (movingId) s().update(movingId, { at: elsewhere(i) })
      s().stopMoving()
    },
    group: () => {
      s().selectMany([some(() => true), some(() => true), some(() => true)].map((i) => i.id))
      s().group()
    },
    ungroup: () => ((i) => i && (s().pick(i.id), s().ungroup()))(some((i) => i.groupId)),
    select: () => (random() < 0.3 ? s().select(null) : s().pick(some(() => true).id)),
    lamp: () => {
      const i = some((x) => x.kind === 'lamp')
      if (i)
        s().update(i.id, pick([{ on: !i.on }, { brightness: between(0.2, 2) }, { warmth: 4000 }, { color: color() }]))
    },
    cord: () => ((i) => i && s().update(i.id, { drop: between(0.1, 1.4) }))(some((i) => PENDANTS.includes(i.type))),
    'automatic cord': () => ((i) => i && s().update(i.id, { drop: undefined }))(some((i) => i.drop !== undefined)),
    plant: () => {
      const i = some((x) => x.kind === 'plant')
      if (i)
        s().update(
          i.id,
          pick([{ scale: between(0.6, 1.6) }, { pot: pick(catalog.POTS).id }, { potSize: pick([6, 8, 12, 'auto']) }]),
        )
    },
    artwork: () => {
      const i = some((x) => x.kind === 'artwork')
      const style = pick(catalog.FRAME_STYLES).id
      if (i)
        s().update(
          i.id,
          pick([
            { size: { preset: 'custom', w: between(0.2, 0.9), h: between(0.2, 0.9) } },
            { frame: { style, color: color(), mat: pick(catalog.MAT_WIDTHS) } },
            { image: pick(images) },
            { fit: i.fit === 'cover' ? 'contain' : 'cover' },
          ]),
        )
    },
    'new furniture': () => {
      const type = pick(Object.keys(FURNITURE))
      const f = FURNITURE[type]
      const at = f.mount === 'wall' ? wall() : { at: [4, f.mount === 'ceiling' ? 2.6 : 0, 1.5] }
      return place({ ...base(), kind: 'furniture', type, size: f.size, finish: f.finish, options: f.options, ...at })
    },
    'new lamp': () => {
      const type = pick(Object.keys(catalog.LAMPS))
      const l = catalog.LAMPS[type]
      const at = l.mount === 'wall' ? wall() : { at: [4, l.mount === 'ceiling' ? 2.6 : 0, 1.5] }
      return place({ ...base(), kind: 'lamp', type, on: true, brightness: 1, warmth: 2700, color: l.color, ...at })
    },
    'new plant': () => {
      const species = pick(Object.keys(catalog.PLANTS))
      const p = catalog.PLANTS[species]
      const at = p.mount === 'wall' ? wall() : { at: [4, p.mount === 'ceiling' ? 2.6 : 0, 1.5] }
      return place({ ...base(), kind: 'plant', species, pot: p.pot, scale: 1, ...at })
    },
    finishes: () => {
      const { floors, bathTile, shower } = s().finishes
      s().setFinishes(
        pick([
          { floors: { ...floors, main: pick(['walnut', 'herringbone', 'concrete', 'oakLight']) } },
          { wallPaint: color() },
          { ceilingPaint: color() },
          { bathTile: { ...bathTile, color: color() } },
          { shower: { ...shower, screen: pick(['glass', 'curtain', 'open']) } },
          { hexBlend: !s().finishes.hexBlend },
        ]),
      )
    },
    'take a wall out': () => {
      const walls = Object.keys(plans.plan.walls.removable ?? {})
      const structure = s().finishes.structure ?? { removedWalls: [], raiseEntryCeiling: false }
      const id = pick([...walls, 'ceiling'])
      s().setFinishes({
        structure:
          id === 'ceiling'
            ? { ...structure, raiseEntryCeiling: !structure.raiseEntryCeiling }
            : {
                ...structure,
                removedWalls: walls.filter((w) => structure.removedWalls.includes(w) !== (w === id)),
              },
      })
    },
  }

  const names = Object.keys(edits)
  let turn = 0
  window.__step = async (allowed) => {
    // Each kind in turn, then at random.
    const name = turn < names.length ? names[(turn + SEED0) % names.length] : pick(names)
    turn++
    const before = window.__frames
    const start = s().items
    await edits[name]()
    await quiet()
    const frames = window.__frames - before
    const once = look()
    shadows.requestShadowUpdate(3)
    await quiet()
    const extra = compare(once, look(), allowed.extra)
    // A gliding desk may stop up to 0.5 mm short of its height, where a new one starts exactly on it.
    let shortOfHeight = false
    window.__scene.traverse((o) => (shortOfHeight ||= Math.abs(o.position.y) > 1e-6 && Math.abs(o.position.y) < 5e-4))
    // Every item again, from nothing. Not loaded: neither history nor saving sees it.
    const { items } = s()
    store.setState({ loaded: false, items: [] })
    await quiet(3)
    store.setState({ loaded: true, items })
    await quiet()
    const rebuilt = shortOfHeight ? '' : compare(once, look(), allowed.rebuilt)
    const was = new Map(start.map((i) => [i.id, i]))
    const changed = items.filter((i) => was.get(i.id) !== i).map((i) => i.type ?? i.species ?? i.kind)
    return { name, frames, extra, rebuilt, changed: changed.slice(0, 5), selected: s().selectedIds.length }
  }
  const SEED0 = Math.abs(seed)
  await quiet()
}

/** The example's layout with what it lacks: a table, lamps of each mount, a TV playing a video. */
function layout() {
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

for (const [i, [name, query]] of Object.entries(VIEWS)
  .slice(0, process.env.EDITS ? undefined : 1)
  .entries())
  test(`the frame an edit draws is complete: ${name}`, async ({ page }) => {
    test.setTimeout(60_000 + EDITS * 4000)
    const errors = watchErrors(page)
    writeFileSync(layoutFile('test-one-frame'), JSON.stringify(layout()))
    await page.route(/youtube-nocookie\.com/, (r) => r.fulfill({ contentType: 'text/html', body: '' }))
    await page.goto(`${appUrl(BASE_URL)}&${query}&decor=test-one-frame&dims=0`)
    await page.waitForFunction(() => window.__edit?.decor.getState().items.length, null, { timeout: 60000 })
    await page.waitForLoadState('networkidle')
    await page.evaluate(install, SEED * 1000 + i * 17)
    const wrong = []
    const kinds = {}
    for (let k = 0; k < EDITS; k++) {
      const r = await page.evaluate((allowed) => window.__step(allowed), PIXELS)
      ;(kinds[r.name] ??= []).push(r.frames)
      if (r.extra || r.rebuilt) wrong.push({ k, ...r })
      if (process.env.EDITS && (r.extra || r.rebuilt)) console.log(name, k, JSON.stringify(r))
    }
    if (process.env.EDITS) console.log(name, JSON.stringify(kinds))
    expect(wrong).toEqual([])
    expect(errors).toEqual([])
  })
