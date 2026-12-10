import { describe, expect, it } from 'vitest'
import { studioStatusLabel, nextStatusAnnouncement } from './statusAnnouncement'
import type { StatusAnnouncementState } from './statusAnnouncement'
import { studioCopy } from './locales/studioCopy'

function at(status: string, exportStatus: StatusAnnouncementState['exportStatus']) {
  return { status, exportStatus, label: studioStatusLabel(status) }
}

describe('nextStatusAnnouncement', () => {
  it('keeps the label through export start, ready, failure and user cancel', () => {
    const ready = at('ready', 'idle')
    const exporting = nextStatusAnnouncement(ready, 'exporting', 'running')
    expect(exporting.label).toBe('Preview ready')
    expect(nextStatusAnnouncement(exporting, 'ready', 'ready').label).toBe('Preview ready')
    expect(nextStatusAnnouncement(exporting, 'error', 'failed').label).toBe('Preview ready')
    expect(nextStatusAnnouncement(exporting, 'cancelled', 'idle').label).toBe('Preview ready')
  })

  it('keeps a previous non-export label when an export runs over it', () => {
    const cancelledImport = at('cancelled', 'idle')
    const exporting = nextStatusAnnouncement(cancelledImport, 'exporting', 'running')
    expect(nextStatusAnnouncement(exporting, 'ready', 'ready').label).toBe('Operation cancelled')
  })

  it('speaks new work that supersedes an export', () => {
    const exporting = nextStatusAnnouncement(at('ready', 'idle'), 'exporting', 'running')
    expect(nextStatusAnnouncement(exporting, 'importing', 'idle').label).toBe('Importing image')
    expect(nextStatusAnnouncement(exporting, 'ready', 'idle').label).toBe('Preview ready')
  })

  it('speaks non-export cancellations', () => {
    const importing = at('importing', 'idle')
    expect(nextStatusAnnouncement(importing, 'cancelled', 'idle').label).toBe('Operation cancelled')
  })

  it('keeps the previous label on an error, which the role=alert panel announces alone', () => {
    const importing = at('importing', 'idle')
    expect(nextStatusAnnouncement(importing, 'error', 'idle').label).toBe(importing.label)
  })
})

describe('studioStatusLabel', () => {
  it('names every status with its locale label and treats anything else as ready', () => {
    expect(studioStatusLabel('idle')).toBe(studioCopy.status.idle)
    expect(studioStatusLabel('processing')).toBe(studioCopy.status.processing)
    expect(studioStatusLabel('error')).toBe(studioCopy.status.error)
    expect(studioStatusLabel('ready')).toBe(studioCopy.status.ready)
    expect(studioStatusLabel('unknown')).toBe(studioCopy.status.ready)
  })
})
