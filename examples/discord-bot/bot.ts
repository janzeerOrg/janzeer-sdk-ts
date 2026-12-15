// Read-only Discord bot for the Janzeer blockchain, built on janzeer-sdk + discord.js.
//
// The bot holds no key and never sends a transaction: it only reads chain data
// (latest block, balances, transaction status) and can watch an address over the
// node's WebSocket feed, posting to the channel when the address receives a transfer.
//
// Configuration (environment):
//   DISCORD_TOKEN      bot token from the Discord developer portal (required)
//   DISCORD_CLIENT_ID  application id from the same page (required, used to register the slash commands)
//   JANZEER_RPC_URL    JSON-RPC base url (default: mainnet, https://explorer.janzeer.org)
//   JANZEER_WS_URL     WebSocket url (default: mainnet, wss://explorer.janzeer.org/rpc/ws)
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
  JanzeerRpc,
  JanzeerRpcWs,
  formatJnz,
  isValidAddress,
  normalizeAddress,
  type Subscription,
  type WebSocketCtor,
} from 'janzeer-sdk';

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;
if (!token) throw new Error('DISCORD_TOKEN is not set — see .env.example and README.md');
if (!clientId) throw new Error('DISCORD_CLIENT_ID is not set — see .env.example and README.md');

const rpc = new JanzeerRpc(process.env.JANZEER_RPC_URL ?? 'https://explorer.janzeer.org');
const wsUrl = process.env.JANZEER_WS_URL ?? 'wss://explorer.janzeer.org/rpc/ws';

// The node's canonical hash form has no 0x prefix (that is also how the
// explorer displays hashes); accept an optional prefix and strip it before
// lookup, because the node answers UNKNOWN for the prefixed form.
const HASH_RE = /^(0x)?[0-9a-fA-F]{64}$/;

