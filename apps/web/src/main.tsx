import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { ApiError } from './api/errors'
import './styles/global.css'

const queryClient = new QueryClient({ defaultOptions: {
  queries: { retry: (count, error) => count < 1 && error instanceof ApiError &&
    (error.status === 0 || (error.status >= 500 && error.status !== 501)) },
  mutations: { retry: false },
} })
// Base path dari Vite, misalnya /<repo>/ di GitHub Pages; '/' saat dev dan hosting di root.
const BASENAME = import.meta.env.BASE_URL.replace(/\/$/, '')
const root = document.getElementById('root')
if (!root) throw new Error('Root aplikasi tidak ditemukan.')
createRoot(root).render(<StrictMode><QueryClientProvider client={queryClient}>
  {/* Router updates outside transitions: a session change and its redirect commit in the
      same render, so guards never see a cleared user on a stale private URL. */}
  <BrowserRouter basename={BASENAME} useTransitions={false}><App /></BrowserRouter>
</QueryClientProvider></StrictMode>)
