// Read-only Discord bot for the Janzeer chain: /block, /balance, /tx and an optional /watch.
// It holds no key and sends no transaction. The Discord token comes from the environment.
import {
  Client,
  Events,
  GatewayIntentBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import {
  JanzeerRpc,
  JanzeerRpcWs,
  formatJnz,
  isValidAddress,
  type RpcMethods,
  type Subscription,
} from 'janzeer-sdk';

const token = process.env.DISCORD_TOKEN;
if (!token) {
  console.error('DISCORD_TOKEN is not set');
  process.exit(1);
}

const rpcUrl = process.env.JANZEER_RPC_URL ?? 'https://explorer.janzeer.org/rpc';
const wsUrl = process.env.JANZEER_WS_URL ?? 'wss://explorer.janzeer.org/rpc/ws';
const rpc: RpcMethods = new JanzeerRpc(rpcUrl);

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

/** Who watches which address, per channel: `${guildId}:${channelId}` → address */
const watches = new Map<string, { address: string; sub: Subscription }>();
let ws: JanzeerRpcWs | null = null;

const age = (ms: number) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
};

const short = (hash: string) => `${hash.slice(0, 10)}…${hash.slice(-6)}`;

async function block(interaction: ChatInputCommandInteraction) {
  const tip = await rpc.getTip();
  const b = await rpc.getBlockByNumber(tip.height, false);
  await interaction.editReply({
    content: [
      `**Block #${b.height}**`,
      `hash \`${short(b.hash)}\``,
      `${b.transactionsCount} transaction(s) · ${age(b.timestamp)}`,
      `producer \`${short(b.producer)}\``,
    ].join('\n'),
  });
}

async function balance(interaction: ChatInputCommandInteraction) {
  const address = interaction.options.getString('address', true).trim();
  if (!isValidAddress(address)) {
    await interaction.editReply('That is not a valid Janzeer address (checksum failed).');
    return;
  }
  const value = await rpc.getBalance(address);
  await interaction.editReply(`\`${address}\` holds **${formatJnz(value)}**.`);
}

async function tx(interaction: ChatInputCommandInteraction) {
  const hash = interaction.options.getString('hash', true).trim();
  const view = await rpc.getTransactionByHash(hash);
  if (view.status === 'UNKNOWN') {
    await interaction.editReply(`No transaction \`${short(hash)}\` on this chain.`);
    return;
  }
  const lines = [`\`${short(hash)}\` — **${view.status}**`];
  if (view.status === 'FINAL') {
    if (view.blockHeight !== null) {
      lines.push(`in block #${view.blockHeight}`);
      const b = await rpc.getBlockByNumber(view.blockHeight, false);
      lines.push(`block hash \`${short(b.hash)}\` · ${age(b.timestamp)}`);
    } else {
      lines.push(`block \`${view.blockHash ? short(view.blockHash) : 'unknown'}\``);
    }
  } else {
    lines.push('not committed yet — try again in a few seconds');
  }
  if (view.amount) lines.push(`amount ${formatJnz(view.amount)}`);
  if (view.data) lines.push(`memo \`${view.data.slice(0, 120)}\``);
  await interaction.editReply(lines.join('\n'));
}

async function watch(interaction: ChatInputCommandInteraction) {
  const address = interaction.options.getString('address', true).trim();
  if (!isValidAddress(address)) {
    await interaction.editReply('That is not a valid Janzeer address (checksum failed).');
    return;
  }
  if (!interaction.channelId || !interaction.guildId) {
    await interaction.editReply('Run /watch inside a server channel.');
    return;
  }
  const key = `${interaction.guildId}:${interaction.channelId}`;
  const old = watches.get(key);
  if (old) {
    await old.sub.unsubscribe().catch(() => false);
    watches.delete(key);
  }
  ws ??= await JanzeerRpcWs.connect(wsUrl);
  const sub = await ws.subscribeAddressActivity([address], async (ev) => {
    if (ev.transaction.type !== 'transfer') return;
    const amount = ev.transaction.amount ? formatJnz(ev.transaction.amount) : 'a transfer';
    const channel = interaction.channel;
    if (!channel?.isSendable()) return;
    await channel.send(
      `**${amount}** to \`${short(address)}\` in block #${ev.blockHeight}\n` +
        `tx \`${short(ev.transaction.hash)}\``,
    );
  });
  watches.set(key, { address, sub });
  await interaction.editReply(
    `Watching \`${address}\` in this channel. /unwatch to stop, /watch again to switch address.`,
  );
}

async function unwatch(interaction: ChatInputCommandInteraction) {
  if (!interaction.channelId || !interaction.guildId) {
    await interaction.editReply('Run /unwatch inside a server channel.');
    return;
  }
  const key = `${interaction.guildId}:${interaction.channelId}`;
  const entry = watches.get(key);
  if (!entry) {
    await interaction.editReply('Nothing is being watched in this channel.');
    return;
  }
  await entry.sub.unsubscribe().catch(() => false);
  watches.delete(key);
  await interaction.editReply(`Stopped watching \`${entry.address}\`.`);
}

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  await interaction.deferReply();
  try {
    if (interaction.commandName === 'block') await block(interaction);
    else if (interaction.commandName === 'balance') await balance(interaction);
    else if (interaction.commandName === 'tx') await tx(interaction);
    else if (interaction.commandName === 'watch') await watch(interaction);
    else if (interaction.commandName === 'unwatch') await unwatch(interaction);
  } catch (error) {
    const message = String(error);
    console.error(interaction.commandName, error);
    await interaction.editReply(`Failed: ${message.slice(0, 300)}`).catch(() => {});
  }
});

client.once(Events.ClientReady, async (ready) => {
  const commands = [
    new SlashCommandBuilder()
      .setName('block')
      .setDescription('Show the latest final block (height, hash, transactions, age)'),
    new SlashCommandBuilder()
      .setName('balance')
      .setDescription('Show the JNZ balance of an address')
      .addStringOption((o) => o.setName('address').setDescription('Janzeer address').setRequired(true)),
    new SlashCommandBuilder()
      .setName('tx')
      .setDescription('Show a transaction and, once final, its block')
      .addStringOption((o) => o.setName('hash').setDescription('transaction hash').setRequired(true)),
    new SlashCommandBuilder()
      .setName('watch')
      .setDescription('Post in this channel when an address receives a transfer')
      .addStringOption((o) => o.setName('address').setDescription('Janzeer address').setRequired(true)),
    new SlashCommandBuilder().setName('unwatch').setDescription('Stop watching in this channel'),
  ].map((c) => c.toJSON());

  if (process.env.DISCORD_GUILD_ID) {
    await ready.application.commands.set(commands, process.env.DISCORD_GUILD_ID);
  } else {
    await ready.application.commands.set(commands);
  }
  console.log(`ready as ${ready.user.tag}; ${commands.length} commands registered`);
});

const shutdown = async () => {
  for (const { sub } of watches.values()) await sub.unsubscribe().catch(() => false);
  ws?.close();
  await client.destroy();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await client.login(token);
