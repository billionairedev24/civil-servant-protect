/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * Where the API lives. Unset means the apps have no API to call and
   * screens show an error state instead of data — there is no fixture
   * mode. `same-origin` means the bundle serves the SPA itself.
   */
  readonly VITE_API_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
