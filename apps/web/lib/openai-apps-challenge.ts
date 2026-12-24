const RESPONSE_HEADERS = {
  'cache-control': 'no-store',
  'content-type': 'text/plain; charset=utf-8',
  'x-content-type-options': 'nosniff',
} as const;

/**
 * OpenAI's directory verifies the MCP host by reading an exact token at a fixed address.
 * The response stays unavailable until the host receives the generated token through its environment.
 */
export function openAIAppsChallenge(method: 'GET' | 'HEAD', env: Record<string, string | undefined>): Response {
  const token = env.OPENAI_APPS_CHALLENGE;
  // A generated challenge is one printable token. Refuse whitespace, control characters and unbounded values so a
  // mistaken setting cannot turn this endpoint into arbitrary hosted text.
  if (!token || token.length > 2048 || !/^[\x21-\x7e]+$/.test(token)) {
    return new Response(method === 'HEAD' ? null : 'Not found', { status: 404, headers: RESPONSE_HEADERS });
  }
  return new Response(method === 'HEAD' ? null : token, { status: 200, headers: RESPONSE_HEADERS });
}
