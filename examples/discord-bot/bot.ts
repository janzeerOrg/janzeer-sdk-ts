import { Client, GatewayIntentBits, SlashCommandBuilder, REST, Routes } from 'discord.js';
import { JanzeerRpc } from 'janzeer-sdk';

const token = process.env.DISCORD_TOKEN;
const rpcUrl = process.env.JANZEER_RPC_URL ?? 'http://localhost:7019';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const rpc = new JanzeerRpc(rpcUrl);

client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === 'block') {
    const tip = await rpc.getTip();
    await interaction.reply(`Latest block: ${tip.height}, Hash: ${tip.hash}`);
  }
});

client.login(token);
