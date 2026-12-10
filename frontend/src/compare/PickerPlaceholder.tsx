import { PLACEHOLDER_SAMPLE_IDS } from './compare.constants'
import { copy, sampleText } from './copy'

/**
 * The clip picker's shape while the manifest loads. Decorative: the real layout classes place it
 * exactly where the picker will render, and transparent copy sizes each bar like the loaded text.
 */
export default function PickerPlaceholder() {
  return (
    <div className="cmp-picker cmp-placeholder" aria-hidden="true">
      <div className="cmp-picker-heading">
        <span className="cmp-bone">{copy.picker.heading}</span>
      </div>
      <div className="cmp-samples">
        {PLACEHOLDER_SAMPLE_IDS.map((id) => (
          <div key={id} className="cmp-sample">
            <span className="cmp-thumb-frame cmp-bone" />
            <span className="cmp-sample-name">
              <span className="cmp-bone">{sampleText(id).name}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
