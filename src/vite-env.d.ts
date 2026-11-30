/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Google OAuth 2.0 client ID (Web application). Enables real Google Chat. */
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  /** Your Google Workspace domain, e.g. "example.com". Members outside it count as external. */
  readonly VITE_WORKSPACE_DOMAIN?: string;
}
