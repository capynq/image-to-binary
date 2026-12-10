import { fillTemplate } from './compare/template'
import { studioCopy } from './locales/studioCopy'
import { formatBytes } from './useImportFlow'
import type { StudioSnapshot } from './processing/types'
import { MetadataList } from './ui'
import type { MetadataItem } from './ui'

export type MetadataSource = Pick<StudioSnapshot, 'metadata' | 'original' | 'preview'>

/**
 * The open image's names, sizes and dimensions in full, inside a native disclosure that starts
 * closed. Nothing is rendered while no image is open, so no empty list stays in the document.
 */
export function MetadataSection({ metadata, original, preview }: MetadataSource) {
  if (metadata === null) return null
  const copy = studioCopy.metadata
  const pixels = (width: number, height: number) => fillTemplate(copy.pixels, { width, height })
  const items: MetadataItem[] = [
    { label: copy.filename, value: metadata.name },
    { label: copy.dimensions, value: pixels(metadata.width, metadata.height) },
    ...(metadata.inputBytes === undefined
      ? []
      : [{ label: copy.fileSize, value: formatBytes(metadata.inputBytes) }]),
    {
      label: copy.source,
      value: metadata.source === 'demo' ? copy.sources.demo : copy.sources.file,
    },
    ...(original === null
      ? []
      : [{ label: copy.originalPreview, value: pixels(original.width, original.height) }]),
    ...(preview === null
      ? []
      : [{ label: copy.artworkPreview, value: pixels(preview.width, preview.height) }]),
  ]
  return (
    <details className="control-section details-section">
      <summary className="details-summary">{studioCopy.inspector.sections.details}</summary>
      <MetadataList items={items} />
    </details>
  )
}
