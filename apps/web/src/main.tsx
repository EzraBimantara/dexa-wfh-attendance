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
const root = document.getElementById('root')
if (!root) throw new Error('Root aplikasi tidak ditemukan.')
createRoot(root).render(<StrictMode><QueryClientProvider client={queryClient}>
  <BrowserRouter><App /></BrowserRouter>
</QueryClientProvider></StrictMode>)
