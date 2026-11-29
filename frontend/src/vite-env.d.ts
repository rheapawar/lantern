/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_MODE?: 'mock' | 'live'
  readonly VITE_API_BASE_URL?: string
  readonly VITE_AUTH_MODE?: 'dev' | 'oidc'
  readonly VITE_OIDC_DOMAIN?: string
  readonly VITE_OIDC_CLIENT_ID?: string
  readonly VITE_OIDC_AUDIENCE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
