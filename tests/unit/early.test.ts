import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readLayout, readPlan, setScope } from '../../src/decor/api'
import { LAYOUT_SLUG } from '../../src/model/layoutNames'
import { askEarly } from '../../src/project/early'
import { readLaunch } from '../../src/project/launch'
import { ID } from '../../server/storage'

// The requests the HTML makes for a home in 3D must be the ones the app would
// make, and be used by it: a difference would download something twice.

const FILES = ['/assets/App-1.js', '/assets/App-1.css', '/assets/controls-1.js']
/** As in the page: from its source text, so it cannot lean on this module's imports. */
const inline = new Function(`return (${askEarly})`)() as typeof askEarly

let asked: string[]
let answer: (url: string) => Promise<Response>

beforeEach(() => {
  asked = []
  answer = async (url) => new Response(JSON.stringify({ url }))
  vi.stubGlobal('fetch', (url: string) => {
    asked.push(url)
    return answer(url)
  })
  sessionStorage.clear()
  document.head.replaceChildren()
  delete window.__early
})

const open = (search: string) => inline(search, ID, LAYOUT_SLUG, FILES)
/** What main.tsx and the decor store read when the app starts. */
async function start(search: string) {
  const { space, plan, layout } = readLaunch(search)
  const opened = await readPlan(space!, plan!)
  setScope(space!, plan!)
  return [opened, await readLayout(layout ?? null)]
}
const links = () => [...document.head.querySelectorAll('link')].map((l) => [l.rel, l.getAttribute('href')])

describe('early requests', () => {
  it.each(['?space=s1&plan=loft', '?space=s1&plan=loft&decor=wall-bed&view=top', '?space=s1&plan=loft&decor=Not/ok'])(
    'asks for the code, plan and layout of %s, and the app asks for nothing again',
    async (search) => {
      const expected = await start(search)
      const without = asked.splice(0)

      open(search)
      expect(asked).toEqual(without)
      expect(links()).toEqual([
        ['modulepreload', FILES[0]],
        ['preload', FILES[1]],
        ['modulepreload', FILES[2]],
      ])
      expect(await start(search)).toEqual(expected)
      expect(asked).toEqual(without)
    },
  )

  it.each([
    '',
    '?space=s1',
    '?plan=loft',
    '?space=s1&plan=loft&edit=floorplan',
    '?space=S1&plan=loft',
    '?space=s1&plan=../x',
  ])('asks for nothing on a page without the 3D app: %s', (search) => {
    const l = readLaunch(search)
    expect(l.space && l.plan && !l.floorplanEditor).toBeFalsy()
    open(search)
    expect(asked).toEqual([])
    expect(links()).toEqual([])
  })

  it('uses an answer once: reading the layout again asks the server again', async () => {
    open('?space=s1&plan=loft')
    await start('?space=s1&plan=loft')
    await readLayout(null)
    expect(asked.filter((u) => u.endsWith('/decor'))).toHaveLength(2)
  })

  it('leaves the layout to the app after the first time in a tab, so it cannot overtake a save', () => {
    open('?space=s1&plan=loft')
    asked = []
    open('?space=s1&plan=loft&decor=wall-bed')
    expect(asked).toEqual(['/api/spaces/s1/plans/loft'])
    open('?space=s1&plan=other')
    expect(asked).toContain('/api/spaces/s1/plans/other/decor')
  })

  it.each([
    ['a server that does not answer', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a missing plan', async () => new Response('{"message":"No such plan"}', { status: 404 })],
  ])('reports %s as without early requests', async (_, failing) => {
    answer = failing
    const outcome = async () => {
      const plan = await readPlan('s1', 'loft').catch((e: unknown) => e)
      setScope('s1', 'loft')
      return [plan, await readLayout(null)]
    }
    const expected = await outcome()
    expect(expected[0]).toBeInstanceOf(Error)
    open('?space=s1&plan=loft')
    expect(await outcome()).toEqual(expected)
  })
})
