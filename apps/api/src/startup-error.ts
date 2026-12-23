import { logText } from '@builtiz/db';

const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)[^@\s/]+@/gi;
const SECRET_QUERY = /([?&](?:password|pass|token|secret|key|sslpassword|access_token|refresh_token|client_secret|api_key|webhook_secret)=)[^&\s]*/gi;

/** One bounded startup line: keep the reason, never a query's values or connection credentials. */
export function startupErrorLine(service: 'api' | 'worker' | 'video-worker' | 'migrate' | 'await-migrations', error: unknown): string {
  const detail = logText(error)
    .replace(URL_CREDENTIALS, '$1[redacted]@')
    .replace(SECRET_QUERY, '$1[redacted]')
    .replace(/\s+/g, ' ')
    .slice(0, 300);
  return `[${service}] failed to start: ${detail}`;
}
