# Janzeer Discord bot

A small example bot (discord.js + `janzeer-sdk`) that answers questions about the chain
from slash commands.

## Commands

| Command | What it does |
|---------|--------------|
| `/block` | The latest block: height, hash, transaction count and age. |
| `/balance <address>` | The JNZ balance of an address, after validating it with the SDK. |
| `/tx <hash>` | Status of a transaction, and the block once final. |
| `/watch <address>` | Posts in the channel when that address receives a transfer (WebSocket). |

## Setup

1. Create a Discord application + bot, and copy the token.
2. Copy `.env.example` to `.env`:
   ```
   DISCORD_TOKEN=...
   DISCORD_APP_ID=...
   DISCORD_GUILD_ID=...   # optional, for instant guild commands
   JANZEER_RPC_URL=http://localhost:7019
   JANZEER_WS_URL=ws://localhost:7019/rpc/ws
   ```
3. `npm install`
4. `npm run deploy` (registers the slash commands)
5. `npm start`

## Notes

- `janzeer-sdk` is used for address validation (`isValidAddress`), balance formatting
  (`formatJnz`) and the RPC/WebSocket calls.
- A watch-only node is enough; no registration or coins are required.
