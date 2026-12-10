import { BRAND_MARK, STUDIO_URL } from './compare.constants'
import { copy } from './copy'

export default function CompareHeader() {
  return (
    <header className="cmp-header">
      <a className="cmp-brand" href={STUDIO_URL} aria-label={copy.brandHome}>
        <span className="cmp-brand-mark" aria-hidden="true">
          {BRAND_MARK}
        </span>
        <span>{copy.brand}</span>
      </a>
      <a className="cmp-button cmp-button-secondary" href={STUDIO_URL}>
        {copy.openStudio}
      </a>
    </header>
  )
}
