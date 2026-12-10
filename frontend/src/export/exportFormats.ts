import { studioCopy } from '../locales/studioCopy'
import type { ExportFormat } from '../processing/types'

export interface ExportFormatWords {
  /** Label of the format choice control. */
  readonly choice: string
  /** Name used mid-sentence in status and button text. */
  readonly name: string
  /** Name used at the start of a sentence. */
  readonly lead: string
  /** Help text of the export section while this format is chosen. */
  readonly help: string
}

/** Formats in the order the choice control lists them. */
export const EXPORT_FORMATS: readonly ExportFormat[] = ['png', 'text', 'gif']

/** The formats a source offers: GIF needs an animation, so a still gets PNG and text only. */
export function exportFormatChoices(animated: boolean): readonly ExportFormat[] {
  return animated ? EXPORT_FORMATS : EXPORT_FORMATS.filter((format) => format !== 'gif')
}

export const EXPORT_FORMAT_WORDS: Readonly<Record<ExportFormat, ExportFormatWords>> = Object.freeze(
  studioCopy.exportFormats,
)
