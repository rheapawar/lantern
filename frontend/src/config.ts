export type ApiMode = 'mock' | 'live'

export const API_MODE: ApiMode = import.meta.env.VITE_API_MODE === 'live' ? 'live' : 'mock'

// In mock mode requests go to the same base URL; MSW intercepts them before they leave the browser.
export const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000'
