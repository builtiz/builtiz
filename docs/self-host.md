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

   If it shows more than one line, use the last: each start makes a new code.

2. **Create your account.** Open http://localhost:3002/set-up and enter the code. Then choose any email, such as `builder@example.test`, and a password of 10 characters or more. Nothing is sent to the address. Sign-ups close after this account.
3. **Connect the made-up Bluesky.** Open Social accounts in the menu and choose Bluesky. The handle is `demo.bsky.social` and the app password is `abcd-efgh-ijkl-mnop`. Never enter a real password here.
4. **Post.** Write something, choose the account and press Post now. Check the destination and confirm Post now on Bluesky. Wait for the post to show as Posted. Its link to Bluesky opens nothing, because the post is only in the simulator.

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

Every setting is optional. Put the ones you want in a file named `.env` in the `builtiz` folder, then run the start command again. [`.env.example`](../.env.example) explains each one, except the two ports below. The most useful:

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

`api`, `postgres` and `web` should say `healthy`, and `worker` should be up. `secrets` and `migrate` do their work at each start and then stop, so they are not listed. That says the parts are running, not that posts can go out. For that, ask the publishing check:

```bash
docker compose -f compose.self-host.yml exec api node -e "fetch('http://127.0.0.1:3000/api/status/publishing').then(async (r) => console.log(r.status, await r.text()))"
```

- **200** means the worker is reporting, posting is on and nothing is overdue. Right after a start, give it a minute.
- **503** means something needs a look, and `problems` in the answer says what.
- **503 with `"mode":"paused"`** means posting is paused, because `PUBLISHING_PAUSED=on` is in `.env`. Posts wait and none is sent. If you paused it on purpose, this is right. To post again, remove that line and run the start command. For about two minutes after a change it can say `mixed`, while the earlier report expires.

