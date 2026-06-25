import {
  AudioPlayerStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
  StreamType,
  VoiceConnectionStatus,
  type AudioPlayer,
  type DiscordGatewayAdapterCreator,
  type VoiceConnection
} from "@discordjs/voice";
import { PermissionFlagsBits } from "discord.js";
import type { Client, Guild, VoiceBasedChannel } from "discord.js";
import { config } from "../config.js";
import { EnqueueResult, Track, UserFacingError } from "./types.js";
import { formatDuration, resolveAudioStreamUrl } from "./youtube.js";

export class MusicSession {
  readonly voiceChannelId: string;

  private readonly client: Client;
  private readonly textChannelId: string;
  private readonly connection: VoiceConnection;
  private readonly player: AudioPlayer;
  private readonly queue: Track[] = [];
  private current: Track | undefined;
  private loopEnabled = false;
  private idleTimer: NodeJS.Timeout | undefined;
  private destroyed = false;
  private handlingIdle = false;

  static async create(
    client: Client,
    guild: Guild,
    voiceChannel: VoiceBasedChannel
  ): Promise<MusicSession> {
    await assertBotCanUseVoiceChannel(guild, voiceChannel);

    const player = createAudioPlayer();
    const connection = joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator as DiscordGatewayAdapterCreator,
      selfDeaf: true
    });

    if (config.voiceDebug) {
      connection.on("stateChange", (oldState, newState) => {
        console.log(`Voice connection state: ${oldState.status} -> ${newState.status}`);
      });
    }

    connection.on("error", (error) => {
      console.error("Voice connection error:", error);
    });

    connection.subscribe(player);

    try {
      await entersState(connection, VoiceConnectionStatus.Ready, config.voiceConnectionTimeoutMs);
    } catch (error) {
      connection.destroy();
      console.error(`Voice connection did not become ready for channel ${voiceChannel.id}:`, error);
      throw new UserFacingError("I could not join the voice channel. Check permissions and network.");
    }

    return new MusicSession(client, voiceChannel.id, connection, player);
  }

  private constructor(
    client: Client,
    voiceChannelId: string,
    connection: VoiceConnection,
    player: AudioPlayer
  ) {
    this.client = client;
    this.voiceChannelId = voiceChannelId;
    this.textChannelId = config.musicTextChannelId;
    this.connection = connection;
    this.player = player;

    this.player.on(AudioPlayerStatus.Idle, () => {
      void this.handleIdle();
    });

    this.player.on("error", (error) => {
      console.error("Audio player error:", error);
      this.current = undefined;
      this.loopEnabled = false;
      void this.handleIdle();
    });

    this.connection.on(VoiceConnectionStatus.Disconnected, () => {
      void this.destroy("Disconnected from the voice channel.");
    });
  }

  async enqueue(track: Track): Promise<EnqueueResult> {
    this.clearIdleTimer();

    if (this.current || this.player.state.status !== AudioPlayerStatus.Idle) {
      if (this.queue.length >= config.maxQueueSize) {
        throw new UserFacingError(`The queue is full at ${config.maxQueueSize} tracks.`);
      }

      this.queue.push(track);
      return { status: "queued", track, position: this.queue.length };
    }

    const started = await this.startTrack(track);

    if (!started) {
      throw new UserFacingError("Could not start playback. Check the bot logs.");
    }

    return { status: "playing", track };
  }

  async skip(): Promise<string> {
    this.loopEnabled = false;
    this.current = undefined;
    this.player.stop(true);

    if (this.queue.length === 0) {
      return "Skipped. The queue is empty.";
    }

    return "Skipped.";
  }

  pause(): string {
    if (!this.current) {
      throw new UserFacingError("Nothing is playing right now.");
    }

    if (!this.player.pause()) {
      throw new UserFacingError("Playback is already paused.");
    }

    return "Paused playback.";
  }

  resume(): string {
    if (!this.current) {
      throw new UserFacingError("Nothing is playing right now.");
    }

    if (!this.player.unpause()) {
      throw new UserFacingError("Playback is not paused.");
    }

    return "Resumed playback.";
  }

  toggleLoop(): string {
    if (!this.current) {
      throw new UserFacingError("Nothing is playing right now.");
    }

    this.loopEnabled = !this.loopEnabled;
    return this.loopEnabled ? `Loop is on for ${this.current.title}.` : "Loop is off.";
  }

  getSummary(): string {
    const lines: string[] = [];

    if (this.current) {
      lines.push(`Now playing: ${formatTrack(this.current)}`);
      lines.push(`Loop: ${this.loopEnabled ? "on" : "off"}`);
    } else {
      lines.push("Nothing is playing right now.");
    }

    if (this.queue.length === 0) {
      lines.push("Queue: empty");
      return lines.join("\n");
    }

    lines.push("Up next:");

    const visibleTracks = this.queue.slice(0, config.queueSummaryLimit);
    visibleTracks.forEach((track, index) => {
      lines.push(`${index + 1}. ${formatTrack(track)}`);
    });

    const hiddenCount = this.queue.length - visibleTracks.length;

    if (hiddenCount > 0) {
      lines.push(`...and ${hiddenCount} more.`);
    }

    return lines.join("\n");
  }

  destroy(reason?: string): void {
    if (this.destroyed) {
      return;
    }

    this.destroyed = true;
    this.clearIdleTimer();
    this.queue.length = 0;
    this.current = undefined;
    this.loopEnabled = false;
    this.player.stop(true);
    this.connection.destroy();

    if (reason) {
      console.log(reason);
    }
  }

  private async handleIdle(): Promise<void> {
    if (this.destroyed || this.handlingIdle) {
      return;
    }

    this.handlingIdle = true;

    try {
      if (this.current && this.loopEnabled) {
        const started = await this.startTrack(this.current);

        if (!started) {
          this.current = undefined;
          this.loopEnabled = false;
          await this.playNextOrWait();
        }

        return;
      }

      this.current = undefined;
      await this.playNextOrWait();
    } finally {
      this.handlingIdle = false;
    }
  }

  private async playNextOrWait(): Promise<void> {
    const nextTrack = this.queue.shift();

    if (nextTrack) {
      const started = await this.startTrack(nextTrack);

      if (!started) {
        await this.playNextOrWait();
      }

      return;
    }

    this.startIdleTimer();
  }

  private async startTrack(track: Track): Promise<boolean> {
    this.clearIdleTimer();
    this.current = track;

    try {
      const streamUrl = await resolveAudioStreamUrl(track, config);
      const resource = createAudioResource(streamUrl, {
        inputType: StreamType.Arbitrary,
        metadata: track
      });

      this.player.play(resource);
      await entersState(this.player, AudioPlayerStatus.Playing, 20_000);
      return true;
    } catch (error) {
      console.error(`Could not play ${track.url}:`, error);
      this.current = undefined;
      this.loopEnabled = false;
      await this.announce(`Could not play ${track.title}. Skipping.`);
      return false;
    }
  }

  private startIdleTimer(): void {
    this.clearIdleTimer();

    this.idleTimer = setTimeout(() => {
      void this.announce("Queue finished. Leaving the voice channel.").finally(() => {
        this.destroy();
      });
    }, config.idleTimeoutMs);
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
  }

  private async announce(content: string): Promise<void> {
    try {
      const channel = await this.client.channels.fetch(this.textChannelId);

      if (canSendMessage(channel)) {
        await channel.send({ content });
      }
    } catch (error) {
      console.error("Could not send music announcement:", error);
    }
  }
}

function formatTrack(track: Track): string {
  return `${track.title} (${formatDuration(track.durationSeconds)}) - requested by ${track.requestedByName}`;
}

async function assertBotCanUseVoiceChannel(
  guild: Guild,
  voiceChannel: VoiceBasedChannel
): Promise<void> {
  const me = guild.members.me ?? (await guild.members.fetchMe());
  const permissions = voiceChannel.permissionsFor(me);

  if (!permissions?.has(PermissionFlagsBits.ViewChannel)) {
    throw new UserFacingError("I cannot see that voice channel.");
  }

  if (!permissions.has(PermissionFlagsBits.Connect)) {
    throw new UserFacingError("I do not have permission to connect to that voice channel.");
  }

  if (!permissions.has(PermissionFlagsBits.Speak)) {
    throw new UserFacingError("I do not have permission to speak in that voice channel.");
  }

  if (voiceChannel.full && !permissions.has(PermissionFlagsBits.MoveMembers)) {
    throw new UserFacingError("That voice channel is full.");
  }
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
