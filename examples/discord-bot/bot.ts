// Janzeer Discord bot — read-only example for janzeer-sdk.
//
// Slash commands:
//   /block [height]     latest (or given) block: height, hash, transactions, age
//   /balance <address>  JNZ balance (address validated with the SDK)
//   /tx <hash>          transaction status; block when final
//   /watch <address>    post in this channel when the address receives a transfer
//   /unwatch <address>  stop watching an address in this channel
//
// The bot holds no key and sends no transaction. The Discord token comes from
// the environment (DISCORD_TOKEN); nothing secret lives in this folder.
import 'dotenv/config';
import {
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import WebSocket from 'ws';
import {
  formatJnz,
  isValidAddress,
  JanzeerRpc,
  JanzeerRpcWs,
  toChecksumAddress,
  type AddressActivityEvent,
  type Subscription,
  type TxView,
} from 'janzeer-sdk';

const DISCORD_TOKEN = process.env.DISCORD_TOKEN ?? '';
const DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID ?? '';
const DISCORD_GUILD_ID = process.env.DISCORD_GUILD_ID ?? '';
const NODE_URL = process.env.JANZEER_NODE_URL ?? 'https://explorer.janzeer.org';
const WS_URL = process.env.JANZEER_WS_URL ?? 'wss://explorer.janzeer.org/rpc/ws';

if (!DISCORD_TOKEN || !DISCORD_CLIENT_ID) {
  console.error('Missing DISCORD_TOKEN and/or DISCORD_CLIENT_ID — see README.md.');
  process.exit(1);
}

const HASH_RE = /^0x[0-9a-fA-F]{64}$/;
const MAX_WATCHES = 100;
const EMBED_COLOR = 0x1f8a70;

const rpc = new JanzeerRpc(NODE_URL);
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function age(timestampMs: number): string {
  const seconds = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m ago`;
}

function describeAmount(tx: TxView): string {
  if (tx.type === 'token') {
    const units = tx.tokenAmount === null ? '?' : tx.tokenAmount.toString();
    return tx.symbol ? `${units} ${tx.symbol} (base units)` : `${units} (base units)`;
  }
  return tx.amount === null ? '—' : formatJnz(tx.amount);
}

async function handleBlock(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const height = interaction.options.getInteger('height');
  try {
    const block = height === null ? await rpc.getTip() : await rpc.getBlockByNumber(height);
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle(`Block #${block.height}`)
      .addFields(
        { name: 'Hash', value: `\`${block.hash}\`` },
        { name: 'Transactions', value: String(block.transactionsCount), inline: true },
        { name: 'Producer', value: `\`${block.producer.slice(0, 18)}…\``, inline: true },
        { name: 'Age', value: age(block.timestamp), inline: true },
        { name: 'Epoch', value: block.epochIndex === null ? '—' : String(block.epochIndex), inline: true },
        { name: 'Previous', value: `\`${block.previousHash.slice(0, 18)}…\``, inline: true },
      )
      .setFooter({ text: 'Janzeer mainnet' })
      .setTimestamp(block.timestamp);
    await interaction.editReply({ embeds: [embed] });
  } catch (e) {
    await interaction.editReply({ content: `Could not fetch that block: ${errorMessage(e)}` });
  }
}

async function handleBalance(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const raw = interaction.options.getString('address', true);
  if (!isValidAddress(raw)) {
    await interaction.editReply({
      content: `Invalid Janzeer address: \`${raw}\`. Addresses are \`0x\` + 40 hex characters.`,
    });
    return;
  }
  const address = toChecksumAddress(raw);
  try {
    const balance = await rpc.getBalance(address);
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle('Balance')
      .setDescription(`\`${address}\``)
      .addFields({ name: 'Spendable', value: formatJnz(balance, { group: true }) })
      .setFooter({ text: 'Unknown addresses show 0 JNZ · Janzeer mainnet' });
    await interaction.editReply({ embeds: [embed] });
  } catch (e) {
    await interaction.editReply({ content: `Could not fetch that balance: ${errorMessage(e)}` });
  }
}

