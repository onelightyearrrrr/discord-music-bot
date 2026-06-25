import { SlashCommandBuilder } from "discord.js";

export const commandDefinitions = [
  new SlashCommandBuilder()
    .setName("play")
    .setDescription("Play a YouTube track or add it to the queue")
    .addStringOption((option) =>
      option
        .setName("query")
        .setDescription("YouTube URL or search query")
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName("queue")
    .setDescription("Show the current track and upcoming queue"),
  new SlashCommandBuilder()
    .setName("skip")
    .setDescription("Skip the current track"),
  new SlashCommandBuilder()
    .setName("pause")
    .setDescription("Pause playback"),
  new SlashCommandBuilder()
    .setName("resume")
    .setDescription("Resume playback"),
  new SlashCommandBuilder()
    .setName("stop")
    .setDescription("Stop playback, clear the queue, and leave the voice channel"),
  new SlashCommandBuilder()
    .setName("repeat")
    .setDescription("Toggle repeating for the current track")
].map((command) => command.toJSON());
