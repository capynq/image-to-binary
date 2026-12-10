import {
  BASELINE_VARIANT,
  DEFAULT_TECHNIQUE,
  PLACEHOLDER_SAMPLE_IDS,
  TECHNIQUE_TRAITS,
  TECHNIQUE_VARIANTS,
} from './compare.constants'
import { copy, sampleText, variantText } from './copy'
import { placeholderSummary } from './placeholderSummary'

const SAMPLE = sampleText(PLACEHOLDER_SAMPLE_IDS[0])
const VIEWS = [BASELINE_VARIANT, DEFAULT_TECHNIQUE].map((id) => ({ id, text: variantText(id, id) }))

/**
 * The stage card's shape while the manifest loads: title, technique choices and the two framed
 * views of the first clip. Decorative; it reuses the stage's layout classes so nothing moves when
 * the real stage replaces it, and its root class differs so tooling never mistakes it for the stage.
 * A summary bar holds typical summary text: one fixed-width line on wide screens, wrapping like the
 * loaded line where the chips are narrow.
 */
export default function StagePlaceholder() {
  return (
    <div className="cmp-stage-placeholder cmp-placeholder" aria-hidden="true">
      <div className="cmp-stage-head">
        <div className="cmp-stage-title">
          <div className="cmp-stage-heading">
            <span className="cmp-bone">{SAMPLE.name}</span>
          </div>
          <div className="cmp-stage-note">
            <span className="cmp-bone">{SAMPLE.note}</span>
          </div>
        </div>
        <div className="cmp-techniques">
          <div className="cmp-techniques-legend">
            <span className="cmp-bone">{copy.stage.techniqueLegend}</span>
          </div>
          <div className="cmp-technique-options">
            {TECHNIQUE_VARIANTS.map((id) => {
              const text = variantText(id, id)
              const { likeForLike } = TECHNIQUE_TRAITS[id]
              return (
                <div key={id} className="cmp-technique">
                  <span className="cmp-technique-step">
                    <span className="cmp-bone">{text.step}</span>
                  </span>
                  <span className="cmp-technique-name">
                    <span className="cmp-bone">{text.name}</span>
                  </span>
                  <span className="cmp-technique-summary">
                    <span
                      className={
                        likeForLike
                          ? 'cmp-bone cmp-bone-summary'
                          : 'cmp-bone cmp-bone-summary cmp-bone-summary-own'
                      }
                    >
                      {placeholderSummary(likeForLike)}
                    </span>
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      </div>
      <div className="cmp-views">
        {VIEWS.map(({ id, text }) => (
          <div key={id} className="cmp-view">
            <div className="cmp-view-caption">
              <span className="cmp-view-name">
                <span>
                  <span className="cmp-bone">{text.name}</span>
                </span>
              </span>
              <span className="cmp-view-description">
                <span className="cmp-bone">{text.description}</span>
              </span>
            </div>
            <div className="cmp-media-frame cmp-media-placeholder" />
          </div>
        ))}
      </div>
    </div>
  )
}
