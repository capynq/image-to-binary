import { BRAND_GLYPH } from './brand.constants'
import { fillTemplate } from './compare/template'
import { studioCopy } from './locales/studioCopy'
import { Button } from './ui'

export interface EmptyCanvasProps {
  readonly hasSource: boolean
  readonly isBusy: boolean
  readonly isOriginal: boolean
  readonly viewName: string
  readonly renderEnabled: boolean
  /** Artwork is being rendered or is queued to render after an edit. */
  readonly rendering: boolean
  readonly onOpen: () => void
  readonly onLoadDemo: () => void
  readonly onShowOriginal: () => void
  readonly onRender: () => void
}

/**
 * The canvas placeholder shown before an image is open or before the artwork is rendered. Before
 * any image is chosen it invites a drop where a fine pointer can drag files, and says that images
 * stay on this device.
 */
export function EmptyCanvas({
  hasSource,
  isBusy,
  isOriginal,
  viewName,
  renderEnabled,
  rendering,
  onOpen,
  onLoadDemo,
  onShowOriginal,
  onRender,
}: EmptyCanvasProps) {
  const copy = studioCopy.canvas
  return (
    <div className="empty-canvas">
      <span className="empty-glyph" aria-hidden="true">
        {BRAND_GLYPH}
      </span>
      <p>
        {!hasSource ? (
          <>
            <span className="pointer-fine-only">{copy.emptyPromptPointer}</span>
            <span className="pointer-coarse-only">{copy.emptyPrompt}</span>
          </>
        ) : isBusy ? (
          fillTemplate(copy.preparing, { view: viewName })
        ) : rendering && !isOriginal ? (
          copy.renderingArtwork
        ) : (
          fillTemplate(copy.notRendered, { view: viewName })
        )}
      </p>
      {!hasSource && (
        <div className="empty-actions">
          <Button variant="primary" onClick={onOpen}>
            {studioCopy.header.open}
          </Button>
          <Button variant="secondary" onClick={onLoadDemo}>
            {studioCopy.header.loadDemo}
          </Button>
        </div>
      )}
      {!hasSource && <p className="empty-note">{copy.localNote}</p>}
      {hasSource && !isBusy && isOriginal && (
        <Button variant="secondary" onClick={onShowOriginal}>
          {copy.showOriginal}
        </Button>
      )}
      {hasSource && !isBusy && !isOriginal && (
        <Button variant="secondary" disabled={!renderEnabled} onClick={onRender}>
          {copy.render}
        </Button>
      )}
    </div>
  )
}
