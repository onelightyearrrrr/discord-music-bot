import { REST, Routes } from "discord.js";
import { commandDefinitions } from "./commands.js";
import { loadConfig } from "./config.js";

const config = loadConfig();
const rest = new REST({ version: "10" }).setToken(config.discordToken);

console.log(`Registering ${commandDefinitions.length} Home Server commands...`);

await rest.put(
  Routes.applicationGuildCommands(config.clientId, config.homeServerId),
  { body: commandDefinitions }
);

console.log("Registered Home Server commands.");
