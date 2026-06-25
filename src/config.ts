import "dotenv/config";
import { z } from "zod";

const configSchema = z.object({
  DISCORD_TOKEN: z.string().min(1),
  DISCORD_CLIENT_ID: z.string().min(1),
  DISCORD_HOME_SERVER_ID: z.string().min(1),
  DISCORD_MUSIC_TEXT_CHANNEL_ID: z.string().min(1),
  IDLE_TIMEOUT_MS: z.coerce.number().positive().default(60_000),
  MAX_TRACK_SECONDS: z.coerce.number().positive().default(7_200),
  MAX_QUEUE_SIZE: z.coerce.number().positive().default(25),
  QUEUE_SUMMARY_LIMIT: z.coerce.number().positive().default(10),
  VOICE_CONNECTION_TIMEOUT_MS: z.coerce.number().positive().default(30_000),
  VOICE_DEBUG: z.string().transform(v => ["1", "true", "yes", "on"].includes(v.toLowerCase())).default("false"),
  YTDLP_BINARY: z.string().default("yt-dlp"),
  FFMPEG_BINARY: z.string().default("ffmpeg")
});

const env = configSchema.parse(process.env);

export const config = {
  discordToken: env.DISCORD_TOKEN,
  clientId: env.DISCORD_CLIENT_ID,
  homeServerId: env.DISCORD_HOME_SERVER_ID,
  musicTextChannelId: env.DISCORD_MUSIC_TEXT_CHANNEL_ID,
  idleTimeoutMs: env.IDLE_TIMEOUT_MS,
  maxTrackSeconds: env.MAX_TRACK_SECONDS,
  maxQueueSize: env.MAX_QUEUE_SIZE,
  queueSummaryLimit: env.QUEUE_SUMMARY_LIMIT,
  voiceConnectionTimeoutMs: env.VOICE_CONNECTION_TIMEOUT_MS,
  voiceDebug: env.VOICE_DEBUG,
  ytdlpBinary: env.YTDLP_BINARY,
  ffmpegBinary: env.FFMPEG_BINARY
};

export type AppConfig = typeof config;
