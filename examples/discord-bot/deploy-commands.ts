// Register the slash commands with Discord (run once, or after changing them).
import { REST, Routes, SlashCommandBuilder } from 'discord.js';

const commands = [
  new SlashCommandBuilder().setName('block').setDescription('Show the latest block'),
  new SlashCommandBuilder().setName('balance').setDescription('Show the JNZ balance of an address')
    .addStringOption((o) => o.setName('address').setDescription('Janzeer address').setRequired(true)),
  new SlashCommandBuilder().setName('tx').setDescription('Show the status of a transaction')
    .addStringOption((o) => o.setName('hash').setDescription('Transaction hash').setRequired(true)),
  new SlashCommandBuilder().setName('watch').setDescription('Post in this channel when an address receives a transfer')
    .addStringOption((o) => o.setName('address').setDescription('Janzeer address').setRequired(true)),
].map((c) => c.toJSON());

const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN!);
const appId = process.env.DISCORD_APP_ID!;
const guildId = process.env.DISCORD_GUILD_ID; // optional: instant in one guild

const route = guildId
  ? Routes.applicationGuildCommands(appId, guildId)
  : Routes.applicationCommands(appId);
await rest.put(route, { body: commands });
console.log(`registered ${commands.length} slash commands`);
