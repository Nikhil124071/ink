/** True when Google says an API is switched off for the Cloud project. */
export function isApiDisabled(e: unknown) {
  const m = (e as Error)?.message ?? '';
  return /has not been used in project|is disabled|SERVICE_DISABLED/i.test(m);
}

/** Link that opens the "Enable" page for a Google API in the right Cloud project. */
export function enableApiUrl(api: string) {
  const project = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').split('-')[0];
  return `https://console.cloud.google.com/apis/library/${api}${project ? `?project=${project}` : ''}`;
}
