# AI assistant connection: the study

As of 2 Dec 2026. Phase 1 (research) of the AI assistant connection slice, recipe step 4. Every claim has a source. Each is marked:

- **checked**: read or run in this session (the npm registry, this repo, our own boards);
- **reported**: found in a primary source by a research agent in this session, with the link, not re-read by the author;
- **not found**: no primary source said it.

References are ideas, never rules: our docs win. Postiz is a source of behaviour, never code.

## 1. The MCP specification, revision 2026-07-28

Latest dated revision: `2026-07-28` (reported: `LATEST_PROTOCOL_VERSION` in https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/schema/2026-07-28/schema.ts; changelog https://modelcontextprotocol.io/specification/2026-07-28/changelog).

What matters for us (reported, same changelog unless linked):

- **Stateless.** No protocol sessions, no `Mcp-Session-Id`, no `initialize` handshake. Each request carries the protocol version and client capabilities in `_meta`; `server/discover` is required. The GET stream and SSE resumption are gone; POSTs carry `Mcp-Method` and `Mcp-Name` headers (https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http). Good fit: one POST, one answer, through the web app's proxy.
- **No server-to-client requests.** Elicitation, sampling and roots now use multi round-trip requests: the server answers `resultType: "input_required"`, the client calls again with `inputResponses`. Form and URL elicitation remain; sensitive data must use URL mode (https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation).
- **Tasks** moved to an extension (`io.modelcontextprotocol/tasks`). We need none: every tool answers within a second.
- **Authorization** (https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization):
  - OAuth 2.1 with PKCE; Protected Resource Metadata (RFC 9728) is a MUST; clients send `resource` (RFC 8707); the server MUST check the token's audience and MUST NOT pass tokens on.
  - Client ID Metadata Documents (CIMD) are the way to register; Dynamic Client Registration (DCR) is deprecated, removable no earlier than the first revision on or after 2027-07-28 (https://modelcontextprotocol.io/specification/2026-07-28/deprecated).
  - Step-up: 403 with `WWW-Authenticate: Bearer error="insufficient_scope"`, all needed scopes in one challenge. Authorization servers SHOULD send `iss` (RFC 9207).
- **Tool annotations** are unchanged and untrusted by clients. Defaults: `readOnlyHint` false, `destructiveHint` true, `idempotentHint` false, `openWorldHint` true (https://modelcontextprotocol.io/specification/2026-07-28/server/tools).
- **No idempotency key for tool calls.** A client whose stream broke "MUST re-issue it as a new request with a new request ID". So a repeated call looks new to us; exactly once is our job.
- **Security best practices** cover confused deputy, token passthrough, SSRF (CIMD fetches a URL), mix-up attacks and localhost redirect impersonation; prompt injection is barely covered (https://modelcontextprotocol.io/docs/tutorials/security/security_best_practices).

## 2. The MCP TypeScript SDK v2

- Released 2026-07-27. `@modelcontextprotocol/server` 2.4.0 (2026-10-23), Apache-2.0, Node 20+ (reported: https://registry.npmjs.org/@modelcontextprotocol/server). Its dependencies are `zod ^4.2.0` and `@modelcontextprotocol/core` 2.4.0 (checked: `npm view`).
- `createMcpHandler(() => new McpServer(…))` makes a web-standard handler; the factory runs per request, so it is stateless. `toNodeHandler` adapts it to Node; Express, Hono and Fastify adapters exist, NestJS none (reported: https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/express.md).
- Default `legacy: 'stateless'` also answers 2025-era clients without sessions; `legacy: 'reject'` serves 2026-07-28 only (reported: …/docs/serving/legacy-clients.md). We keep the default: no host has been shown to speak 2026-07-28 yet (not found).
- Resource-server helpers: `requireBearerAuth({ verifier, requiredScopes, resourceMetadataUrl, expectedResource })`, `getOAuthProtectedResourceMetadataUrl`, `requireScopes` (reported: …/docs/serving/authorization.md).
- v1 (`@modelcontextprotocol/sdk` 1.32.2, MIT) gets fixes for at least six months after v2. About 13.9k stars, last push 30 Nov 2026 (reported).
- Zod: no package in this repo depends on zod today (checked); zod is in the approved dependency list (the 19 Nov dependency decision), so SDK v2 brings it at ^4.2 with no clash.

## 3. MCP Apps (the approval card)

- Stable 2026-01-26, extension `io.modelcontextprotocol/ui`; package `@modelcontextprotocol/ext-apps` 2.0.4 on `latest` (2.1.0 published an hour later but not tagged latest), peers on SDK v2 (reported: https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx). Licence: npm says MIT, the README says Apache-2.0; either fits AGPL-3.0, to be confirmed from the tarball at build.
- A tool names a `ui://` resource in `_meta.ui`; the card's buttons call tools through the host. A host MUST NOT list a tool with `visibility: ["app"]` to the model (checked: `specification/2026-01-26/apps.mdx`, lines 397 to 402). A host without MCP Apps does not know `visibility`, so the server must list such a tool only to hosts that declare the extension. Whether the model can read data the card receives is not found.
- Without MCP Apps, the tool behaves as a plain tool and its text is what the person sees (same source).
- Hosts with it (reported, community matrix https://modelcontextprotocol.io/extensions/client-matrix and vendor docs): Claude web and desktop, ChatGPT, VS Code (experimental, `chat.mcp.apps.enabled`), Grok Build (formerly Cursor), Antigravity's app. Without: Claude Code (terminal), Antigravity's CLI, Codex (app-server level only).
- Claude's directory: Community listings get no "MCP App entry points or embedded sites" (reported: https://claude.com/docs/connectors/verification). Whether an app still renders for a Community-listed or custom connector inside a chat is **not found**; the build checks it on a real Claude chat before relying on it.
- No approval-card example exists (not found); the closest starter is the "Budget Allocator" in ext-apps.

## 4. Better Auth: `@better-auth/mcp`, `@better-auth/cimd`

- Both exist, MIT. Version 1.7.27 of each peers on `better-auth ^1.7.27`, `@better-auth/core ^1.7.27` and `better-call ~1.4.5`; `@better-auth/mcp` depends on `@better-auth/oauth-provider ^1.7.27` and `jose` (checked: `npm view …@1.7.27`). Their `latest` (1.7.29) peers on `^1.7.29` (reported). So: the companions pin at exactly 1.7.27, beside our pinned core.
- `oauth-provider` 1.7.27 depends on `zod ^4.5.4` (checked), which also satisfies SDK v2's ^4.2.
- The old built-in `mcp` plugin and `oidcProvider` were removed in 1.7.0; `mcp()` is the OAuth provider (do not add `oauthProvider()` too). It needs the `jwt` plugin (`disabledPaths: ["/token"]`, `disableSettingJwtHeader: true`) and the options `loginPage`, `consentPage`, `resource`. DCR is never on unless asked (reported: https://github.com/better-auth/better-auth/blob/v1.7.27/docs/content/docs/plugins/mcp.mdx).
- Tables it adds (library names): `oauthClient`, `oauthAccessToken`, `oauthRefreshToken`, `oauthConsent`, `oauthClientAssertion`, `oauthResource`, `oauthClientResource`, `jwks`, and `deviceCode` for the device grant. A `schema` rename option exists for oauth-provider and jwt; for `deviceCode` it is not confirmed (reported).
- Endpoints: `/oauth2/authorize`, `/token`, `/consent`, `/continue`, `/introspect`, `/revoke`, `/userinfo`, `/end-session`, `/register` (only if enabled), and `/.well-known/oauth-authorization-server`, `/.well-known/openid-configuration`, `/.well-known/oauth-protected-resource` (reported: …/plugins/oauth-provider/reference.mdx).
- Refresh tokens rotate on every use; a replay revokes the family; 30-second reuse window. JWT access tokens cannot be revoked (default 3600 s) (reported: …/oauth-provider/tokens.mdx). So Disconnect cannot rely on token expiry: see the brief.
- The consent page is ours: verify the signed query (`verifyOAuthQueryParams`), post to `/oauth2/consent` (reported: …/oauth-provider/sign-in-flow.mdx).
- CIMD: `cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" })` with the Node transport from `@better-auth/cimd/node`, which guards against SSRF (reported: …/plugins/cimd.mdx).
- CLI: `oauthDeviceAuthorization({ verificationUri })` from oauth-provider gives a scoped, audience-bound token at `/oauth2/token`; the plain `deviceAuthorization()` gives a full sign-in session instead (reported: …/plugins/device-authorization.mdx). We use the first, so the CLI is one more assistant under the same rules.
- No NestJS recipe (not found); Express and Next.js only. Better Auth already runs inside our NestJS API, so this is the same mounting we have.

## 5. The hosts

Install paths and snippets below were assembled from each vendor's documented format (reported). Cursor's docs now redirect to Grok Build: "Cursor is now Grok Build" (https://grok.com/product/build; https://docs.grok.com/build/agents-window/mcp); the `cursor://` scheme and `.cursor/mcp.json` keep their names. Our page calls it "Grok Build (formerly Cursor)".

| Host | Add a remote server | Sign-in | Card (MCP Apps) | Asks before a write | One-click |
|---|---|---|---|---|---|
| Claude (web, desktop, Cowork, phone) | Customize > Connectors > Add custom connector | CIMD and DCR. CIMD only if metadata says `client_id_metadata_document_supported: true` and `"none"` in `token_endpoint_auth_methods_supported`. Callback `https://claude.ai/api/mcp/auth_callback`; 10 s limit on discovery, registration and token | Yes (web, desktop) | Per tool: Always allow, Needs approval, Blocked; grouped by annotations | Prefill link `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=…&connectorUrl=…` |
| Claude Code | `claude mcp add --transport http builtiz <url>` or `.mcp.json` with `"type": "http"`; plugins | CIMD and DCR; loopback callbacks on any port | No (terminal) | Permission prompts; rules `mcp__builtiz__<tool>` | Plugin install |
| ChatGPT | Plugins > Add custom MCP server; web only | OAuth; CIMD if the creator picks it; DCR "when configured" | Yes | "Write actions by default require confirmation" | Not found |
| Codex | `codex mcp add builtiz --url <url>`, `codex mcp login builtiz` | CIMD first, then DCR | App-server only | `default_tools_approval_mode = writes` asks for non-read-only tools | No |
| Grok Build (formerly Cursor) | `.cursor/mcp.json` `{"mcpServers":{"builtiz":{"url":…}}}` | DCR or a static client; CIMD not mentioned. Callbacks `https://www.cursor.com/agents/mcp/oauth/callback`, `http://localhost:8787/callback` | Yes | Asks before every MCP tool by default | `cursor://anysphere.cursor-deeplink/mcp/install?name=…&config=<base64>` |
| VS Code (Copilot) | `.vscode/mcp.json` `{"servers":{"builtiz":{"type":"http","url":…}}}` | Client id > CIMD (`https://vscode.dev/oauth/client-metadata.json`) > DCR. Callbacks `http://127.0.0.1:33418/`, `https://vscode.dev/redirect` | Experimental | Policy decides; annotations are not a grant | `vscode:mcp/install?<json>` |
| Antigravity | `mcp_config.json` `{"mcpServers":{"builtiz":{"serverUrl":…}}}`; MCP Store | Client id > CIMD (local only) > DCR; Remote Agents skip CIMD | Yes in the app, text in the CLI | Unconfigured tools run in Ask mode | MCP Store only |

Sources: https://claude.com/docs/connectors/building/authentication, https://claude.com/docs/connectors/getting-started, https://code.claude.com/docs/en/mcp, https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt, https://developers.openai.com/apps-sdk/reference, https://learn.chatgpt.com/docs/extend/mcp?surface=cli, https://docs.grok.com/build/agents-window/mcp/install-links, https://code.visualstudio.com/docs/agents/reference/mcp-configuration, https://antigravity.google/docs/mcp/.

Further facts that shape the design (reported):

- **Claude Code repeats a pending call once** on a new connection when the tool has `idempotentHint` or `readOnlyHint` (https://code.claude.com/docs/en/mcp). It is the only host that documents a retry. No write tool of ours sets `idempotentHint`.
- **Elicitation** is documented in Claude Code (form and URL), VS Code (form and URL) and Grok Build; Codex through code changes only (https://github.com/openai/codex/pull/17043); not found for Claude's hosted apps, ChatGPT, Antigravity.
- **Limits:** Claude allows 240 s per call and about 150,000 characters per result; its calls come from `160.79.104.0/21` (https://claude.com/docs/connectors/building/index). One address block for every Claude user matters for any limit counted by address.
- **Plans:** Claude Free allows one custom connector; on Team and Enterprise only Owners add one (https://claude.com/docs/connectors/custom/add-unlisted). ChatGPT writes need Business, Enterprise or Edu; Pro is read-only (help page above).
- **Claude directory:** submit from any paid plan at claude.ai/directory/manage; an automatic scan lists it as Community; Anthropic alone may make it Verified. Needed: HTTPS remote server, OAuth 2.0, every tool with a `title` and `readOnlyHint` or `destructiveHint`, a docs address, a privacy policy address, a support contact, an icon, 7 policy acknowledgments; MCP Apps need 3 to 5 screenshots (https://claude.com/docs/connectors/building/submission).
- **Plugins:** `.claude-plugin/plugin.json` (only `name` required), `skills/<name>/SKILL.md`, `.mcp.json` at the plugin root; a marketplace is `.claude-plugin/marketplace.json` in a public GitHub repo; install with `/plugin marketplace add owner/repo` then `/plugin install name@marketplace` (https://code.claude.com/docs/en/plugins-reference, https://code.claude.com/docs/en/plugins/marketplace-reference).
- **Meta Muse:** its developer CLI (Muse Code) takes remote MCP servers with OAuth (https://dev.meta.ai/docs/muse-code/extending.md); Meta AI Connectors are early access, application only (https://dev.meta.ai/products/connectors); whether a person can add any remote server in consumer Muse is not found. No Muse page in this slice (as the 2 Dec decision says).

## 6. How others let assistants in

All four connect an assistant by OAuth to one hosted address; an API key is only for scripts (reported).

| | Postiz | Buffer | Typefully | Okara |
|---|---|---|---|---|
| Connect | OAuth at `mcp.postiz.com/mcp-oauth-dynamic`, scopes `mcp:read`, `mcp:write`; tokens do not expire; also API key | OAuth at `mcp.buffer.com/mcp`, whole account; API key with tick-box permissions | OAuth at `mcp.typefully.com/mcp`; access follows the person's workspace role | OAuth; metadata lists `mcp:read`, `mcp:write`, `mcp:publish`, `mcp:spend` |
| Draft only? | No | No | No (role-based) | Publishing "off until you turn it on" (its own page) |
| Tools | About 22; one `integrationSchedulePostTool` drafts, schedules or publishes now | 17; `create_post` with `mode` `addToQueue`, `shareNow`, `shareNext`, `customScheduled`, or `saveToDraft` | "26 tools"; names not public | Not public |
| Safety | Advice: "a human in the loop"; no approval step | "Leave the approval prompts on"; `create_post` can publish at once | Publishing and deleting marked destructive so the host asks | Separate publish and spend permissions |
| Pages | About 22 per-assistant pages | Per-tool guides | One help page | One page with 7 tabs |

Sources: https://docs.postiz.com/mcp/introduction, https://postiz.com/mcp, https://github.com/gitroomhq/postiz-agent, https://developers.buffer.com/guides/integrations/mcp.md, https://buffer.com/mcp, https://support.typefully.com/en/articles/13128440-typefully-mcp-server, https://typefully.com/docs/api, https://okara.ai/.well-known/oauth-authorization-server, https://okara.ai/mcp. Consent screens: not found for any of the four (they are behind sign-in).

What it means for us:

- Nobody offers a drafts-only connection, and nobody holds a post for a yes that the model cannot fake. Separate permissions (Okara) and destructive annotations (Typefully) are the closest. A one-tool "draft, schedule or publish" (Postiz, Buffer) is what both vendors warn against: our post tools are separate.
- Postiz's own trackers show the cost of getting this wrong: posts sent several times (one sent 4 times in 17 s in Nov 2026) and failures shown as success (our 1 Dec research summary of its issues).

Our own boards: the v1 journeys board draws "An agent schedules a post" with every assistant post arriving as a draft for one-at-a-time approval by keyboard, no phone step and no batch approval (checked through a reader agent, 2 Dec). The 2 Dec decision replaces that journey; the board needs redrawing (see the hand-over, connected pieces). The design direction (Airy: one blue for approving) holds for the new screens.

Not studied: the Mobbin screens rule 1 of `apps/web/CLAUDE.md` asks for. Mobbin's tools are not in this session. The build session studies at least 10 screens for the permission screen, the approve-all list on a phone and the assistants page before designing them.

## 7. References (stars and last push on 2 Dec 2026)

MIT and Apache-2.0 fit inside AGPL-3.0 with notices kept. "None" grants no rights: read only.

| Reference | Stars | Last push | Licence | Use |
|---|---|---|---|---|
| https://github.com/modelcontextprotocol/typescript-sdk | 13,860 | 30 Nov 2026 | MIT, moving to Apache-2.0 | The SDK; resource-server helpers |
| https://github.com/modelcontextprotocol/ext-apps | 3,185 | 30 Nov 2026 | MIT, moving to Apache-2.0 | MCP Apps spec and starters |
| https://github.com/modelcontextprotocol/example-remote-server | 86 | 2 Dec 2026 | MIT | Official hosted server with sign-in |
| https://github.com/better-auth/better-auth (docs: plugins/mcp, cimd, oauth-provider) | 30,965 | 2 Dec 2026 | MIT | Our sign-in library; its docs are the best Better Auth MCP reference (no well-starred example found) |
| https://github.com/cloudflare/workers-oauth-provider | 1,905 | 25 Nov 2026 | MIT | How a token is bound to one resource |
| https://github.com/mcp-use/mcp-use | 11,045 | 2 Dec 2026 | MIT | MCP Apps framework, for patterns |
| https://github.com/typefully/typefully-plugin | 0 | 3 Sep 2026 | MIT | The smallest plugin: manifest plus `.mcp.json` |
| https://github.com/typefully/agent-skills | 66 | 27 Oct 2026 | MIT | A skill that loads reference files only when needed |
| https://github.com/MengTo/Skills (`write-like-meng-on-x`) | 8,930 | 2 Dec 2026 | MIT | Structure of a voice skill (below); never its text |
| https://github.com/coreyhaines31/marketingskills | 64,011 | 2 Dec 2026 | MIT | Packaging of a large skill set |
| https://github.com/Anishpras/build-in-public-skill | 2 | 9 Nov 2026 | MIT | Commits to drafts, a "facts" file of what is live, never posts (low stars: an idea, not proof) |
| https://github.com/gitroomhq/postiz-agent | 603 | 18 Nov 2026 | AGPL-3.0 | CLI plus skill plus multi-assistant plugin layout; behaviour only |
| https://github.com/trypostit/trypost | 1,606 | 2 Dec 2026 | AGPL-3.0 | "Same rules, same limits, same approvals" for agents; behaviour only |

Stars came from GitHub's search endpoint (reported).

**The voice skill's structure** (MengTo/Skills, MIT; structure only, reported): `SKILL.md`; `references/voice-profile.md`; `references/content-source-map.md`; `references/tweet-corpus.jsonl`; `scripts/update-tweet-corpus.mjs`. SKILL.md has: Start; Draft; Prevent repetition; Refresh the voice corpus; Hone the profile; Validate and commit. The person's own past posts are the evidence; a short profile sits on top (who is speaking, the sound, formats, things to avoid). The skill reads the profile, searches the past posts for the topic instead of loading them all, matches examples of the same format, never invents facts, offers several options, and checks a new draft against old posts for repetition.
