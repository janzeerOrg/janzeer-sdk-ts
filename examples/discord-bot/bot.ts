// Janzeer Discord bot — slash commands backed by the janzeer-sdk.
//
//   /block      the latest block (height, hash, transactions, age)
//   /balance    the JNZ balance of an address (validated with the SDK)
//   /tx         status of a transaction, and the block once final
//   /watch      post in the channel when an address receives a transfer
//
// Setup: copy .env.example to .env, set DISCORD_TOKEN, apply `deploy-commands.ts`, then run.
import { Client, GatewayIntentBits, Events } from 'discord.js';
import { JanzeerRpc, JanzeerRpcWs, isValidAddress, formatJnz } from 'janzeer-sdk';

const RPC_URL = process.env.JANZEER_RPC_URL ?? 'http://localhost:7019';
const WS_URL = process.env.JANZEER_WS_URL ?? 'ws://localhost:7019/rpc/ws';
const rpc = new JanzeerRpc(RPC_URL);

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.on(Events.InteractionCreate, async (i) => {
  if (!i.isChatInputCommand()) return;
  await i.deferReply();
  try {
    if (i.commandName === 'block') {
      const tip = await JanzeerRpcWs.connect(WS_URL).then((ws) => ws.getTip());
      const b = await rpc.getBlockByNumber(tip.height);
      await i.editReply(`**Block ${b.height}**\nhash: \`${b.hash.slice(0, 16)}…\`\ntxs: ${b.transactionsCount}\nage: ${Math.max(0, Math.round((tip.timestamp - b.timestamp) / 1000))}s`);
    } else if (i.commandName === 'balance') {
      const address = i.options.getString('address', true);
      if (!isValidAddress(address)) { await i.editReply(`Invalid Janzeer address: \`${address}\``); return; }
      const bal = await rpc.getBalance(address);
      await i.editReply(`**${formatJnz(bal)} JNZ**\n\`${address}\``);
    } else if (i.commandName === 'tx') {
      const hash = i.options.getString('hash', true);
      const tx = await rpc.getTransactionByHash(hash);
      const final = tx.status === 'FINAL';
      await i.editReply(`**${tx.status}**\nhash: \`${tx.hash.slice(0, 16)}…\`\n${final ? `block: ${tx.blockHeight}` : `pending (block: ${tx.blockHeight ?? '—'})`}`);
    } else if (i.commandName === 'watch') {
      const address = i.options.getString('address', true);
      if (!isValidAddress(address)) { await i.editReply(`Invalid Janzeer address: \`${address}\``); return; }
      const channel = i.channel;
      const ws = await JanzeerRpcWs.connect(WS_URL);
      await ws.subscribeAddressActivity([address], async (ev) => {
        const msg = `:incoming_envelope: \`${address.slice(0, 10)}…\` received **${formatJnz(ev.transaction.amount)} JNZ** in block ${ev.blockHeight}`;
        if (channel && 'send' in channel) await channel.send(msg);
      });
      await i.editReply(`Watching \`${address}\` in this channel.`);
    }
  } catch (e) {
    await i.editReply(`Error: ${(e as Error).message}`);
  }
});

await client.login(process.env.DISCORD_TOKEN);
