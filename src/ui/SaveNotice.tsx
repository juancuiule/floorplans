import { useDecor } from '../decor/store'
import { Icon } from './icons'
import './saving.css'

/** Says when changes are not reaching the server, and when some were kept as a layout of their own. */
export function SaveNotice() {
  const late = useDecor((s) => s.saveLate)
  const keptAs = useDecor((s) => s.keptAs)
  const dismissKept = useDecor((s) => s.dismissKept)
  return (
    <div className="save-notice" role="status">
      {late && (
        <p className="banner">
          <Icon name="alert" size={14} />
          Your last changes are not saved yet. Trying again…
        </p>
      )}
      {keptAs !== null && (
        <p className="banner">
          <Icon name="alert" size={14} />
          <span>
            This layout was changed somewhere else, so your unsaved changes were kept as the layout “{keptAs}”.
          </span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={dismissKept}>
            <Icon name="close" size={14} />
          </button>
        </p>
      )}
    </div>
  )
}
