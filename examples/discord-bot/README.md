# Discord Bot Example

A simple Discord bot for the Janzeer blockchain, built with `discord.js` and `janzeer-sdk`.

## Commands
- `/block`: Get latest block info.
- `/balance <address>`: Get JNZ balance.
- `/tx <hash>`: Get transaction status.
- `/watch <address>`: Subscribe to address activity.
- `/unwatch <address>`: Stop watching.

## Setup
1. Create a Discord application in the Developer Portal.
2. Set permissions: Send Messages, Read Message History.
3. Add the bot to your server.
4. Set environment variables:
   - `DISCORD_TOKEN`: Your bot token.
   - `JANZEER_RPC_URL`: RPC URL.
   - `JANZEER_WS_URL`: WebSocket URL.
5. `npm install discord.js`
6. `npm start`
