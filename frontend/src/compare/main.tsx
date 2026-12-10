import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MISSING_ROOT_MESSAGE, ROOT_ELEMENT_ID } from './compare.constants'
import ComparePage from './ComparePage'
import { copy } from './copy'
import './compare.css'

const root = document.getElementById(ROOT_ELEMENT_ID)

if (!root) {
  throw new Error(MISSING_ROOT_MESSAGE)
}

document.title = copy.documentTitle

createRoot(root).render(
  <StrictMode>
    <ComparePage />
  </StrictMode>,
)