A 200 does not say that any one post arrived. Only the post itself does: see [what became of a post](#what-became-of-a-post). `/api/status` is a wider check that stays 200 while posting is paused, so do not use it for this.

If something did not start, the reason is in the last lines of its log:

```bash
docker compose -f compose.self-host.yml logs --tail 50
```

## What became of a post

| Builtiz says | What it means | What to do |
| --- | --- | --- |
| Posted | The network has it | Nothing |
| Failed | The network refused it, or Builtiz could not send it or find it there | Read the reason, then schedule it again. If it says the post may still appear, look on the network first |
| Checking | It was sent, but no clear answer came back. It may be there | Wait: Builtiz asks the network |
| Checking, and it asks you | The network could not tell Builtiz | Look on the network yourself, then answer whether it is there |

**Never post it again while it says Checking, or that it may still appear.** Look first, or it may appear twice.

## Back up

A backup has two parts, and you need both: the database, and the keys that open the accounts you connected. Anyone who has both can post as you, so keep them apart, and keep both out of the `builtiz` folder. Make a private folder for each, once:

```bash
mkdir -p ~/builtiz-backups ~/builtiz-keys && chmod 700 ~/builtiz-backups ~/builtiz-keys
```

Save the database. The file's name holds the time in UTC, which a restore asks for:

```bash
(umask 077 && docker compose -f compose.self-host.yml exec -T postgres pg_dump -U postgres -Fc builtiz > ~/builtiz-backups/builtiz-$(date -u +%Y-%m-%dT%H-%M-%SZ).dump)
```

Save the keys. They can be in two places, so save both. First, the file made on the first start. This copies it and shows nothing on the screen:

```bash
docker compose -f compose.self-host.yml cp api:/secrets/keys.env ~/builtiz-keys/generated-keys.env && chmod 600 ~/builtiz-keys/generated-keys.env
```

Second, your `.env`, if you have one:

```bash
(umask 077 && cp .env ~/builtiz-keys/settings.env && chmod 600 ~/builtiz-keys/settings.env)
```

Builtiz uses two keys, `BETTER_AUTH_SECRET` and `TOKEN_KEYS`. For each one, a value in `.env` is the one in use, and the made one fills in when `.env` has none. So if you set only one of them, you need both files. If you give Builtiz either key in another way, save that value too. Save both again after you change a key or restore a backup. These commands write over the earlier files, so rename those first, and keep them as long as you keep a database backup from their time.

Never print these files, paste them into a message or add them to Git.

If a command shows an error, delete the file it made: it is not a backup. Then move the keys and the database to different places, such as the keys to a password manager and the database to another disk. Two folders on one disk are lost together.

Images and videos are in your own storage, not in this backup.

## Restore

A backup is a moment in the past: a post that went out after it is waiting again in the restored copy, and would go out twice. These steps keep posting paused until you have looked at every waiting post.

1. Start with a copy that has no data, on this machine or another one. On this machine, `docker compose -f compose.self-host.yml down --volumes` removes the old data and its keys **for good**: make a last backup first if it still runs.
2. Prepare `.env` in a text editor, where the keys stay off your terminal:
   - Start from your saved `settings.env`, or from an empty file if you had none.
   - Look at `BETTER_AUTH_SECRET` and at `TOKEN_KEYS`, one at a time. If the line has a value, keep it: it was the one in use. If the line is missing or empty, put in that line from `generated-keys.env`. Each name must be there once, with a value.
   - Add the line `PUBLISHING_PAUSED=on`.

   Save it in the `builtiz` folder and run `chmod 600 .env`. Both keys must stay there from now on, so they are also in the settings of the API's and the worker's containers, where anyone who can use Docker on the machine can read them. Git ignores that file: never add it to a commit.
3. Start Postgres alone:

   ```bash
   docker compose -f compose.self-host.yml up -d --build --wait postgres
   ```

4. Put the database back, with your database file's name in place of `DATABASE_FILE`:

   ```bash
   docker compose -f compose.self-host.yml exec -T postgres pg_restore -U postgres -d builtiz --exit-on-error < ~/builtiz-backups/DATABASE_FILE
   ```

5. Bring its tables up to this version:

   ```bash
   docker compose -f compose.self-host.yml run --rm migrate
   ```

   **Keep the restored copy isolated.** Pausing posts still allows people and assistants to read saved content once the API starts. Before starting the API or workers, [check what changed after the backup](backup-and-restore.md#before-reopening-a-restored-copy). Reapply deletions and check saved setups, preferred times, revoked sessions and assistant permissions. Keep the copy offline if you cannot verify those changes.

6. Hold every post that was waiting. Put in the time from your database file's name, with `:` between the hours, minutes and seconds. As written, this only says what it would do:

   ```bash
   docker compose -f compose.self-host.yml run --rm --no-deps worker node apps/api/dist/restore-settle-command.js --backup-at 2027-01-31T09:00:00Z
   ```

   If that looks right, run it again with `--confirm` at the end. That needs email set up (`SMTP_URL`, `MAIL_FROM`). If it says the worker is running, wait two minutes and try again. Without email, skip `--confirm`: the pause holds the posts, and step 8 is then what stops a second copy of each.
7. Start everything. Posting is still paused, so the publishing check answers 503 with `"mode":"paused"`:

   ```bash
   docker compose -f compose.self-host.yml up -d
   ```

8. Look at every post that waits, says Checking, or was due after the backup was made. Check on the network whether it already went out. If it did, do not schedule it again. If you skipped `--confirm`, move every waiting post back to drafts.
9. Only then remove the `PUBLISHING_PAUSED=on` line from `.env` and run step 7's command again. After about two minutes the [publishing check](#is-it-working) should answer 200.

What the hosted copy does, and why, is in [Backups and restore](backup-and-restore.md).

### If only the keys are gone

If the log of `secrets` says that this copy has a database but its keys are gone, your posts and drafts are still there. **Do not run `down --volumes`:** it would delete them. Save the database first. This starts Postgres alone on your data, with no network:

```bash
docker compose -f compose.self-host.yml down
```

```bash
docker run -d --name builtiz-rescue --network none -v builtiz-self-host_database:/var/lib/postgresql/data postgres:17
```

Wait a few seconds, then save it:

```bash
mkdir -p ~/builtiz-backups && chmod 700 ~/builtiz-backups
```

```bash
(umask 077 && docker exec builtiz-rescue pg_dump -U postgres -Fc builtiz > ~/builtiz-backups/builtiz-$(date -u +%Y-%m-%dT%H-%M-%SZ).dump)
```

If that shows an error, delete the file it made, wait and try again. Once it works, stop that Postgres:

```bash
docker rm -f builtiz-rescue
```

- **You saved the keys:** follow [Restore](#restore) from step 1 with this file and your saved keys.
- **You did not:** nobody can open the accounts you connected, and if there were any, Builtiz does not start on this data with new keys as it is. Keep the file and leave the volumes alone. Then ask in [an issue](https://github.com/builtiz/builtiz/issues), without attaching the file.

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
- **Changing a key** that encrypts your accounts: `.env.example` says how, under `TOKEN_KEYS`, with commands for development. Here, `docker compose -f compose.self-host.yml exec api node apps/api/dist/keygen.js` makes a key and shows it on the screen, and `docker compose -f compose.self-host.yml exec api node apps/api/dist/rekey.js` moves your accounts to it. The old key to keep after the new one is the one in use: the value in `.env`, or, if that has none, the one in `generated-keys.env`.
- **What it sends out:** posts and what they need, to the networks you connect. No statistics and no error reports.
