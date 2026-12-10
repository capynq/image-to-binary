/** `stale`: the artwork is out of date and nothing will refresh it; its dot stays hollow like `idle`. */
export type StatusChipState = 'idle' | 'busy' | 'ready' | 'stale' | 'attention'

export interface StatusChipProps {
  readonly label: string
  readonly state: StatusChipState
}

/**
 * The studio status as a small visible chip. It is hidden from assistive technology because the
 * studio's live region speaks the same transitions. The state is always written out in the label,
 * so the coloured dot is never its only cue.
 */
export function StatusChip({ label, state }: StatusChipProps) {
  return (
    <span className="status-chip" data-state={state} aria-hidden="true">
      <span className="status-dot" />
      <span className="status-text">{label}</span>
    </span>
  )
}
