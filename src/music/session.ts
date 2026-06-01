import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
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
import type { AppConfig } from "../config.js";
import { EnqueueResult, Track, UserFacingError } from "./types.js";
import { formatDuration, resolveAudioStreamUrl } from "./youtube.js";

export class MusicService {
  private session: MusicSession | undefined;

  constructor(
    private readonly client: Client,
    private readonly config: AppConfig
  ) {}

  async enqueue(
    guild: Guild,
    voiceChannel: VoiceBasedChannel,
    track: Track
  ): Promise<EnqueueResult> {
    const session = await this.getOrCreateSession(guild, voiceChannel);

    if (session.voiceChannelId !== voiceChannel.id) {
      throw new UserFacingError("I am already playing in another voice channel.");
    }

    return session.enqueue(track);
  }

  getSummary(): string {
    if (!this.session) {
      return "Nothing is playing and the queue is empty.";
    }

    return this.session.getSummary();
  }

  async skip(voiceChannelId: string): Promise<string> {
    const session = this.requireSessionInVoiceChannel(voiceChannelId);
    return session.skip();
  }

  pause(voiceChannelId: string): string {
    const session = this.requireSessionInVoiceChannel(voiceChannelId);
    return session.pause();
  }

  resume(voiceChannelId: string): string {
    const session = this.requireSessionInVoiceChannel(voiceChannelId);
    return session.resume();
  }

  stop(voiceChannelId: string): string {
    const session = this.requireSessionInVoiceChannel(voiceChannelId);
    session.destroy();
    this.session = undefined;
    return "Stopped playback, cleared the queue, and left the voice channel.";
  }

  loop(voiceChannelId: string): string {
    const session = this.requireSessionInVoiceChannel(voiceChannelId);
    return session.toggleLoop();
  }

  private async getOrCreateSession(
    guild: Guild,
    voiceChannel: VoiceBasedChannel
  ): Promise<MusicSession> {
    if (this.session) {
      return this.session;
    }

    const session = await MusicSession.create({
      client: this.client,
      config: this.config,
      guild,
      voiceChannel,
      onDestroyed: (destroyedSession) => {
        if (this.session === destroyedSession) {
          this.session = undefined;
        }
      }
    });

    this.session = session;
    return session;
  }

  private requireSessionInVoiceChannel(voiceChannelId: string): MusicSession {
    if (!this.session) {
      throw new UserFacingError("Nothing is playing right now.");
    }

    if (this.session.voiceChannelId !== voiceChannelId) {
      throw new UserFacingError("Join the active voice channel before controlling playback.");
    }

    return this.session;
  }
}

type MusicSessionOptions = {
  client: Client;
  config: AppConfig;
  guild: Guild;
  voiceChannel: VoiceBasedChannel;
  onDestroyed: (session: MusicSession) => void;
};

class MusicSession {
  readonly voiceChannelId: string;

  private readonly client: Client;
  private readonly config: AppConfig;
  private readonly textChannelId: string;
  private readonly onDestroyed: (session: MusicSession) => void;
  private readonly connection: VoiceConnection;
  private readonly player: AudioPlayer;
  private readonly queue: Track[] = [];
  private current: Track | undefined;
  private loopEnabled = false;
  private idleTimer: NodeJS.Timeout | undefined;
  private ffmpeg: ChildProcessByStdio<null, Readable, Readable> | undefined;
  private destroyed = false;
  private handlingIdle = false;

  static async create(options: MusicSessionOptions): Promise<MusicSession> {
    await assertBotCanUseVoiceChannel(
      options.guild,
      options.voiceChannel,
      options.config.voiceDebug
    );

    const player = createAudioPlayer();
    const connection = joinVoiceChannel({
      channelId: options.voiceChannel.id,
      guildId: options.guild.id,
      adapterCreator: options.guild.voiceAdapterCreator as DiscordGatewayAdapterCreator,
      selfDeaf: true
    });

    connection.on("stateChange", (oldState, newState) => {
      if (options.config.voiceDebug) {
        console.log(
          `Voice connection state: ${oldState.status} -> ${newState.status}`
        );
      }
    });

    connection.on("error", (error) => {
      console.error("Voice connection error:", error);
    });

    connection.subscribe(player);

    try {
      await entersState(
        connection,
        VoiceConnectionStatus.Ready,
        options.config.voiceConnectionTimeoutMs
      );
    } catch (error) {
      connection.destroy();
      console.error(
        `Voice connection did not become ready for channel ${options.voiceChannel.id}:`,
        error
      );
      throw new UserFacingError(
        "I could not join the voice channel. Check my Connect/Speak permissions and the LXC network/firewall UDP access."
      );
    }

    return new MusicSession({
      ...options,
      connection,
      player
    });
  }