async function handleTx(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const hash = interaction.options.getString('hash', true);
  if (!HASH_RE.test(hash)) {
    await interaction.editReply({
      content: `Invalid transaction hash: \`${hash}\`. Hashes are \`0x\` + 64 hex characters.`,
    });
    return;
  }
  try {
    const tx = await rpc.getTransactionByHash(hash);
    if (tx.status === 'UNKNOWN') {
      await interaction.editReply({
        content: `No transaction with hash \`${hash}\` on mainnet (unknown hash or not seen yet).`,
      });
      return;
    }
    const to = tx.recipientAddress ?? tx.recipient;
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle('Transaction')
      .setDescription(`\`${tx.hash}\``)
      .addFields(
        {
          name: 'Status',
          value: tx.status === 'FINAL' ? 'Final' : 'Pending (in mempool)',
          inline: true,
        },
        { name: 'Block', value: tx.blockHeight === null ? '—' : `#${tx.blockHeight}`, inline: true },
        {
          name: 'Receipt',
          value: tx.receipt === null ? '—' : tx.receipt.successful ? 'Success' : 'Failed',
          inline: true,
        },
        { name: 'From', value: tx.senderAddress === null ? '—' : `\`${tx.senderAddress}\`` },
        { name: 'To', value: to === null ? '—' : `\`${to}\`` },
        { name: 'Amount', value: describeAmount(tx), inline: true },
        { name: 'Fee', value: tx.fee === null ? '—' : formatJnz(tx.fee), inline: true },
        {
          name: 'Age',
          value: tx.timestamp === null ? '—' : age(tx.timestamp),
          inline: true,
        },
      )
      .setFooter({ text: 'Janzeer mainnet' });
    if (tx.data) embed.addFields({ name: 'Memo', value: tx.data.slice(0, 200) });
    await interaction.editReply({ embeds: [embed] });
  } catch (e) {
    await interaction.editReply({ content: `Could not fetch that transaction: ${errorMessage(e)}` });
  }
}

// ---- /watch /unwatch: one WebSocket subscription for every watched address ----

interface Watch {
  channelId: string;
  /** checksummed, for display */
  address: string;
}

const watches = new Map<string, Watch>();
let ws: JanzeerRpcWs | null = null;
let activitySub: Subscription | null = null;

function watchKey(channelId: string, address: string): string {
  return `${channelId}:${address.toLowerCase()}`;
}

function isIncoming(tx: TxView, addressLower: string): boolean {
  if (tx.recipientAddress?.toLowerCase() === addressLower) return true;
  return tx.type === 'token' && tx.recipient?.toLowerCase() === addressLower;
}

async function onAddressActivity(ev: AddressActivityEvent): Promise<void> {
  const tx = ev.transaction;
  for (const watch of watches.values()) {
    if (!isIncoming(tx, watch.address.toLowerCase())) continue;
    try {
      const channel = await client.channels.fetch(watch.channelId);
      if (!channel || !channel.isSendable()) continue;
      const embed = new EmbedBuilder()
        .setColor(EMBED_COLOR)
        .setTitle(`Incoming transfer → ${watch.address}`)
        .addFields(
          { name: 'Amount', value: describeAmount(tx), inline: true },
          { name: 'From', value: tx.senderAddress === null ? '—' : `\`${tx.senderAddress}\``, inline: true },
          { name: 'Block', value: `#${ev.blockHeight}`, inline: true },
          { name: 'Hash', value: `\`${tx.hash}\`` },
          { name: 'Type', value: tx.type ?? '—', inline: true },
          { name: 'Status', value: tx.status, inline: true },
        )
        .setTimestamp();
      await channel.send({ embeds: [embed] });
    } catch (e) {
      console.error('[watch] failed to post to channel', watch.channelId, e);
    }
  }
}

async function resubscribe(): Promise<void> {
  if (activitySub) {
    await activitySub.unsubscribe().catch(() => undefined);
    activitySub = null;
  }
  const addresses = [...new Set([...watches.values()].map((w) => w.address.toLowerCase()))];
  if (addresses.length === 0) return;
  if (!ws) {
    ws = await JanzeerRpcWs.connect(WS_URL, {
      WebSocket,
      onEvent: (e) => {
        if (e.type === 'error') console.error('[ws] error', e.error);
        else if (e.type === 'close') console.error('[ws] closed, willReconnect:', e.willReconnect);
      },
    });
  }
  activitySub = await ws.subscribeAddressActivity(addresses, (ev) => {
    void onAddressActivity(ev);
  });
}

async function handleWatch(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const raw = interaction.options.getString('address', true);
  if (!isValidAddress(raw)) {
    await interaction.editReply({
      content: `Invalid Janzeer address: \`${raw}\`. Addresses are \`0x\` + 40 hex characters.`,
    });
    return;
  }
  const address = toChecksumAddress(raw);
  const key = watchKey(interaction.channelId, address);
  if (watches.has(key)) {
    await interaction.editReply({ content: `Already watching \`${address}\` in this channel.` });
    return;
  }
  if (watches.size >= MAX_WATCHES) {
    await interaction.editReply({
      content: `Watch list is full (${MAX_WATCHES} addresses). Unwatch something first with /unwatch.`,
    });
    return;
  }
  watches.set(key, { channelId: interaction.channelId, address });
  try {
    await resubscribe();
    await interaction.editReply({
      content: `Watching \`${address}\` — I'll post here when it receives a transfer.`,
    });
  } catch (e) {
    // Roll back: the feed could not be (re)started, so this watch is not live.
    watches.delete(key);
    await interaction.editReply({ content: `Could not start the live feed: ${errorMessage(e)}` });
  }
}

