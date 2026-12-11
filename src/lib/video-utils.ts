import { spawn } from "child_process";
import fs from "fs/promises";
import path from "path";
import { v4 as uuidv4 } from "uuid";
import { promisify } from "util";
import { exec } from "child_process";
import {
  buildFfmpegArgs,
  type FfmpegQualityOptions,
} from "@/lib/premium-limits";

const execAsync = promisify(exec);

interface VideoMetadata {
  width: number;
  height: number;
  durationSeconds: number;
  bitrate: number;
  codec: string;
}

/**
 * Find ffmpeg binary path
 */
export async function findFfmpegPath(): Promise<string> {
  const possiblePaths = [
    "/usr/bin/ffmpeg",
    "/usr/local/bin/ffmpeg",
    "/opt/homebrew/bin/ffmpeg",
    "ffmpeg", // fallback to PATH
  ];

  for (const ffmpegPath of possiblePaths) {
    try {
      if (ffmpegPath !== "ffmpeg") {
        await fs.access(ffmpegPath);
        return ffmpegPath;
      } else {
        // Cross-platform check: verify ffmpeg is in PATH
        await execAsync(
          process.platform === "win32" ? "where ffmpeg" : "which ffmpeg",
        );
        return "ffmpeg";
      }
    } catch {
      continue;
    }
  }

  throw new Error("ffmpeg not found. Please install FFmpeg.");
}

/**
 * Find ffprobe binary path
 */
export async function findFfprobePath(): Promise<string> {
  const possiblePaths = [
    "/usr/bin/ffprobe",
    "/usr/local/bin/ffprobe",
    "/opt/homebrew/bin/ffprobe",
    "ffprobe", // fallback to PATH
  ];

  for (const ffprobePath of possiblePaths) {
    try {
      if (ffprobePath !== "ffprobe") {
        // Check if file exists for absolute paths
        await fs.access(ffprobePath);
        return ffprobePath;
      } else {
        // Test if ffprobe is in PATH (cross-platform)
        await execAsync(
          process.platform === "win32" ? "where ffprobe" : "which ffprobe",
        );
        return "ffprobe";
      }
    } catch {
      continue;
    }
  }

  throw new Error("ffprobe not found. Please install FFmpeg.");
}

/**
 * Extract metadata from video file using FFprobe
 */
export async function getVideoMetadata(buffer: Buffer): Promise<VideoMetadata> {
  // Create temporary file for the buffer
  const tempDir = path.join(process.cwd(), "public", "uploads", "temp");
  const tempFilePath = path.join(tempDir, `temp_${uuidv4()}.mp4`);

  try {
    // Ensure temporary directory exists
    await fs.mkdir(tempDir, { recursive: true });

    // Write buffer to temporary file
    await fs.writeFile(tempFilePath, buffer);

    // Find ffprobe binary
    const ffprobePath = await findFfprobePath();
    console.log(`Using ffprobe at: ${ffprobePath}`);

    return new Promise((resolve, reject) => {
      // Use FFprobe to extract video metadata
      const ffprobe = spawn(
        ffprobePath,
        [
          "-v",
          "error",
          "-select_streams",
          "v:0",
          "-show_entries",
          "stream=width,height,codec_name,duration,bit_rate",
          "-of",
          "json",
          tempFilePath,
        ],
        {
          env: {
            ...process.env,
            PATH: [
              ...new Set([
                ...(process.env.PATH || "").split(path.delimiter),
                "/usr/bin",
                "/usr/local/bin",
                "/opt/homebrew/bin",
              ]),
            ].join(path.delimiter),
          },
        },
      );

      let stdout = "";
      let stderr = "";
      let settled = false;

      const cleanup = async () => {
        try {
          await fs.unlink(tempFilePath);
        } catch {
          // Ignore if file doesn't exist
        }
      };

      ffprobe.stdout.on("data", (data) => {
        stdout += data.toString();
      });

      ffprobe.stderr.on("data", (data) => {
        stderr += data.toString();
      });

      ffprobe.on("error", (error) => {
        console.error("FFprobe spawn error:", error);
        if (!settled) {
          settled = true;
          cleanup();
          reject(new Error(`Failed to spawn ffprobe: ${error.message}`));
        }
      });

      ffprobe.on("close", (code) => {
        console.log(`FFprobe exited with code: ${code}`);
        console.log(`FFprobe stderr: ${stderr}`);

        if (!settled) {
          settled = true;
          cleanup();

          if (code === 0) {
            try {
              const data = JSON.parse(stdout);
              const stream = data.streams?.[0];

              if (!stream) {
                return reject(new Error("No video stream found"));
              }

              const metadata: VideoMetadata = {
                width: stream.width || 0,
                height: stream.height || 0,
                durationSeconds: parseFloat(stream.duration || "0"),
                bitrate: parseInt(stream.bit_rate || "0", 10),
                codec: stream.codec_name || "unknown",
              };

              resolve(metadata);
            } catch (error) {
              reject(
                new Error(
                  `Failed to parse ffprobe output: ${error instanceof Error ? error.message : "Unknown error"}`,
                ),
              );
            }
          } else {
            reject(new Error(`ffprobe exited with code ${code}: ${stderr}`));
          }
        }
      });
    });
  } catch (error) {
    // Delete temporary file on error
    try {
      await fs.unlink(tempFilePath);
    } catch {
      // Ignore if file doesn't exist
    }

    throw new Error(
      `Failed to analyze video: ${error instanceof Error ? error.message : "Unknown error"}`,
    );
  }
}

