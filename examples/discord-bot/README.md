# Janzeer Discord bot

Read-only Discord bot for the Janzeer blockchain, built on `janzeer-sdk`.
It holds no key and sends no transaction — it only reads mainnet.

## Commands

| Command | What it shows |
|---|---|
| `/block [height]` | Latest block (or the block at `height`): height, hash, transactions, producer, age |
| `/balance <address>` | Spendable JNZ balance (address validated with the SDK) |
| `/tx <hash>` | Transaction status (`Final` / `Pending`); block, sender, recipient, amount, fee when final |
| `/watch <address>` | Post in this channel when the address **receives** a transfer (live WebSocket feed) |
| `/unwatch <address>` | Stop watching an address in this channel |

Watch state lives in memory only — restarting the bot clears all watches.

## 1. Create the Discord application

1. Open <https://discord.com/developers/applications> → **New Application** → name it.
2. **General Information** → copy the **Application ID** → `DISCORD_CLIENT_ID`.
3. **Bot** → **Reset Token** → copy the token → `DISCORD_TOKEN`. Keep it secret.
4. No privileged intents are needed: the bot only uses slash commands
   (the `Guilds` intent) and never reads message content.

## 2. Invite the bot

Open this URL (replace `YOUR_CLIENT_ID`), pick a server, authorize:

```
https://discord.com/oauth2/authorize?client_id=YOUR_CLIENT_ID&scope=bot%20applications.commands&permissions=18432
```

`18432` = **Send Messages** + **Embed Links** (answers are embeds).
Without Embed Links the bot can reply but its embeds render empty.

## 3. Run it

```bash
cp .env.example .env   # fill in DISCORD_TOKEN and DISCORD_CLIENT_ID
npm install
npm start
```

- `DISCORD_GUILD_ID` (optional): register the commands in one server for
  instant updates. Without it, commands are registered globally and can
  take up to 1 hour to appear in Discord.
- `JANZEER_NODE_URL` (default `https://explorer.janzeer.org`): JSON-RPC
  endpoint for `/block`, `/balance`, `/tx`.
- `JANZEER_WS_URL` (default `wss://explorer.janzeer.org/rpc/ws`): WebSocket
  endpoint for `/watch`. Point both at another node to use a test/local network.

On startup the bot registers the commands, then checks the mainnet tip and
exits loudly if the node is unreachable — `npm start` either runs against
mainnet or fails fast instead of answering every command with an error.

## 4. Try it

```
/block
/block height: 100
/balance address: 0x598b1301acef3baba6ce25e38dd17b723f7b98b1
/tx hash: 0x…
/watch address: 0x598b1301acef3baba6ce25e38dd17b723f7b98b1
/unwatch address: 0x598b1301acef3baba6ce25e38dd17b723f7b98b1
```

## Troubleshooting

- `Missing DISCORD_TOKEN and/or DISCORD_CLIENT_ID` — fill in `.env`
  (or export the variables) and restart.
- `Used disallowed intents` / login fails — the token is wrong or the bot
  was deleted; reset the token in the Developer Portal.
- Commands don't appear — global registration takes up to 1 hour; set
  `DISCORD_GUILD_ID` for instant registration in one server.
- Bot replies but embeds are empty — the bot lacks the **Embed Links**
  permission in that channel; re-invite with the URL above.
- `/watch` says "Could not start the live feed" — the WebSocket endpoint
  is unreachable; check `JANZEER_WS_URL` and your network. `/block`,
  `/balance` and `/tx` keep working over plain JSON-RPC.
