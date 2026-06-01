import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  type ChatInputCommandInteraction,
  type VoiceBasedChannel
} from "discord.js";
import { loadConfig } from "./config.js";
import { MusicService } from "./music/session.js";
import { EnqueueResult, UserFacingError } from "./music/types.js";
import { formatDuration, resolveTrack } from "./music/youtube.js";

const config = loadConfig();
logStartupDiagnostics();

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates]
});
const music = new MusicService(client, config);

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);
});

client.on(Events.InteractionCreate, (interaction) => {
  if (!interaction.isChatInputCommand()) {
    return;
  }

  void handleCommand(interaction).catch((error) => {
    void handleCommandError(interaction, error);
  });
});

await client.login(config.discordToken);

async function handleCommand(
  interaction: ChatInputCommandInteraction
): Promise<void> {
  ensureHomeServer(interaction);
  ensureMusicTextChannel(interaction);

  switch (interaction.commandName) {
    case "play":
      await handlePlay(interaction);
      return;
    case "queue":
      await interaction.reply(music.getSummary());
      return;
    case "skip":
      await replyPublic(interaction, await music.skip(await getUserVoiceChannelId(interaction)));
      return;
    case "pause":
      await replyPublic(interaction, music.pause(await getUserVoiceChannelId(interaction)));
      return;
    case "resume":
      await replyPublic(interaction, music.resume(await getUserVoiceChannelId(interaction)));
      return;
    case "stop":
      await replyPublic(interaction, music.stop(await getUserVoiceChannelId(interaction)));
      return;
    case "loop":
      await replyPublic(interaction, music.loop(await getUserVoiceChannelId(interaction)));
      return;
    default:
      throw new UserFacingError("Unknown music command.");
  }
}

async function handlePlay(
  interaction: ChatInputCommandInteraction
): Promise<void> {
  const query = interaction.options.getString("query", true).trim();

  if (!query) {
    throw new UserFacingError("Send a YouTube URL or search query.");
  }

  const voiceChannel = await getUserVoiceChannel(interaction);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const track = await resolveTrack(
    {
      query,
      requestedByUserId: interaction.user.id,
      requestedByName: await getDisplayName(interaction)
    },
    config
  );

  const result = await music.enqueue(interaction.guild!, voiceChannel, track);
  await sendPublicPlaybackResponse(interaction, result);

  await interaction.deleteReply().catch(async () => {
    await interaction.editReply("Done.");
  });
}

async function getUserVoiceChannel(
  interaction: ChatInputCommandInteraction
): Promise<VoiceBasedChannel> {
  if (!interaction.guild) {
    throw new UserFacingError("Music commands can only be used in the Home Server.");
  }

  const member = await interaction.guild.members.fetch(interaction.user.id);
  const voiceChannel = member.voice.channel;

  if (!voiceChannel) {
    throw new UserFacingError("Join a voice channel first, then use the music command.");
  }

  return voiceChannel;
}

async function getUserVoiceChannelId(
  interaction: ChatInputCommandInteraction
): Promise<string> {
  return (await getUserVoiceChannel(interaction)).id;
}

async function getDisplayName(
  interaction: ChatInputCommandInteraction
): Promise<string> {
  if (!interaction.guild) {
    return interaction.user.username;
  }

  const member = await interaction.guild.members.fetch(interaction.user.id);
  return member.displayName;
}

function ensureHomeServer(interaction: ChatInputCommandInteraction): void {
  if (interaction.guildId !== config.homeServerId) {
    throw new UserFacingError("This bot is only configured for the Home Server.");
  }
}

function ensureMusicTextChannel(interaction: ChatInputCommandInteraction): void {
  if (interaction.channelId !== config.musicTextChannelId) {
    throw new UserFacingError(`Use <#${config.musicTextChannelId}> for music commands.`);
  }
}

async function sendPublicPlaybackResponse(
  interaction: ChatInputCommandInteraction,
  result: EnqueueResult
): Promise<void> {
  const content =
    result.status === "playing"
      ? `Now playing: ${formatTrack(result.track)}`
      : `Queued #${result.position}: ${formatTrack(result.track)}`;

  const channel = interaction.channel;

  if (canSendMessage(channel)) {
    await channel.send({ content });
    return;
  }

  const fallbackChannel = await interaction.client.channels.fetch(
    config.musicTextChannelId
  );

  if (canSendMessage(fallbackChannel)) {
    await fallbackChannel.send({ content });
  }
}

async function replyPublic(
  interaction: ChatInputCommandInteraction,
  content: string
): Promise<void> {
  if (interaction.replied || interaction.deferred) {
    await interaction.followUp({ content });
    return;
  }

  await interaction.reply({ content });
}

async function replyPrivate(
  interaction: ChatInputCommandInteraction,
  content: string
): Promise<void> {
  if (interaction.deferred || interaction.replied) {
    await interaction.editReply({ content });
    return;
  }

  await interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

async function handleCommandError(
  interaction: ChatInputCommandInteraction,
  error: unknown
): Promise<void> {
  if (error instanceof UserFacingError) {
    await replyPrivate(interaction, error.message);
    return;
  }

  console.error("Unexpected command error:", error);
  await replyPrivate(interaction, "Something went wrong. Check the bot logs.");
}

function formatTrack(track: EnqueueResult["track"]): string {
  return `${track.title} (${formatDuration(track.durationSeconds)}) - requested by ${track.requestedByName}`;
}

function canSendMessage(
  channel: unknown
): channel is { send: (message: { content: string }) => Promise<unknown> } {
  return (
    typeof channel === "object" &&
    channel !== null &&
    "send" in channel &&
    typeof channel.send === "function"
  );
}

function logStartupDiagnostics(): void {
  console.log(`Node version: ${process.version}`);
  console.log(`NODE_OPTIONS: ${process.env.NODE_OPTIONS || "(unset)"}`);
  console.log(`yt-dlp binary: ${config.ytdlpBinary}`);
  console.log(`ffmpeg binary: ${config.ffmpegBinary}`);
  console.log(`Voice connection timeout: ${config.voiceConnectionTimeoutMs}ms`);
  console.log(`Voice debug: ${config.voiceDebug ? "on" : "off"}`);
}