/**
 * Transcode video to a "safe" format (MP4/WebM) and clean it.
 *
 * Quality tiers (see `src/lib/premium-limits.ts`):
 *  - Free uploads pass `{ maxHeight: 720, crf: 23 }` (720p downscale).
 *  - Premium uploads with "keep original quality" pass `{ crf: 18 }`
 *    (no scale filter — original resolution is preserved, mp4
 *    compatibility is still normalized).
 *  - Omitting `quality` keeps the legacy 1920px-width cap (back-compat).
 */
export async function transcodeVideo(
  inputPath: string,
  outputPath: string,
  onProgress?: (progress: number) => void,
  quality?: FfmpegQualityOptions,
): Promise<void> {
  const ffmpegPath = await findFfmpegPath();

  // Get duration from input file using ffprobe directly (avoids creating another temp file)
  const ffprobePath = await findFfprobePath();
  let duration = 0;

  // Use Promise-based ffprobe call since spawn errors are emitted via events, not thrown
  try {
    duration = await new Promise<number>((resolve, reject) => {
      const ffprobe = spawn(ffprobePath, [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=duration",
        "-of",
        "json",
        inputPath,
      ]);

      let stdout = "";
      let stderr = "";

      ffprobe.stdout.on("data", (data) => {
        stdout += data.toString();
      });
      ffprobe.stderr.on("data", (data) => {
        stderr += data.toString();
      });

      ffprobe.on("error", (err) => {
        reject(new Error(`Failed to spawn ffprobe: ${err.message}`));
      });

      ffprobe.on("close", (code) => {
        if (code === 0) {
          try {
            const data = JSON.parse(stdout);
            const stream = data.streams?.[0];
            if (stream?.duration) {
              resolve(parseFloat(stream.duration));
              return;
            }
          } catch {
            /* ignore parse errors */
          }
          resolve(0);
        } else {
          // Non-zero exit is not fatal, just means no duration for progress
          resolve(0);
        }
      });
    });
  } catch {
    // ffprobe failed - progress tracking will be disabled, but transcoding continues
    duration = 0;
  }

  return new Promise((resolve, reject) => {
    // -y: overwrite output
    // -i: input
    // -c:v libx264: h264 codec
    // -preset superfast: faster encoding
    // -crf N: quality setting (lower = better)
    // -vf scale: downscale cap for the free tier (omitted for
    //   premium keep-original so the source resolution is preserved)
    // -c:a aac: audio codec
    // -b:a 128k: audio bitrate
    // -movflags +faststart: optimize for web streaming
    const args = quality
      ? buildFfmpegArgs(inputPath, outputPath, quality)
      : [
          "-y",
          "-i",
          inputPath,
          "-c:v",
          "libx264",
          "-preset",
          "superfast",
          "-crf",
          "23",
          "-vf",
          "scale='min(1920,iw)':-2",
          "-c:a",
          "aac",
          "-b:a",
          "128k",
          "-movflags",
          "+faststart",
          outputPath,
        ];
    const ffmpeg = spawn(ffmpegPath, args);

    ffmpeg.stderr.on("data", (data) => {
      const output = data.toString();
      // Simple progress parsing from ffmpeg output
      const timeMatch = output.match(/time=(\d{2}:\d{2}:\d{2}.\d{2})/);
      if (timeMatch && onProgress && duration > 0) {
        const timeStr = timeMatch[1];
        const [hours, minutes, seconds] = timeStr.split(":").map(parseFloat);
        const currentTime = hours * 3600 + minutes * 60 + seconds;
        const progress = Math.min(
          99,
          Math.round((currentTime / duration) * 100),
        );
        onProgress(progress);
      }
    });

    ffmpeg.on("close", (code) => {
      if (code === 0) {
        if (onProgress) onProgress(100);
        resolve();
      } else {
        reject(new Error(`FFmpeg exited with code ${code}`));
      }
    });

    ffmpeg.on("error", (err) => {
      reject(err);
    });
  });
}
