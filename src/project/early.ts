// The first requests of a home in 3D, made by the page's HTML instead of one
// after another by the app: its code, its plan and its layout download at the
// same time (docs/architecture.md, Startup). vite.config.ts writes askEarly()
// into the built index.html; the API client takes the answers (src/decor/api.ts).

declare global {
  interface Window {
    /** Requests under way since the HTML arrived, by URL, until someone takes them. */
    __early?: Record<string, Promise<Response>>
  }
}

/**
 * Asks for what the page at `search` needs if it is a plan in 3D (the rules of
 * readLaunch(); any other page asks for nothing). It runs inline, from its own
 * source text: it can use only its arguments and the browser.
 */
export function askEarly(search: string, id: RegExp, slug: RegExp, files: string[]) {
  const p = new URLSearchParams(search)
  const space = p.get('space') ?? ''
  const plan = p.get('plan') ?? ''
  if (!id.test(space) || !id.test(plan) || p.get('edit') === 'floorplan') return

  // Only downloaded: these modules read the plan when they run, so main.tsx still imports them after opening it.
  for (const href of files) {
    const link = document.createElement('link')
    link.rel = href.endsWith('.css') ? 'preload' : 'modulepreload'
    if (href.endsWith('.css')) link.as = 'style'
    link.crossOrigin = ''
    link.href = href
    document.head.append(link)
  }

  const early: Record<string, Promise<Response>> = (window.__early = {})
  const ask = (url: string) => {
    early[url] = fetch(url)
    // Whoever takes it reports the failure.
    early[url].catch(() => {})
  }
  const planUrl = `/api/spaces/${space}/plans/${plan}`
  ask(planUrl)

  // A reload may come while the page before it is still saving its last edit, and
  // an early read could overtake that save. So only the first time in this tab.
  const opened = `floorplan.opened:${space}/${plan}`
  try {
    const first = !sessionStorage.getItem(opened)
    sessionStorage.setItem(opened, '1')
    const layout = p.get('decor') ?? ''
    if (first) ask(`${planUrl}/decor${slug.test(layout) ? `?file=${layout}` : ''}`)
  } catch {
    /* storage blocked: the app asks for the layout when it starts */
  }
}

/** The answer to a GET of `url` asked for early, once: asking again is a new request. */
export function takeEarly(url: string): Promise<Response> | undefined {
  const answer = window.__early?.[url]
  delete window.__early?.[url]
  return answer
}
