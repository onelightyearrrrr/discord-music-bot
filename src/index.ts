import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  type ChatInputCommandInteraction,
  type VoiceBasedChannel
} from "discord.js";
import { config } from "./config.js";
import { MusicSession } from "./music/session.js";
import { EnqueueResult, UserFacingError } from "./music/types.js";
import { formatDuration, resolveTrack } from "./music/youtube.js";

logStartupDiagnostics();

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates]
});

let musicSession: MusicSession | undefined;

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
      await interaction.reply(musicSession?.getSummary() ?? "Nothing is playing and the queue is empty.");
      return;
    case "skip":
      await replyPublic(interaction, await requireSession(interaction).skip());
      return;
    case "pause":
      await replyPublic(interaction, requireSession(interaction).pause());
      return;
    case "resume":
      await replyPublic(interaction, requireSession(interaction).resume());
      return;
    case "stop": {
      const session = requireSession(interaction);
      session.destroy();
      musicSession = undefined;
      await replyPublic(interaction, "Stopped playback, cleared the queue, and left the voice channel.");
      return;
    }
    case "loop":
      await replyPublic(interaction, requireSession(interaction).toggleLoop());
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

  const session = await getOrCreateSession(interaction, voiceChannel);
  const result = await session.enqueue(track);
  await sendPublicPlaybackResponse(interaction, result);

  await interaction.deleteReply().catch(async () => {
    await interaction.editReply("Done.");
  });
}

function requireSession(interaction: ChatInputCommandInteraction): MusicSession {
  if (!musicSession) {
    throw new UserFacingError("Nothing is playing right now.");
  }

  const member = interaction.guild?.members.cache.get(interaction.user.id);
  if (!member?.voice.channel || member.voice.channel.id !== musicSession.voiceChannelId) {
    throw new UserFacingError("Join the active voice channel before controlling playback.");
  }

  return musicSession;
}

async function getOrCreateSession(
  interaction: ChatInputCommandInteraction,
  voiceChannel: VoiceBasedChannel
): Promise<MusicSession> {
  if (musicSession) {
    if (musicSession.voiceChannelId !== voiceChannel.id) {
      throw new UserFacingError("I am already playing in another voice channel.");
    }
    return musicSession;
  }

  musicSession = await MusicSession.create(client, interaction.guild!, voiceChannel);
  return musicSession;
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
