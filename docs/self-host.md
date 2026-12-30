# Run Builtiz on your own machine

One command starts all of Builtiz: the web app, the API, the worker that posts, and Postgres. You need Docker and nothing else. There are two ways to run it, and you can have both on one machine:

- **[Try it](#try-it)** with a made-up Bluesky beside it. No real account, no keys, nothing appears anywhere.
- **[Run it for real](#run-it-for-real)** and post to your own social accounts.

## What you need

- Docker with Compose 2.24.4 or later. `docker compose version` says which you have. Docker Desktop includes it.
- About 10 GB of free disk and 4 GB of memory for Docker. Both images are built on your machine: the first start takes several minutes and downloads packages. Later starts take seconds.
- One free port: 3002 to try it, 3001 to run it for real. Both can be changed.

## Get the source

```bash
git clone https://github.com/builtiz/builtiz.git
```

```bash
cd builtiz
```

There is no numbered release yet, so this gives you the newest version of the code.

## Try it

```bash
docker compose -f compose.demo.yml up -d --build
```

1. **Get the set-up code.** A new copy lets one person create an account, and asks for a code that only someone who can read its log has:

   ```bash
   docker compose -f compose.demo.yml logs api | grep "enter this code"
   ```

2. **Create your account.** Open http://localhost:3002/set-up and enter the code. Then choose any email, such as `builder@example.test`, and a password of 10 characters or more. Nothing is sent to the address. Sign-ups close after this account.
3. **Connect the made-up Bluesky.** Open Social accounts in the menu and choose Bluesky. The handle is `demo.bsky.social` and the app password is `abcd-efgh-ijkl-mnop`. Never enter a real password here.
4. **Post.** Write something, choose the account and press Post now. The post shows as Posted within a minute. Its link to Bluesky opens nothing, because the post is only in the simulator.

Your account, drafts and posts are kept when you stop and start the demo. The simulator forgets everything, so connect its account again after a restart before you post. Do not put the demo on a network: it may call addresses inside your own network, which a real copy refuses to do.

To stop it, and keep your data:

```bash
docker compose -f compose.demo.yml down
```

To remove the demo and everything you wrote in it, for good:

```bash
docker compose -f compose.demo.yml down --volumes
```

## Run it for real

```bash
docker compose -f compose.self-host.yml up -d --build
```

Then get the code and create your account as [above](#try-it), at http://localhost:3001/set-up:

```bash
docker compose -f compose.self-host.yml logs api | grep "enter this code"
```

Use `localhost` in the address, not `127.0.0.1`: Builtiz answers only at the address it was given.

It is its own copy, with its own data. Nothing you did in the demo is in it.

### What it sets up for you

- **Keys.** The first start makes the database password, the key that signs your sign-in and the key that encrypts your connected accounts. They stay in a Docker volume named `builtiz-self-host_secrets`, are never printed, and are never made twice.
- **Ports.** Only the web app can be reached, and only from the same machine. The API and Postgres have no port at all.
- **Data.** Everything you write is in the volume `builtiz-self-host_database`. It stays when you stop, restart or update. Only `down --volumes` deletes it, together with the keys.

### Settings

Every setting is optional. Put the ones you want in a file named `.env` in the `builtiz` folder, then run the start command again. [`.env.example`](../.env.example) explains each one. The most useful:

| To | Set |
| --- | --- |
| Use another port | `BUILTIZ_PORT`, such as `4001`. For the demo, `BUILTIZ_DEMO_PORT` |
| Open Builtiz at your own address | `APP_URL` and `TRUSTED_PROXY_HOPS` ([below](#open-it-from-other-devices)) |
| Send email (password resets, posts that failed) | `SMTP_URL` and `MAIL_FROM` |
| Connect a network other than Bluesky and Mastodon | that network's values ([the README](../README.md#social-accounts) says which) |
| Add images | the four `STORAGE_` values ([the README](../README.md#images-and-video)) |

Put a value that holds `$` or `#` in single quotes. Leave out `DATABASE_URL`, `DIRECT_DATABASE_URL`, `DATABASE_CA_FILE`, `PROXY_SECRETS` and `PORT`: this set-up has its own and ignores yours. Without email there is no "Forgot password?", so keep your password safe.

### Open it from other devices

Builtiz needs HTTPS at any address but `localhost`, and does not start without it. Put a reverse proxy that handles HTTPS, such as Caddy, nginx or a tunnel, on the same machine and point it at `http://127.0.0.1:3001`. It must pass on the `Host` header and add the caller's address to `X-Forwarded-For`. Then set both of these in `.env` and start again:

```ini
APP_URL=https://builtiz.example.com
TRUSTED_PROXY_HOPS=1
```

`TRUSTED_PROXY_HOPS` is the number of proxies in front of Builtiz. With it, the limits on guessing a password count each visitor apart.

## Is it working?

```bash
docker compose -f compose.self-host.yml ps
```

`api`, `postgres` and `web` should say `healthy`, and `worker` should be up. `secrets` and `migrate` do their work at each start and then stop, so they are not listed. To see whether posting works, ask the API. It answers `"status":"ok"` when it does:

```bash
docker compose -f compose.self-host.yml exec api node -e "fetch('http://127.0.0.1:3000/api/status').then((r) => r.text()).then(console.log)"
```

If something did not start, the reason is in the last lines of its log:

```bash
docker compose -f compose.self-host.yml logs --tail 50
```

## Back up

A backup is two files, and you need both. The first is the database:

```bash
docker compose -f compose.self-host.yml exec -T postgres pg_dump -U postgres -Fc builtiz > builtiz.dump
```

The second is the keys. Without them, a restored database cannot read the accounts you connected:

```bash
docker compose -f compose.self-host.yml exec -T api cat /secrets/keys.env > builtiz-keys.env
```

Note the time you made them: a restore asks for it. Keep the keys file as you would a password, and not beside the database file. Anyone with both can post as you. If your `.env` has its own `TOKEN_KEYS` or `BETTER_AUTH_SECRET`, those are the keys in use, so back up `.env` in place of the keys file. Images and videos are in your own storage, not in this backup.

## Restore

A backup is a moment in the past: a post that went out after it is waiting again in the restored copy, and would go out twice. These steps hold every waiting post for you to look at first.

1. Start with a copy that has no data, on this machine or another one. On this machine, `docker compose -f compose.self-host.yml down --volumes` removes the old data and its keys **for good**: make a last backup first if it still runs.
2. Add the two lines of `builtiz-keys.env` to `.env`. They must stay there from now on.
3. Start Postgres alone:

   ```bash
   docker compose -f compose.self-host.yml up -d --build --wait postgres
   ```

4. Put the database back:

   ```bash
   docker compose -f compose.self-host.yml exec -T postgres pg_restore -U postgres -d builtiz --exit-on-error < builtiz.dump
   ```

5. Bring its tables up to this version:

   ```bash
   docker compose -f compose.self-host.yml run --rm migrate
   ```

6. Hold every post that was waiting. Put in the time of your backup, with its time zone. As written, this only says what it would do:

   ```bash
   docker compose -f compose.self-host.yml run --rm --no-deps worker node apps/api/dist/restore-settle-command.js --backup-at 2027-01-31T09:00:00Z
   ```

   If that looks right, run it again with `--confirm` at the end. This last step needs email set up (`SMTP_URL`, `MAIL_FROM`). Without it, add `PUBLISHING_PAUSED=on` to `.env`, and after step 7 move each waiting post back to drafts in the app. Then remove that line and start again.
7. Start everything:

   ```bash
   docker compose -f compose.self-host.yml up -d
   ```

What the hosted copy does, and why, is in [Backups and restore](backup-and-restore.md).

## Update

Back up first. An update can change the database, and there is no way back to the older version without a restore.

```bash
git pull
```

```bash
docker compose -f compose.self-host.yml up -d --build
```

The database is updated before the new version starts. A post that is being sent when you update is finished first, which can take up to 90 seconds. Old images stay on the disk; `docker image prune` offers to remove the ones nothing uses.

## Good to know

- **Do not run the tests against a copy you keep.** They empty the tables they use. Development has its own Postgres, in `docker-compose.yml`.
- **Changing a key** that encrypts your accounts: `.env.example` says how, under `TOKEN_KEYS`. The command there is `docker compose -f compose.self-host.yml exec api node apps/api/dist/rekey.js`.
- **What it sends out:** posts and what they need, to the networks you connect. No statistics and no error reports.
