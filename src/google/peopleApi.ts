import { ChatApiError } from './chatApi';
import { isApiDisabled } from './googleError';

/**
 * Display names for Chat users. Chat calls people `users/{id}`; the People API knows
 * the same person as `people/{id}`. Works for colleagues in your Workspace directory;
 * clients outside it stay unnamed. Failures are cached so we don't keep retrying.
 */
const cache = new Map<string, string | null>();
let disabled = false;

export async function getNames(token: string, userIds: string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(userIds)].filter((id) => id.startsWith('users/') && !cache.has(id));
  if (wanted.length && !disabled) {
    for (let i = 0; i < wanted.length; i += 50) {
      const chunk = wanted.slice(i, i + 50);
      const q = new URLSearchParams({ personFields: 'names', sources: 'DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE' });
      chunk.forEach((id) => q.append('resourceNames', id.replace('users/', 'people/')));
      try {
        const res = await fetch(`https://people.googleapis.com/v1/people:batchGet?${q}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const body = await res.json();
        if (!res.ok) throw new ChatApiError(res.status, body?.error?.message ?? res.statusText);
        for (const r of body.responses ?? []) {
          const id = String(r.requestedResourceName ?? '').replace('people/', 'users/');
          cache.set(id, r.person?.names?.[0]?.displayName ?? null);
        }
      } catch (e) {
        if (isApiDisabled(e)) disabled = true;
        chunk.forEach((id) => cache.has(id) || cache.set(id, null));
      }
    }
  }
  const out = new Map<string, string>();
  for (const id of userIds) {
    const n = cache.get(id);
    if (n) out.set(id, n);
  }
  return out;
}

export function peopleApiDisabled() {
  return disabled;
}
