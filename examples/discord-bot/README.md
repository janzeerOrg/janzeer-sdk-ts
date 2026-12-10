# Janzeer Discord bot

A small, read-only Discord bot built on `janzeer-sdk`. It answers questions about
the chain in a channel:

| Command | Answer |
|---|---|
| `/block` | the latest final block: height, hash, transaction count, age |
| `/balance <address>` | the JNZ balance, after the address passes the SDK's checksum test |
| `/tx <hash>` | transaction status and, once final, the block that carries it |
| `/watch <address>` | posts in the channel whenever that address receives a transfer (`/unwatch` to stop) |

The bot holds no key and sends no transaction. Everything is a read: REST-style
JSON-RPC for the one-shot commands and a WebSocket subscription for `/watch`.

`/watch` needs the SDK's WebSocket transport, so `ws` is a dependency of this
example even though the SDK keeps it optional.

## Creating the Discord application

1. Open the Discord Developer Portal and create an application.
2. **Bot** → *Add Bot*. Copy the token. Do not commit it.
3. **Installation** → enable *Guild Install* with the `bot` and
   `applications.commands` scopes.
4. **Bot** → *Privileged Gateway Intents*: none are required. The bot only reads
   slash commands and channel metadata, so the default `Guilds` intent is enough.

Then invite the bot with the URL from **Installation** → *Install Link*, or build
one from `https://discord.com/api/oauth2/authorize?client_id=<app id>&scope=bot%20applications.commands&permissions=2048`.
`2048` is *Send Messages*; that is the only channel permission `/watch` needs.

## Permissions

- Server: *Send Messages* in the channels the bot should answer in, plus
  *Use Application Commands* (part of the `applications.commands` scope).
- No administrator, no message content intent, no members intent.

## Running it

```bash
cd examples/discord-bot
npm install
export DISCORD_TOKEN="..."          # bot token from the Developer Portal
export DISCORD_GUILD_ID="..."       # optional; registers commands in one guild at once
npm start
```

Environment:

| Variable | Default | Meaning |
|---|---|---|
| `DISCORD_TOKEN` | required | bot token |
| `DISCORD_GUILD_ID` | – | register commands in this guild instead of globally (instant, handy while testing) |
| `JANZEER_RPC_URL` | `https://explorer.janzeer.org/rpc` | JSON-RPC endpoint |
| `JANZEER_WS_URL` | `wss://explorer.janzeer.org/rpc/ws` | WebSocket endpoint used by `/watch` |

Global command registration can take a while to appear; set `DISCORD_GUILD_ID`
to the test server and they show up immediately. Slash commands are re-registered
on every start, so restarting after an edit is enough.

## Typecheck

```bash
npx tsc --noEmit
```

The `janzeer-sdk` dependency is `file:../..`, so the example always typechecks
and runs against the working tree next to it.
