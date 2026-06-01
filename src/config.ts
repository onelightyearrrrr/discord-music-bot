import "dotenv/config";

export type AppConfig = {
  discordToken: string;
  clientId: string;
  homeServerId: string;
  musicTextChannelId: string;
  idleTimeoutMs: number;
  maxTrackSeconds: number;
  maxQueueSize: number;
  queueSummaryLimit: number;
  voiceConnectionTimeoutMs: number;
  voiceDebug: boolean;
  ytdlpBinary: string;
  ffmpegBinary: string;
};

export function loadConfig(): AppConfig {
  return {
    discordToken: readRequired("DISCORD_TOKEN"),
    clientId: readRequired("DISCORD_CLIENT_ID"),
    homeServerId: readRequired("DISCORD_HOME_SERVER_ID"),
    musicTextChannelId: readRequired("DISCORD_MUSIC_TEXT_CHANNEL_ID"),
    idleTimeoutMs: readNumber("IDLE_TIMEOUT_MS", 60_000),
    maxTrackSeconds: readNumber("MAX_TRACK_SECONDS", 7_200),
    maxQueueSize: readNumber("MAX_QUEUE_SIZE", 25),
    queueSummaryLimit: readNumber("QUEUE_SUMMARY_LIMIT", 10),
    voiceConnectionTimeoutMs: readNumber("VOICE_CONNECTION_TIMEOUT_MS", 30_000),
    voiceDebug: readBoolean("VOICE_DEBUG", false),
    ytdlpBinary: process.env.YTDLP_BINARY?.trim() || "yt-dlp",
    ffmpegBinary: process.env.FFMPEG_BINARY?.trim() || "ffmpeg"
  };
}

function readBoolean(name: string, fallback: boolean): boolean {
  const rawValue = process.env[name]?.trim().toLowerCase();

  if (!rawValue) {
    return fallback;
  }

  if (["1", "true", "yes", "on"].includes(rawValue)) {
    return true;
  }

  if (["0", "false", "no", "off"].includes(rawValue)) {
    return false;
  }

  throw new Error(`${name} must be true or false`);
}

function readRequired(name: string): string {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

function readNumber(name: string, fallback: number): number {
  const rawValue = process.env[name]?.trim();

  if (!rawValue) {
    return fallback;
  }

  const value = Number(rawValue);

  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive number`);
  }

  return value;
}
