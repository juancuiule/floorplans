import { create } from 'zustand'
import { createLayout, deleteLayout, listLayouts, readOtherPlan, renameLayout, type LayoutInfo } from './api'
import type { DecorFile } from '../model/decor'
import type { Plan } from '../model/plan'
import { serialize } from './layoutFile'
import { fitLayout } from './transfer'
import { launch } from '../project/launch'
import { plan } from '../project/plan'
import { committedItems, flushSave, MAIN_SLUG, useDecor, withoutSaving } from './store'

// Client side of the layouts API (server/layouts.ts): the list for the menu
// and the actions on it. Switching itself lives in the decor store.

export type { LayoutInfo }

interface LayoutsState {
  list: LayoutInfo[]
  error: string | null
  refresh: () => Promise<void>
  /** Saves the editor's current state as a new layout and switches to it. */
  saveAs: (name: string) => Promise<void>
  /** Copies another plan's current layout, fitted to this plan, as a new layout, and switches to it. */
  bringFrom: (plan: string, name: string) => Promise<void>
  rename: (slug: string | null, name: string) => Promise<void>
  remove: (slug: string | null) => Promise<void>
}

const NOT_SAVED = 'Your last changes could not be saved yet. Try again once they are.'

/** The actions below start from the saved layouts, so the open one has to be saved first. */
async function saveFirst() {
  if (!(await flushSave())) throw new Error(NOT_SAVED)
}

export const useLayouts = create<LayoutsState>((set, get) => ({
  list: [],
  error: null,
  refresh: async () => {
    try {
      set({ list: await listLayouts(), error: null })
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) })
    }
  },
  saveAs: async (name) => {
    try {
      await saveFirst()
      const d = useDecor.getState()
      if (!d.loaded) throw new Error('This layout is not loaded yet')
      // Group names travel with the copy; the server writes the new name.
      const data = JSON.parse(serialize(committedItems(d), d.finishes, '', d.groupNames))
      const { slug } = await createLayout(name, data)
      await useDecor.getState().switchLayout(slug)
      await get().refresh()
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) })
    }
  },
  bringFrom: async (other, name) => {
    try {
      await saveFirst()
      const read = await readOtherPlan(other)
      const data = fitLayout(read.layout as DecorFile, read.plan as Plan, plan)
      const { slug } = await createLayout(name, data)
      await useDecor.getState().switchLayout(slug)
      await get().refresh()
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) })
    }
  },
  rename: async (slug, name) => {
    try {
      if (slug === useDecor.getState().layout) await saveFirst()
      // A save under way would put the old file back; what changes meanwhile is saved to the new one.
      let from = useDecor.getState()
      const out = await withoutSaving(() => {
        from = useDecor.getState()
        return renameLayout(slug, name)
      })
      if (slug === useDecor.getState().layout) useDecor.getState().renamed(out.slug, out.name, from)
      if (slug === useDecor.getState().compareWith) useDecor.getState().setCompareWith(out.slug)
      await get().refresh()
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) })
    }
  },
  remove: async (slug) => {
    try {
      const d = useDecor.getState()
      if (slug === d.layout) {
        // Leave it first so no pending save writes it back.
        if (slug === MAIN_SLUG) throw new Error('The current layout cannot be deleted')
        if (!(await d.switchLayout(MAIN_SLUG))) throw new Error(NOT_SAVED)
      }
      await deleteLayout(slug)
      if (useDecor.getState().compareWith === slug) useDecor.getState().setCompareWith(undefined)
      await get().refresh()
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) })
    }
  },
}))

// Another tab (or Claude) added, removed or wrote a layout: keep the list fresh.
if (import.meta.hot) {
  import.meta.hot.on('layouts:changed', (data: { space: string; plan: string }) => {
    if (data.space === launch.space && data.plan === plan.id) void useLayouts.getState().refresh()
  })
}
