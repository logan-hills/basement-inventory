import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import StudioLayout from './pages/StudioLayout'
import { setUpAirPrint } from './lib/airPrint'

setUpAirPrint()

// LiveKit's recorder opens ?studio=<overlay token>&url=…&token=… to send a seller's camera + banners to Facebook.
const q = new URLSearchParams(window.location.search)
const studio = q.get('studio')

createRoot(document.getElementById('root')!).render(
  studio
    ? <StudioLayout overlayToken={studio} url={q.get('url') ?? ''} token={q.get('token') ?? ''} />
    : <StrictMode>
        <App />
      </StrictMode>,
)
