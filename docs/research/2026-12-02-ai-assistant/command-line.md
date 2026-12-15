# The command-line tool: what the research left open

As of 13 Dec 2026. Item 8 of the brief ("Use a terminal") and pull request 5 of `handover.md`, decided 4 Dec (plugin and tool in the public MIT repo `builtiz/plugins`, npm `builtiz`). This note answers what the research left open, says how the tool is built, and lists the connected pieces for the founder.

## Answers to the open questions

| Question | Answer | How it was checked |
|---|---|---|
| Does Better Auth 1.7.27 give an assistant's token, not a full sign-in, for a device code? | Yes. `oauthDeviceAuthorization()` from `@better-auth/oauth-provider` 1.7.27 runs RFC 8628: `POST /api/auth/device/code` makes the code, and `POST /api/auth/oauth2/token` with `grant_type=urn:ietf:params:oauth:grant-type:device_code` gives the same scoped, audience-bound token the other assistants get. The plain `deviceAuthorization()` and its `/device/token` give a full sign-in session and are not used; `/device/token` is closed. | Read in the installed package (`dist/index.mjs`, `buildOAuthDeviceGrant`, `exchangeOAuthDeviceCode`) and in `better-auth/dist/plugins/device-authorization/routes.mjs`; proven by the API's tests in this pull request. |
| Its table | `deviceCode`, mapped to `auth_device_codes` with our column names, with the two fields the OAuth grant adds (`oauthClientId`, `resources`). The library reads it by property name, so the rename is the schema mapping, as for the other `auth_` tables. | The plugin's `schema.mjs` and the grant's `deviceCodeSchemaFields`. |
| Its approval makes no `assistants` row | The library's `/device/approve` only marks the code approved. Builtiz closes `/device`, `/device/approve` and `/device/deny`, and approves through its own route, which writes the `assistants` row and narrows the code's scope to the person's choice ("Drafts only" grants no `posts`) in one transaction. | Same files; tests. |
| Which sign-in client the tool is | One client Builtiz makes itself (`builtiz-command-line`, public, the device grant and renewal only), not one the tool registers: a registered client names itself, and a device request has no return address to show beside a name. Only that client may use the device grant. | Design; tests. |
| Where its token is kept on the person's computer | A file only the person can read: `~/.config/builtiz/sign-in.json` (or `$XDG_CONFIG_HOME/builtiz`), mode 0600 in a 0700 folder, written to a new file and renamed, and tied to the Builtiz address it came from. A system keychain needs a native package (keytar is no longer maintained); `gh` and `npm` keep theirs in a file too. Renewing it takes a lock file, so two commands at once never send the same renewal twice (the library reads that as a stolen token and ends every token of that person and app). | Design; the tool's tests. |
| npm name `builtiz` | Still free on 13 Dec (`npm view builtiz` answers 404), as are `@builtiz/cli` and `builtiz-cli`. Nothing is published or reserved: that waits for the founder's yes. | `npm view`. |
| New dependencies | None. The API uses a plugin inside the approved `@better-auth/oauth-provider` 1.7.27. The tool uses only Node 22 (`fetch`, `node:util` `parseArgs`, `node:test`): no runtime or build dependency. | — |

## How it works

1. `npx builtiz login` asks Builtiz for a code (`/api/auth/device/code`, the MCP server named as its one resource), prints the code and the address, and opens the browser at `/assistants/code`. It never approves from the link alone.
2. The screen shows the code and asks the person to check it matches the terminal and to allow only a sign-in they started themselves a moment ago (device-code phishing is this path's main risk). Then the same choices as the permission screen: what it may do, which social accounts. Allow writes the `assistants` row ("Command line") and approves the code.
3. The tool collects its token, keeps it, and from then on calls the MCP server (`POST /mcp`) with it, so every rule the other assistants meet is the same code: allowed accounts, the 10 a day, Drafts only, "Scheduled by Command line", Disconnect at the next call.
4. Commands: `login`, `logout` (hands the token back, then deletes the file), `accounts`, `drafts`, `draft`, `posts`, `schedule`, `unschedule`. No `post now` in this first version. The person's own command is the yes: `schedule` shows the exact words, accounts and time and asks "Schedule it? Type y to schedule" unless `--yes` is given (with no terminal to answer and no `--yes`, it schedules nothing).

## Trade-offs to say

- **One row for every computer.** The `assistants` table has one live row per account and client, so with one Builtiz-made client every computer's tool is one "Command line" in Settings, and Disconnect ends all of them. The stress case "Command line on {device name}" (stress-cases.md) is not met. Meeting it means a client per computer (registered by the tool) and naming it from the computer, which a stranger's request could fake. Recommended for now: one row; revisit if people ask.
- **The command is `login`, the words are "sign in".** The 4 Dec decision named `npx builtiz login`, the common word in terminals; `docs/ui-copy.md` says "Sign in" for people. The tool accepts both `login` and `sign-in`, and prints "Sign in".

## Connected pieces (for the founder, before any is built)

1. **An assistant page for the command line** (`/assistants/command-line`) and its Settings step, by `docs/assistant-recipe.md`, after a real walk.
2. **Public docs:** the command-line section of the docs pages, the plugins repo's `README.md`, and this repo's `README.md` (the self-host section: the tool takes a self-hosted copy's address).
3. **`apps/web/lib/site-claims.ts` and `apps/web/PRODUCT.md`:** "a command-line tool" only once it is on npm.
4. **npm:** publishing `builtiz` from `builtiz/plugins` (the founder's account and yes; an npm account with two-step sign-in).
5. **The Vercel firewall:** `/api/auth/device/code` joins the paths the bot challenge must skip (`/mcp`, `/.well-known/*`, `/api/auth/oauth2/*`). The founder's hands; without it the hosted copy refuses the tool's first call.
6. **Privacy policy:** the tool keeps its sign-in in a file on the person's computer; Builtiz keeps the same as for any assistant.
7. **Records:** `docs/architecture.md` ("AI assistants"), `docs/PROGRESS.md`, the Register row, the Task Board card.
