import { useId } from 'react'
import { HOW_IT_WORKS_GLYPHS } from './compare.constants'
import { copy } from './copy'
import type { CardText } from './copy'

const cards: ReadonlyArray<CardText> = copy.how.cards

export default function HowItWorks() {
  const headingId = useId()
  return (
    <section className="cmp-how" aria-labelledby={headingId}>
      <h2 id={headingId} className="cmp-section-heading">
        {copy.how.heading}
      </h2>
      <ul className="cmp-how-list">
        {cards.map((card) => (
          <li key={card.id} className="cmp-how-item">
            <span className="cmp-how-glyph" aria-hidden="true">
              {HOW_IT_WORKS_GLYPHS[card.id] ?? ''}
            </span>
            <h3 className="cmp-how-title">{card.title}</h3>
            <p className="cmp-how-body">{card.body}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}
