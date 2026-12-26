import { useState } from 'react'
import { launch, links } from '../project/launch'
import './saving.css'

/** Covers everything: the page, or the layout it shows, did not load, and an empty home would look like a real one. */
export function LoadFailed({ what, retry }: { what: 'layout' | 'page'; retry: () => Promise<void> | void }) {
  const [trying, setTrying] = useState(false)
  return (
    <main className="load-failed" role="alert">
      <h1>This {what} could not be loaded</h1>
      <p>
        The connection was lost or the server did not answer.
        {what === 'layout' && ' Your saved layout has not been touched.'}
      </p>
      <p>
        <button
          type="button"
          className="btn"
          disabled={trying}
          onClick={async () => {
            setTrying(true)
            await retry()
            setTrying(false)
          }}
        >
          {trying ? 'Trying…' : 'Try again'}
        </button>
        <a className="btn" href={launch.space ? links.space(launch.space) : links.home()}>
          Back to your plans
        </a>
      </p>
    </main>
  )
}
