/**
 * Removes credentials from exported source before it is saved anywhere (§1 of the R3 directive).
 * Conservative: it is fine to over-redact a harmless string; it is not fine to leak a key.
 */
const PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED PRIVATE KEY]'],
  [/AIza[0-9A-Za-z_-]{35}/g, '[REDACTED GOOGLE API KEY]'],
  [/sk-ant-[A-Za-z0-9_-]{20,}/g, '[REDACTED ANTHROPIC KEY]'],
  [/sk-[A-Za-z0-9]{20,}/g, '[REDACTED API KEY]'],
  [/ya29\.[0-9A-Za-z_-]{20,}/g, '[REDACTED OAUTH TOKEN]'],
  [/1\/\/[0-9A-Za-z_-]{30,}/g, '[REDACTED REFRESH TOKEN]'],
  [/GOCSPX-[0-9A-Za-z_-]{20,}/g, '[REDACTED CLIENT SECRET]'],
  [/1000\.[0-9a-f]{32}\.[0-9a-f]{32}/g, '[REDACTED ZOHO TOKEN]'],
  [/https:\/\/chat\.googleapis\.com\/v1\/spaces\/[\w-]+\/messages\?[^\s'"`]+/g, '[REDACTED CHAT WEBHOOK]'],
  [/\b(Bearer)\s+[A-Za-z0-9._~+/-]{20,}=*/g, '$1 [REDACTED]'],
  // key = "value" / key: 'value' where the name says it is secret
  [/((?:api[_-]?key|apikey|secret|password|passwd|token|client[_-]?secret|private[_-]?key|access[_-]?key)\s*[:=]\s*)(['"`])([^'"`\n]{6,})\2/gi, '$1$2[REDACTED]$2'],
];

export function redactSecrets(source: string) {
  let out = source;
  let count = 0;
  for (const [re, rep] of PATTERNS)
    out = out.replace(re, (...m) => {
      count++;
      return rep.replace('$1', m[1] ?? '').replace('$2', m[2] ?? '');
    });
  return { source: out, redactions: count };
}
