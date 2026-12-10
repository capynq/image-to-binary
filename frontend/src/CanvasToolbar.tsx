import type { Ref } from 'react'
import { CANVAS_HEADING_ID } from './CanvasToolbar.constants'
import type { ViewMode } from './comparisonGeometry'
import { studioCopy } from './locales/studioCopy'
import { StatusChip } from './StatusChip'
import type { StatusChipState } from './StatusChip'
import { Button, SegmentedChoice, StatusRegion } from './ui'
import type { SegmentedOption } from './ui'

export interface CanvasToolbarProps {
  /** Receives the heading, the studio's focus fallback. */
  readonly headingRef: Ref<HTMLHeadingElement>
  readonly heading: string
  /** Full text of a heading that may be cut short, shown as its tooltip. */
  readonly headingTitle?: string | undefined
  readonly statusLabel: string
  readonly statusState: StatusChipState
  /** The text of the studio's polite live region. */
  readonly announcement: string
  readonly viewOptions: readonly SegmentedOption<ViewMode>[]
  readonly view: ViewMode
  readonly onViewChange: (view: ViewMode) => void
  /** Offers a manual render; the owner sets it only while the artwork is stale and nothing renders. */
  readonly renderOffered: boolean
  readonly renderEnabled: boolean
  /** Receives the manual render button while it is offered, so focus can return to it. */
  readonly renderRef?: Ref<HTMLButtonElement> | undefined
  readonly onRender: () => void
}

/**
 * The slim row above the canvas: the focusable heading, a status chip, a manual render action that
 * appears only when the artwork would otherwise stay stale, and the view switch. The live region
 * here is the only announcer of studio work outside the export panel.
 */
export function CanvasToolbar({
  headingRef,
  heading,
  headingTitle,
  statusLabel,
  statusState,
  announcement,
  viewOptions,
  view,
  onViewChange,
  renderOffered,
  renderEnabled,
  renderRef,
  onRender,
}: CanvasToolbarProps) {
  const copy = studioCopy.canvas
  return (
    <div className="canvas-toolbar">
      <div className="canvas-title">
        <h1
          id={CANVAS_HEADING_ID}
          ref={headingRef}
          tabIndex={-1}
          data-focus-fallback="true"
          title={headingTitle}
        >
          {heading}
        </h1>
        <StatusChip label={statusLabel} state={statusState} />
        <StatusRegion className="visually-hidden">{announcement}</StatusRegion>
      </div>
      {renderOffered && (
        <Button
          ref={renderRef}
          variant="secondary"
          className="toolbar-render"
          disabled={!renderEnabled}
          onClick={onRender}
        >
          {copy.render}
        </Button>
      )}
      <SegmentedChoice
        legend={copy.viewLegend}
        className="view-toggle"
        columns={3}
        options={viewOptions}
        value={view}
        onChange={onViewChange}
      />
    </div>
  )
}
