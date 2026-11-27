import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { REDIRECT_URI } from './auth'

// Tokens live in per-origin storage, so always run on the redirect URI's origin
// (e.g. bounce localhost -> 127.0.0.1).
const appOrigin = new URL(REDIRECT_URI).origin
if (window.location.origin !== appOrigin) {
  window.location.replace(appOrigin + window.location.pathname + window.location.search)
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
