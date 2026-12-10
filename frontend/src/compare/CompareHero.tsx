import { useId } from 'react'
import { copy } from './copy'

export default function CompareHero() {
  const headingId = useId()
  return (
    <section className="cmp-hero" aria-labelledby={headingId}>
      <h1 id={headingId} className="cmp-title">
        {copy.hero.title}
      </h1>
      <p className="cmp-lede">{copy.hero.lede}</p>
      <p className="cmp-follow">{copy.hero.follow}</p>
    </section>
  )
}