/** "12s ago" / "3m 4s ago" / "2h 1m ago" for a millisecond timestamp. */
function age(timestampMs: number, now = Date.now()): string {
  const s = Math.max(0, Math.floor((now - timestampMs) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m ago`;
  return `${Math.floor(h / 24)}d ${h % 24}h ago`;
}

const short = (hash: string): string => (hash.length > 18 ? `${hash.slice(0, 10)}…${hash.slice(-6)}` : hash);

// ---------------------------------------------------------------------------
// /watch state: one shared WebSocket connection, subscriptions per channel.
// ---------------------------------------------------------------------------

interface Watch {
  address: string;
  subscription: Subscription;
}

/** channelId -> (address -> watch) */
const watches = new Map<string, Map<string, Watch>>();

let wsPromise: Promise<JanzeerRpcWs> | null = null;
function ws(): Promise<JanzeerRpcWs> {
  // The `ws` package is passed explicitly so this also works on Node < 22,
  // which has no global WebSocket (see src/rpc/ws.ts in the SDK).
  wsPromise ??= JanzeerRpcWs.connect(wsUrl, {
    WebSocket: WebSocket as unknown as WebSocketCtor,
    onEvent: (e) => {
      if (e.type === 'error') console.error('[janzeer ws]', e.error);
    },
  });
  return wsPromise;
}

// ---------------------------------------------------------------------------
// Slash commands
// ---------------------------------------------------------------------------

const commands = [
  new SlashCommandBuilder().setName('block').setDescription('Show the latest block on the Janzeer chain'),
  new SlashCommandBuilder()
    .setName('balance')
    .setDescription('Show the JNZ balance of an address')
    .addStringOption((o) => o.setName('address').setDescription('The address to look up (0x…)').setRequired(true)),
  new SlashCommandBuilder()
    .setName('tx')
    .setDescription('Show the status of a transaction')
    .addStringOption((o) => o.setName('hash').setDescription('The transaction hash (0x…)').setRequired(true)),
  new SlashCommandBuilder()
    .setName('watch')
    .setDescription('Post in this channel when an address receives a transfer')
    .addStringOption((o) => o.setName('address').setDescription('The address to watch (0x…)').setRequired(true)),
  new SlashCommandBuilder()
    .setName('unwatch')
    .setDescription('Stop watching an address in this channel (all of them when no address is given)')
    .addStringOption((o) => o.setName('address').setDescription('The address to stop watching (0x…)')),
];

async function cmdBlock(interaction: ChatInputCommandInteraction): Promise<void> {
  const tip = await rpc.getTip();
  const embed = new EmbedBuilder()
    .setTitle(`Block #${tip.height}`)
    .addFields(
      { name: 'Hash', value: `\`${tip.hash}\`` },
      { name: 'Transactions', value: String(tip.transactionsCount), inline: true },
      { name: 'Age', value: age(tip.timestamp), inline: true },
      { name: 'Producer', value: `\`${short(tip.producer)}\``, inline: true },
    )
    .setTimestamp(tip.timestamp);
  await interaction.editReply({ embeds: [embed] });
}

async function cmdBalance(interaction: ChatInputCommandInteraction): Promise<void> {
  const input = interaction.options.getString('address', true);
  if (!isValidAddress(input)) {
    await interaction.editReply(`\`${input}\` is not a valid Janzeer address.`);
    return;
  }
  const address = normalizeAddress(input);
  const account = await rpc.getAccount(address);
  const embed = new EmbedBuilder()
    .setTitle('Balance')
    .addFields(
      { name: 'Address', value: `\`${address}\`` },
      { name: 'Balance', value: formatJnz(account.balance), inline: true },
      { name: 'Committed', value: formatJnz(account.committedBalance), inline: true },
      { name: 'Pending transactions', value: String(account.pendingCount), inline: true },
      { name: 'Validator wallet', value: account.isValidatorWallet ? 'yes' : 'no', inline: true },
    );
  await interaction.editReply({ embeds: [embed] });
}

async function cmdTx(interaction: ChatInputCommandInteraction): Promise<void> {
  const rawHash = interaction.options.getString('hash', true);
  if (!HASH_RE.test(rawHash)) {
    await interaction.editReply(`\`${rawHash}\` does not look like a transaction hash (expected 64 hex characters, with or without a \`0x\` prefix).`);
    return;
  }
  const hash = rawHash.replace(/^0x/i, '');
  const tx = await rpc.getTransactionByHash(hash);
  if (tx.status === 'UNKNOWN') {
    await interaction.editReply(`The node has never seen transaction \`${short(hash)}\`.`);
    return;
  }
  const embed = new EmbedBuilder()
    .setTitle('Transaction')
    .addFields(
      { name: 'Hash', value: `\`${tx.hash}\`` },
      { name: 'Status', value: tx.status, inline: true },
      ...(tx.type ? [{ name: 'Type', value: tx.type, inline: true }] : []),
      ...(tx.status === 'FINAL' && tx.blockHeight != null
        ? [
            { name: 'Block', value: `#${tx.blockHeight}`, inline: true },
            { name: 'Block hash', value: `\`${tx.blockHash ?? ''}\`` },
          ]
        : []),
      ...(tx.amount != null ? [{ name: 'Amount', value: formatJnz(tx.amount), inline: true }] : []),
      ...(tx.senderAddress ? [{ name: 'From', value: `\`${tx.senderAddress}\`` }] : []),
      ...(tx.recipientAddress ? [{ name: 'To', value: `\`${tx.recipientAddress}\`` }] : []),
      ...(tx.fee != null ? [{ name: 'Fee', value: formatJnz(tx.fee), inline: true }] : []),
    );
  if (tx.timestamp != null) embed.setTimestamp(tx.timestamp);
  await interaction.editReply({ embeds: [embed] });
}

async function cmdWatch(interaction: ChatInputCommandInteraction): Promise<void> {
  const input = interaction.options.getString('address', true);
  if (!isValidAddress(input)) {
    await interaction.editReply(`\`${input}\` is not a valid Janzeer address.`);
    return;
  }
  const address = normalizeAddress(input);
  const channelId = interaction.channelId;
  const channelWatches = watches.get(channelId) ?? new Map<string, Watch>();
  watches.set(channelId, channelWatches);
  if (channelWatches.has(address)) {
    await interaction.editReply(`Already watching \`${address}\` in this channel.`);
    return;
  }

  const client = await ws();
  const subscription = await client.subscribeAddressActivity([address], (ev) => {
    const tx = ev.transaction;
    // The feed reports every transaction involving the address; the command
    // promises a post when the address RECEIVES a transfer.
    if (tx.type !== 'transfer' || tx.recipientAddress?.toLowerCase() !== address) return;
    const embed = new EmbedBuilder()
      .setTitle('Incoming transfer')
      .addFields(
        { name: 'To', value: `\`${address}\`` },
        ...(tx.amount != null ? [{ name: 'Amount', value: formatJnz(tx.amount), inline: true }] : []),
        { name: 'Block', value: `#${ev.blockHeight}`, inline: true },
        ...(tx.senderAddress ? [{ name: 'From', value: `\`${tx.senderAddress}\`` }] : []),
        { name: 'Transaction', value: `\`${tx.hash}\`` },
      );
    void (async () => {
      try {
        const channel = await discord.channels.fetch(channelId);
        if (channel?.isSendable()) await channel.send({ embeds: [embed] });
      } catch (e) {
        console.error('[watch] failed to post to channel', channelId, e);
      }
    })();
  });

  channelWatches.set(address, { address, subscription });
  await interaction.editReply(`Watching \`${address}\` — I will post here when it receives a transfer. Stop with \`/unwatch\`.`);
}

async function cmdUnwatch(interaction: ChatInputCommandInteraction): Promise<void> {
  const channelId = interaction.channelId;
  const channelWatches = watches.get(channelId);
  if (!channelWatches || channelWatches.size === 0) {
    await interaction.editReply('Nothing is being watched in this channel.');
    return;
  }
  const input = interaction.options.getString('address');
  if (input) {
    if (!isValidAddress(input)) {
      await interaction.editReply(`\`${input}\` is not a valid Janzeer address.`);
      return;
    }
    const address = normalizeAddress(input);
    const watch = channelWatches.get(address);
    if (!watch) {
      await interaction.editReply(`\`${address}\` is not being watched in this channel.`);
      return;
    }
    channelWatches.delete(address);
    await watch.subscription.unsubscribe();
    await interaction.editReply(`Stopped watching \`${address}\`.`);
    return;
  }
  const all = [...channelWatches.values()];
  channelWatches.clear();
  await Promise.all(all.map((w) => w.subscription.unsubscribe()));
  await interaction.editReply(`Stopped watching ${all.length} address(es) in this channel.`);
}

// ---------------------------------------------------------------------------
// Startup: register the commands, then log in.
// ---------------------------------------------------------------------------

const discord = new Client({ intents: [GatewayIntentBits.Guilds] });

discord.on(Events.InteractionCreate, (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  void (async () => {
    try {
      await interaction.deferReply();
      switch (interaction.commandName) {
        case 'block':
          await cmdBlock(interaction);
          break;
        case 'balance':
          await cmdBalance(interaction);
          break;
        case 'tx':
          await cmdTx(interaction);
          break;
        case 'watch':
          await cmdWatch(interaction);
          break;
        case 'unwatch':
          await cmdUnwatch(interaction);
          break;
      }
    } catch (e) {
      console.error(`[${interaction.commandName}]`, e);
      const message = 'Something went wrong talking to the Janzeer node — please try again in a moment.';
      if (interaction.deferred || interaction.replied) await interaction.editReply(message).catch(() => undefined);
      else await interaction.reply({ content: message, ephemeral: true }).catch(() => undefined);
    }
  })();
});

const rest = new REST().setToken(token);
await rest.put(Routes.applicationCommands(clientId), { body: commands.map((c) => c.toJSON()) });
console.log(`registered ${commands.length} slash commands`);

discord.once(Events.ClientReady, (ready) => {
  console.log(`logged in as ${ready.user.tag} — read-only Janzeer bot, RPC at ${rpc.url}`);
});

process.on('SIGINT', () => {
  if (wsPromise) void wsPromise.then((c) => c.close()).catch(() => undefined);
  void discord.destroy().then(() => process.exit(0));
});

await discord.login(token);
