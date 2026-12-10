# Discord bot example

A read-only Discord bot for the Janzeer blockchain, built with
[discord.js](https://discord.js.org) and this SDK. The bot holds **no key** and
**never sends a transaction** — it only reads chain data and posts what it finds.

## Commands

| Command | What it answers |
|---|---|
| `/block` | The latest block: height, hash, transaction count and age. |
| `/balance <address>` | The JNZ balance of an address. The address is validated with the SDK (`isValidAddress`) before anything is looked up. |
| `/tx <hash>` | The status of a transaction (`FINAL`, `PENDING`, or "never seen by the node") and, when final, the block it landed in. |
| `/watch <address>` | Posts in the channel whenever the address receives a transfer, using a WebSocket `addressActivity` subscription (the same feed as `examples/02-subscribe-address-activity.ts`). Watches are per channel. |
| `/unwatch [address]` | Stops watching that address in the channel — or every watch in the channel when no address is given. |

## 1. Create the Discord application

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and click **New Application**. Name it (for example `Janzeer`) and create it.
2. Note the **Application ID** on the *General Information* page — that is `DISCORD_CLIENT_ID`.
3. Go to **Bot** and click **Reset Token** — that token is `DISCORD_TOKEN`. Keep it secret: anyone holding it controls the bot. The bot needs **no privileged gateway intents** (it only receives slash-command interactions), so leave all three toggles on the Bot page off.
4. Invite the bot to your server with **OAuth2 → URL Generator**:
   - Scopes: `bot` and `applications.commands`.
   - Bot permissions: **Send Messages** and **Embed Links** (that is all it uses — it reads nothing in the server).
   - Open the generated URL, pick your server and authorize.

## 2. Configure

The token and application id come from the environment — nothing secret is stored in this repository.

```sh
cp .env.example .env   # then fill in DISCORD_TOKEN and DISCORD_CLIENT_ID
```

or export them in your shell. Two optional variables point the bot at a different node; the defaults are the public mainnet node (`https://explorer.janzeer.org`, the same endpoint `examples/06-watch-new-blocks.ts` uses for its WebSocket feed):

| Variable | Default |
|---|---|
| `JANZEER_RPC_URL` | `https://explorer.janzeer.org` |
| `JANZEER_WS_URL` | `wss://explorer.janzeer.org/rpc/ws` |

## 3. Run

Requires Node.js 20 or newer.

```sh
npm install
npm start
```

On startup the bot registers its slash commands globally (they can take a few minutes to appear in Discord the first time) and logs in. Try `/block` in any channel the bot can post to.

## How it maps to the SDK

- Reads go through `JanzeerRpc` over HTTP: `getTip()` for `/block`, `getAccount()` for `/balance`, `getTransactionByHash()` for `/tx`; amounts are rendered with `formatJnz()`.
- `/watch` opens one shared `JanzeerRpcWs` connection and calls `subscribeAddressActivity([address], …)`; the `ws` package is passed to the SDK explicitly so the example also runs on Node versions without a global `WebSocket`.
- `/unwatch` calls `unsubscribe()` on the stored `Subscription`.
