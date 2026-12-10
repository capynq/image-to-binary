import { useState } from 'react'
import { DEFAULT_TECHNIQUE, STAGE_ELEMENT_ID } from './compare.constants'
import type { TechniqueId } from './compare.constants'
import CompareFooter from './CompareFooter'
import CompareHeader from './CompareHeader'
import CompareHero from './CompareHero'
import CompareStage from './CompareStage'
import { copy } from './copy'
import HowItWorks from './HowItWorks'
import PickerPlaceholder from './PickerPlaceholder'
import SamplePicker from './SamplePicker'
import StagePlaceholder from './StagePlaceholder'
import { resolveTechnique } from './techniques'
import { useGifSupport } from './useGifSupport'
import { useManifest } from './useManifest'

export default function ComparePage() {
  const manifest = useManifest()
  const support = useGifSupport()
  const [chosenSample, setChosenSample] = useState<string | null>(null)
  const [technique, setTechnique] = useState<TechniqueId>(DEFAULT_TECHNIQUE)
  const [showFlicker, setShowFlicker] = useState(false)

  const samples = manifest.status === 'ready' ? manifest.manifest.samples : []
  const sample = samples.find((entry) => entry.id === chosenSample) ?? samples[0]
  const loading = manifest.status === 'loading'
  const status = manifest.status === 'failed' ? copy.status.failed : copy.status.empty

  return (
    <>
      <a className="cmp-skip" href={`#${STAGE_ELEMENT_ID}`}>
        {copy.skipLink}
      </a>
      <CompareHeader />
      <main className="cmp-main">
        <div className="cmp-intro">
          <CompareHero />
          {loading ? <PickerPlaceholder /> : null}
          {sample === undefined ? null : (
            <SamplePicker
              samples={samples}
              selected={sample.id}
              support={support}
              onSelect={setChosenSample}
            />
          )}
        </div>
        {loading ? (
          <>
            <p className="cmp-visually-hidden" role="status">
              {copy.status.loading}
            </p>
            <StagePlaceholder />
          </>
        ) : sample === undefined ? (
          <p className="cmp-status" role={manifest.status === 'failed' ? 'alert' : 'status'}>
            {status}
          </p>
        ) : (
          <CompareStage
            key={sample.id}
            sample={sample}
            technique={resolveTechnique(sample, technique)}
            showFlicker={showFlicker}
            support={support}
            onTechnique={setTechnique}
            onFlicker={setShowFlicker}
          />
        )}
        <HowItWorks />
      </main>
      <CompareFooter />
    </>
  )
}
