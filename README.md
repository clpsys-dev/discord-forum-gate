# Discord Forum Gate

Stops brand-new members from posting in your forum channels until they have been in the server
long enough (and, optionally, until they have said a few things elsewhere first).

## How it works

1. Your forum channel denies posting to `@everyone`.
2. A **Trusted** role you already created is the only role allowed to post there.
3. The bot hands out that Trusted role automatically once a member clears the waiting period.

Because the gate is enforced by Discord's own channel permissions, it holds even if the bot is
offline. The bot's job is only to move people across the line.

A background sweep re-checks everyone every few minutes, so restarts, downtime, and members who
joined before you added the bot are all handled — nobody gets stuck.

## Setup

### 1. Fill in `.env`

`.env` was created for you from `.env.example`. Turn on **Developer Mode** in Discord
(User Settings > Advanced) so you can right-click things and Copy ID.

| Key | Where to get it |
| --- | --- |
| `DISCORD_TOKEN` | Developer Portal > your app > Bot > Reset Token |
| `CLIENT_ID` | Developer Portal > your app > General Information > Application ID |
| `GUILD_ID` | Right-click your server name > Copy Server ID |
| `TRUSTED_ROLE_ID` | Server Settings > Roles > right-click the role > Copy Role ID |
| `FORUM_CHANNEL_IDS` | Right-click the forum channel > Copy Channel ID (comma-separated for several) |
| `WAIT_MINUTES` | How long the wait is. `1440` = 24h, `4320` = 3 days, `10080` = 7 days |

Optional but worth setting:

- `RESTRICTED_ROLE_ID` — a "New Member" role applied on join and removed on promotion. Useful if you
  want the gate visible to mods. Leave blank if you don't have one.
- `STAFF_ROLE_IDS` — mod/admin roles that keep posting access when the forum gets locked.
  **Set this**, otherwise mods without Administrator lose posting access in the forum.
- `MIN_MESSAGES` — require N messages elsewhere in the server before unlocking. `0` disables it.
- `LOG_CHANNEL_ID` — a mod channel to log every unlock/block into.
- `ENFORCE_DELETE` — `true` deletes forum posts from gated members as a safety net if the channel
  permissions ever get edited by hand.

### 2. Enable the intent

Developer Portal > your app > Bot > Privileged Gateway Intents > turn on **Server Members Intent**.
(Message Content is *not* needed — the bot counts messages without reading them.)

### 3. Invite the bot

```bash
npm run invite
```

Open the printed URL and add the bot to your server.

### 4. Fix the role order

Server Settings > Roles: drag the **bot's own role above** your Trusted role (and the restricted role
if you use one). Discord will not let a bot assign a role that sits above its own.

### 5. Start it

```bash
npm start
```

### 6. Lock the forum

In Discord, run:

```
/guard setup
```

This writes the permission overwrites on every channel in `FORUM_CHANNEL_IDS`: `@everyone` loses
Create Posts / Send Messages in Posts, the Trusted role and your staff roles keep them. Run
`/guard setup preview:true` first if you want to see the plan without changing anything.

## Commands

All are admin-gated (Manage Server) and reply privately.

| Command | Does |
| --- | --- |
| `/guard setup [preview]` | Applies the forum permission overwrites |
| `/guard status [member]` | Time in server, time remaining, whether they're unlocked |
| `/guard approve <member>` | Skips the wait for one person |
| `/guard revoke <member>` | Removes access and puts them back under the gate |
| `/guard pending` | Lists everyone still waiting, soonest first |
| `/guard sweep` | Forces an immediate re-check of all members |
| `/guard config` | Shows the current settings |

## Notes

- Leaving and rejoining restarts the clock — the stored message count and any manual approval are
  cleared on leave.
- Members can still **read** the forum while gated; only posting is blocked.
- Data lives in `data/state.json` (message counts and manual approvals). Join dates come from Discord
  itself, so there is nothing to lose if that file is deleted.
- Changing `WAIT_MINUTES` takes effect on the next sweep. Shortening it unlocks anyone who now
  qualifies; lengthening it does **not** take access back from people already promoted — use
  `/guard revoke` for that.

## Running it 24/7 on a free Google Cloud VM

Compute Engine's Always Free tier includes one `e2-micro` VM that does not expire and does not
sleep, in `us-west1`, `us-central1`, or `us-east1`. The external IP and the bot's traffic both fit
inside the free allowance, so this costs $0 as long as you stay within the limits below.

**Free-tier rules you must not break** (any one of these turns on billing):

- exactly **one** `e2-micro` — the allowance is instance-*hours* per month, so a second one bills
- region must be `us-west1`, `us-central1`, or `us-east1`
- disk must be **standard persistent disk**, 30 GB or less (not balanced, not SSD)
- non-preemptible (the default)

### 1. Push the code to GitHub

From Windows, in `E:\discord-forum-gate`:

```bash
git init && git add . && git commit -m "Discord forum gate bot"
```

`.gitignore` excludes `.env`, so your token never leaves your machine — run `git status` before
committing to confirm `.env` is not listed.

A **public** repo is the least friction: `git clone` on the VM needs no credentials, and there are no
secrets in the code. If you'd rather keep it private, generate a deploy key on the VM instead
(`ssh-keygen -t ed25519 -C forum-gate`, add the `.pub` to the repo's Settings > Deploy keys, then
clone the `git@github.com:` URL).

### 2. Create the VM

Google Cloud console > Compute Engine > Create instance:

| Setting | Value |
| --- | --- |
| Region | `us-central1` (or `us-west1` / `us-east1`) |
| Machine type | `e2-micro` |
| Boot disk | Debian 12, **Standard persistent disk**, 30 GB |
| Firewall | leave both HTTP/HTTPS boxes **unchecked** |

The bot makes an outbound websocket connection only — it never listens on a port, so it needs no
inbound firewall rules at all.

Then set a budget alert (Billing > Budgets & alerts) at $1 so any mistake reaches you immediately.

### 3. Deploy

Click **SSH** next to the instance to get a browser terminal, then:

```bash
sudo apt-get update && sudo apt-get install -y git && git clone https://github.com/clpsys-dev/discord-forum-gate.git && cd discord-forum-gate
```

Create `.env` on the VM and paste your real values (`nano .env`, then Ctrl+O, Enter, Ctrl+X):

```bash
cp .env.example .env && nano .env
```

Then run the setup script — it installs Node, adds a swap file, creates a service user, installs
dependencies, installs the app to `/opt/forum-gate`, and registers it as a systemd service:

```bash
sudo bash deploy/setup-vm.sh
```

### 4. Check it

```bash
sudo journalctl -u forum-gate -f
```

You should see `logged in as ...`, `slash commands registered`, and `gate active`. Then run
`/guard setup` in Discord.

### Day-to-day

| Task | Command |
| --- | --- |
| Live logs | `sudo journalctl -u forum-gate -f` |
| Is it running | `sudo systemctl status forum-gate` |
| Edit settings | `sudo nano /opt/forum-gate/.env` then `sudo systemctl restart forum-gate` |
| Deploy new code | `sudo bash /opt/forum-gate/deploy/update.sh` |

The service is `Restart=always` with no retry limit, so it recovers from crashes, Discord outages,
and VM reboots on its own.

## Running it on your own machine instead

```bash
npm i -g pm2
```

```bash
pm2 start src/index.js --name forum-gate --cwd "E:\discord-forum-gate"
```

Then `pm2 save` and `pm2 startup` so it comes back after a reboot.
