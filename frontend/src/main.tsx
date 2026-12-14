import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist/index.css'
import './index.css'
import App from './App'
import { ThemeProvider } from './context/ThemeContext'
import { installChunkErrorRecovery, registerServiceWorker } from './lib/registerServiceWorker'

installChunkErrorRecovery()
registerServiceWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </StrictMode>,
)