async function handleUnwatch(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const raw = interaction.options.getString('address', true);
  if (!isValidAddress(raw)) {
    await interaction.editReply({
      content: `Invalid Janzeer address: \`${raw}\`. Addresses are \`0x\` + 40 hex characters.`,
    });
    return;
  }
  const address = toChecksumAddress(raw);
  const key = watchKey(interaction.channelId, address);
  if (!watches.delete(key)) {
    await interaction.editReply({ content: `\`${address}\` is not watched in this channel.` });
    return;
  }
  await resubscribe().catch((e: unknown) => console.error('[watch] resubscribe failed:', e));
  await interaction.editReply({ content: `Stopped watching \`${address}\` in this channel.` });
}

// ---- slash-command registration ----

const commands = [
  new SlashCommandBuilder()
    .setName('block')
    .setDescription('Show the latest block, or a block by height')
    .addIntegerOption((o) =>
      o.setName('height').setDescription('Block height (default: latest)').setMinValue(1),
    ),
  new SlashCommandBuilder()
    .setName('balance')
    .setDescription('Show the JNZ balance of an address')
    .addStringOption((o) =>
      o.setName('address').setDescription('Janzeer address (0x + 40 hex)').setRequired(true),
    ),
  new SlashCommandBuilder()
    .setName('tx')
    .setDescription('Show a transaction status; block when final')
    .addStringOption((o) =>
      o.setName('hash').setDescription('Transaction hash (0x + 64 hex)').setRequired(true),
    ),
  new SlashCommandBuilder()
    .setName('watch')
    .setDescription('Post in this channel when an address receives a transfer')
    .addStringOption((o) =>
      o.setName('address').setDescription('Janzeer address to watch').setRequired(true),
    ),
  new SlashCommandBuilder()
    .setName('unwatch')
    .setDescription('Stop watching an address in this channel')
    .addStringOption((o) =>
      o.setName('address').setDescription('Janzeer address to stop watching').setRequired(true),
    ),
];

client.once(Events.ClientReady, (ready) => {
  console.log(`Logged in as ${ready.user.tag} — Janzeer node ${NODE_URL}`);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  try {
    switch (interaction.commandName) {
      case 'block':
        await handleBlock(interaction);
        break;
      case 'balance':
        await handleBalance(interaction);
        break;
      case 'tx':
        await handleTx(interaction);
        break;
      case 'watch':
        await handleWatch(interaction);
        break;
      case 'unwatch':
        await handleUnwatch(interaction);
        break;
      default:
        await interaction.reply({ content: 'Unknown command.', ephemeral: true });
    }
  } catch (e) {
    console.error('[command]', interaction.commandName, e);
    try {
      if (interaction.deferred) {
        await interaction.editReply({ content: 'Something went wrong — try again.' });
      } else if (!interaction.replied) {
        await interaction.reply({ content: 'Something went wrong — try again.', ephemeral: true });
      }
    } catch {
      // Interaction already expired; nothing left to do.
    }
  }
});

async function shutdown(): Promise<void> {
  ws?.close();
  client.destroy();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

async function main(): Promise<void> {
  const rest = new REST({ version: '10' }).setToken(DISCORD_TOKEN);
  const body = commands.map((c) => c.toJSON());
  if (DISCORD_GUILD_ID) {
    await rest.put(Routes.applicationGuildCommands(DISCORD_CLIENT_ID, DISCORD_GUILD_ID), { body });
    console.log(`Registered ${commands.length} commands in guild ${DISCORD_GUILD_ID}.`);
  } else {
    await rest.put(Routes.applicationCommands(DISCORD_CLIENT_ID), { body });
    console.log(`Registered ${commands.length} global commands (can take up to 1 hour to appear).`);
  }
  // Fail fast if mainnet is unreachable, so `npm start` either runs against
  // mainnet or says so loudly instead of answering every command with an error.
  const tip = await rpc.getTip();
  console.log(`Mainnet tip: #${tip.height} (${age(tip.timestamp)})`);
  await client.login(DISCORD_TOKEN);
}

main().catch((e: unknown) => {
  console.error('Startup failed:', errorMessage(e));
  process.exit(1);
});