  private constructor(
    options: MusicSessionOptions & {
      connection: VoiceConnection;
      player: AudioPlayer;
    }
  ) {
    this.client = options.client;
    this.config = options.config;
    this.textChannelId = options.config.musicTextChannelId;
    this.onDestroyed = options.onDestroyed;
    this.connection = options.connection;
    this.player = options.player;
    this.voiceChannelId = options.voiceChannel.id;

    this.player.on(AudioPlayerStatus.Idle, () => {
      void this.handleIdle();
    });

    this.player.on("error", (error) => {
      console.error("Audio player error:", error);
      this.current = undefined;
      this.loopEnabled = false;
      this.cleanupFfmpeg();
      void this.handleIdle();
    });

    this.connection.on(VoiceConnectionStatus.Disconnected, () => {
      void this.destroy("Disconnected from the voice channel.");
    });
  }

  async enqueue(track: Track): Promise<EnqueueResult> {
    this.clearIdleTimer();

    if (this.current || this.player.state.status !== AudioPlayerStatus.Idle) {
      if (this.queue.length >= this.config.maxQueueSize) {
        throw new UserFacingError(`The queue is full at ${this.config.maxQueueSize} tracks.`);
      }

      this.queue.push(track);
      return { status: "queued", track, position: this.queue.length };
    }

    const started = await this.startTrack(track);

    if (!started) {
      throw new UserFacingError("Could not start playback. Check the bot logs for details.");
    }

    return { status: "playing", track };
  }

  async skip(): Promise<string> {
    this.loopEnabled = false;
    this.current = undefined;
    this.cleanupFfmpeg();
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
    return this.loopEnabled
      ? `Loop is on for ${this.current.title}.`
      : "Loop is off.";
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

    const visibleTracks = this.queue.slice(0, this.config.queueSummaryLimit);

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
    this.cleanupFfmpeg();
    this.player.stop(true);
    this.connection.destroy();
    this.onDestroyed(this);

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
      this.cleanupFfmpeg();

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
    this.cleanupFfmpeg();
    this.current = track;

    try {
      const audioUrl = await resolveAudioStreamUrl(track, this.config);
      const ffmpeg = spawn(this.config.ffmpegBinary, buildFfmpegArgs(audioUrl), {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"]
      });
      this.ffmpeg = ffmpeg;

      ffmpeg.stderr.setEncoding("utf8");
      ffmpeg.stderr.on("data", (chunk: string) => {
        const message = chunk.trim();

        if (message) {
          console.warn(`ffmpeg: ${message}`);
        }
      });

      ffmpeg.on("error", (error) => {
        console.error("Could not start ffmpeg:", error);
      });

      const resource = createAudioResource(ffmpeg.stdout, {
        inputType: StreamType.OggOpus,
        metadata: track
      });

      this.player.play(resource);
      await entersState(this.player, AudioPlayerStatus.Playing, 20_000);
      return true;
    } catch (error) {
      console.error(`Could not play ${track.url}:`, error);
      this.current = undefined;
      this.loopEnabled = false;
      this.cleanupFfmpeg();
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
    }, this.config.idleTimeoutMs);
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
  }

  private cleanupFfmpeg(): void {
    if (!this.ffmpeg) {
      return;
    }

    if (!this.ffmpeg.killed) {
      this.ffmpeg.kill("SIGKILL");
    }

    this.ffmpeg = undefined;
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

function buildFfmpegArgs(audioUrl: string): string[] {
  return [
    "-hide_banner",
    "-loglevel",
    "warning",
    "-reconnect",
    "1",
    "-reconnect_streamed",
    "1",
    "-reconnect_delay_max",
    "5",
    "-i",
    audioUrl,
    "-vn",
    "-acodec",
    "libopus",
    "-b:a",
    "96k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-f",
    "ogg",
    "pipe:1"
  ];
}

function formatTrack(track: Track): string {
  return `${track.title} (${formatDuration(track.durationSeconds)}) - requested by ${track.requestedByName}`;
}

async function assertBotCanUseVoiceChannel(
  guild: Guild,
  voiceChannel: VoiceBasedChannel,
  voiceDebug: boolean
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

  if (voiceDebug) {
    console.log(
      `Voice preflight ok: channel=${voiceChannel.id} userLimit=${voiceChannel.userLimit || "none"} members=${voiceChannel.members.size}`
    );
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
