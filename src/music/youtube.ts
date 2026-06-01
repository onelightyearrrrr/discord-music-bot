import { spawn } from "node:child_process";
import type { AppConfig } from "../config.js";
import { Track, UserFacingError } from "./types.js";

type ResolveTrackInput = {
  query: string;
  requestedByUserId: string;
  requestedByName: string;
};

type YtDlpInfo = {
  id?: string;
  title?: string;
  webpage_url?: string;
  original_url?: string;
  duration?: number;
  is_live?: boolean;
  live_status?: string;
  _type?: string;
};

export async function resolveTrack(
  input: ResolveTrackInput,
  config: AppConfig
): Promise<Track> {
  const target = looksLikeUrl(input.query)
    ? input.query
    : `ytsearch1:${input.query}`;

  const output = await runProcess(config.ytdlpBinary, [
    "--dump-json",
    "--no-warnings",
    "--no-playlist",
    "--skip-download",
    target
  ]);

  const jsonLine = output.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);

  if (!jsonLine) {
    throw new UserFacingError("No playable track was found.");
  }

  let info: YtDlpInfo;

  try {
    info = JSON.parse(jsonLine) as YtDlpInfo;
  } catch (error) {
    console.error("Could not parse yt-dlp metadata:", error);
    throw new UserFacingError("No playable track was found.");
  }

  if (info._type === "playlist") {
    throw new UserFacingError("Playlists are not supported yet. Send one YouTube video or search instead.");
  }

  if (info.is_live || info.live_status === "is_live" || info.live_status === "is_upcoming") {
    throw new UserFacingError("Livestreams are not supported in v1.");
  }

  const durationSeconds = Number(info.duration ?? 0);

  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new UserFacingError("No playable track was found.");
  }

  if (durationSeconds > config.maxTrackSeconds) {
    throw new UserFacingError(`Tracks longer than ${formatDuration(config.maxTrackSeconds)} are not supported.`);
  }

  const url = info.webpage_url ?? info.original_url;

  if (!info.id || !info.title || !url) {
    throw new UserFacingError("No playable track was found.");
  }

  return {
    id: info.id,
    title: info.title,
    url,
    durationSeconds,
    requestedByUserId: input.requestedByUserId,
    requestedByName: input.requestedByName
  };
}

export async function resolveAudioStreamUrl(
  track: Track,
  config: AppConfig
): Promise<string> {
  const output = await runProcess(config.ytdlpBinary, [
    "--no-warnings",
    "--no-playlist",
    "-f",
    "bestaudio[abr<=160]/bestaudio/best",
    "-g",
    track.url
  ]);

  const streamUrl = output.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);

  if (!streamUrl) {
    throw new Error(`yt-dlp did not return an audio URL for ${track.url}`);
  }

  return streamUrl;
}

export function formatDuration(totalSeconds: number): string {
  const seconds = Math.floor(totalSeconds % 60);
  const minutes = Math.floor((totalSeconds / 60) % 60);
  const hours = Math.floor(totalSeconds / 3600);

  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, "0")}:${seconds
      .toString()
      .padStart(2, "0")}`;
  }

  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function looksLikeUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

async function runProcess(
  command: string,
  args: string[],
  timeoutMs = 35_000
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });

    let stdout = "";
    let stderr = "";
    let settled = false;

    const timeout = setTimeout(() => {
      if (settled) {
        return;
      }

      settled = true;
      child.kill("SIGKILL");
      reject(new UserFacingError("YouTube took too long to respond. Try again in a moment."));
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });

    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });

    child.on("error", (error) => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timeout);

      if (isMissingBinaryError(error)) {
        console.error(`Could not start ${command}. Check YTDLP_BINARY/FFMPEG_BINARY or the service PATH.`);
        reject(new UserFacingError("The audio resolver is not available. Check the bot service configuration."));
        return;
      }

      reject(error);
    });

    child.on("close", (code) => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timeout);

      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }

      console.error(`${command} failed with code ${code}: ${stderr}`);
      reject(new UserFacingError("No playable track was found."));
    });
  });
}

function isMissingBinaryError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}
