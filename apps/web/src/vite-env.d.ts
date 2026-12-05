/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "live" or "mock" (default). Set in the repository root .env. */
  readonly VITE_QEDI_API?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
