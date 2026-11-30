/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Google OAuth 2.0 client ID (Web application). Enables real Google Chat. */
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  /** Workspace account added to every design space so the server can monitor it. */
  readonly VITE_CHAT_MONITOR_EMAIL?: string;
  /** Allow test personas in a deployed preview (never in production). */
  readonly VITE_ALLOW_DEV_USERS?: string;
}
