import { useId } from 'react'
import { CREDIT_LINKS, STUDIO_URL } from './compare.constants'
import { copy } from './copy'

export default function CompareFooter() {
  const headingId = useId()
  return (
    <footer className="cmp-footer" aria-labelledby={headingId}>
      <div className="cmp-footer-credits">
        <h2 id={headingId} className="cmp-footer-heading">
          {copy.credits.heading}
        </h2>
        <ul className="cmp-credits">
          {copy.credits.items.map((item) => {
            const link = CREDIT_LINKS[item.id]
            return (
              <li key={item.id}>
                {link === undefined ? (
                  <span className="cmp-credit-title">{item.title}</span>
                ) : (
                  <a className="cmp-credit-title" href={link} rel="noreferrer">
                    {item.title}
                  </a>
                )}{' '}
                {item.detail}
              </li>
            )
          })}
        </ul>
        <p className="cmp-footer-note">{copy.credits.note}</p>
      </div>
      <a className="cmp-button cmp-button-primary" href={STUDIO_URL}>
        {copy.credits.studio}
      </a>
    </footer>
  )
}
