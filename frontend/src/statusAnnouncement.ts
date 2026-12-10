import { useState } from 'react'
import { studioCopy } from './locales/studioCopy'
import type { ExportStatus } from './processing/types'

/** The short label of a studio status, as the toolbar chip shows it and the live region speaks it. */
export function studioStatusLabel(status: string): string {
  const copy = studioCopy.status
  switch (status) {
    case 'idle':
      return copy.idle
    case 'importing':
      return copy.importing
    case 'processing':
      return copy.processing
    case 'exporting':
      return copy.exporting
    case 'cancelled':
      return copy.cancelled
    case 'error':
      return copy.error
    case 'disposed':
      return copy.disposed
    default:
      return copy.ready
  }
}

export interface StatusAnnouncementState {
  readonly status: string
  readonly exportStatus: ExportStatus
  readonly label: string
}

/**
 * An export start, finish, failure or user cancel is spoken by the export panel, and an import or
 * preview error is spoken by its role=alert panel, so both keep the previous label. Import, preview
 * and supersession by a setting or source change are new work and speak their own label.
 */
export function nextStatusAnnouncement(
  previous: StatusAnnouncementState,
  status: string,
  exportStatus: ExportStatus,
): StatusAnnouncementState {
  const exportTransition =
    status === 'exporting' ||
    (previous.status === 'exporting' && (exportStatus !== 'idle' || status === 'cancelled'))
  const spokenByAlert = status === 'error'
  return {
    status,
    exportStatus,
    label: exportTransition || spokenByAlert ? previous.label : studioStatusLabel(status),
  }
}

/**
 * Returns the label of the studio's visually hidden live region. The region changes only for
 * non-export transitions, so the export lifecycle is never announced twice.
 */
export function useStatusAnnouncement(status: string, exportStatus: ExportStatus): string {
  const [state, setState] = useState<StatusAnnouncementState>(() => ({
    status,
    exportStatus,
    label: studioStatusLabel(status),
  }))
  if (state.status === status && state.exportStatus === exportStatus) return state.label
  const next = nextStatusAnnouncement(state, status, exportStatus)
  setState(next)
  return next.label
}
