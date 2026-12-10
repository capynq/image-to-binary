import { useId } from 'react'
import { copy, sampleText } from './copy'
import type { CompareSample } from './manifest'
import SampleThumbnail from './SampleThumbnail'
import type { GifSupport } from './useGifSupport'

interface SamplePickerProps {
  readonly samples: ReadonlyArray<CompareSample>
  readonly selected: string
  readonly support: GifSupport
  readonly onSelect: (id: string) => void
}

export default function SamplePicker({ samples, selected, support, onSelect }: SamplePickerProps) {
  const headingId = useId()
  const groupName = useId()
  return (
    <section className="cmp-picker" aria-labelledby={headingId}>
      <h2 id={headingId} className="cmp-picker-heading">
        {copy.picker.heading}
      </h2>
      <div className="cmp-samples" role="radiogroup" aria-labelledby={headingId}>
        {samples.map((sample) => (
          <label key={sample.id} className="cmp-sample">
            <input
              className="cmp-sample-input"
              type="radio"
              name={groupName}
              value={sample.id}
              checked={sample.id === selected}
              onChange={() => onSelect(sample.id)}
            />
            <span className="cmp-thumb-frame">
              <SampleThumbnail sample={sample} support={support} />
            </span>
            <span className="cmp-sample-name">{sampleText(sample.id).name}</span>
          </label>
        ))}
      </div>
    </section>
  )
}
