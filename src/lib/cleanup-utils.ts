import fs from "fs/promises";
import path from "path";
import { join } from "path";

// Constant for temp directory
const TEMP_DIR = join(process.cwd(), "public", "uploads", "temp");
// Maximum age for temporary files in milliseconds (2 hours)
const MAX_TEMP_FILE_AGE = 2 * 60 * 60 * 1000;

interface CleanupStats {
  scannedFiles: number;
  deletedFiles: number;
  deletedSize: number;
  errors: string[];
  timestamp: Date;
}

/**
 * Deletes all temporary files older than MAX_TEMP_FILE_AGE
 */
export async function cleanupTempFiles(): Promise<CleanupStats> {
  const stats: CleanupStats = {
    scannedFiles: 0,
    deletedFiles: 0,
    deletedSize: 0,
    errors: [],
    timestamp: new Date(),
  };

  try {
    console.log(`Starting cleanup of temp directory: ${TEMP_DIR}`);

    // Check if directory exists
    try {
      await fs.access(TEMP_DIR);
    } catch (error) {
      console.log(`Temp directory does not exist. Creating: ${TEMP_DIR}`);
      await fs.mkdir(TEMP_DIR, { recursive: true });
      return stats; // Nothing to clean up
    }

    // List all files in temp directory
    const files = await fs.readdir(TEMP_DIR);
    stats.scannedFiles = files.length;

    if (files.length === 0) {
      console.log("No files found in temp directory.");
      return stats;
    }

    console.log(`Found ${files.length} files in temp directory.`);

    // Current date for comparison
    const now = Date.now();

    // Check each file
    for (const filename of files) {
      const filePath = join(TEMP_DIR, filename);

      try {
        // Get file stats
        const stat = await fs.stat(filePath);

        // Check if file is too old
        const fileAge = now - stat.mtime.getTime();
        if (fileAge > MAX_TEMP_FILE_AGE) {
          const fileSizeMB = stat.size / (1024 * 1024);
          console.log(
            `Deleting old temp file: ${filename} (${fileSizeMB.toFixed(2)} MB, ${(fileAge / (60 * 1000)).toFixed(0)} minutes old)`,
          );

          // Delete file
          await fs.unlink(filePath);

          // Update stats
          stats.deletedFiles++;
          stats.deletedSize += stat.size;

          console.log(`Successfully deleted: ${filename}`);
        }
      } catch (error) {
        const errorMessage = `Error processing file ${filename}: ${error instanceof Error ? error.message : "Unknown error"}`;
        console.error(errorMessage);
        stats.errors.push(errorMessage);
      }
    }

    console.log(
      `Cleanup completed. Deleted ${stats.deletedFiles} files, freed ${(stats.deletedSize / (1024 * 1024)).toFixed(2)} MB.`,
    );

    // Write log entry
    await logCleanupOperation(stats);

    return stats;
  } catch (error) {
    const errorMessage = `Error during temp cleanup: ${error instanceof Error ? error.message : "Unknown error"}`;
    console.error(errorMessage);
    stats.errors.push(errorMessage);

    // Log result even on errors
    await logCleanupOperation(stats).catch((e) =>
      console.error("Failed to log cleanup:", e),
    );

    return stats;
  }
}

/**
 * Saves the cleanup results to a log file
 */
async function logCleanupOperation(stats: CleanupStats): Promise<void> {
  const LOG_DIR = join(process.cwd(), "logs");
  const LOG_FILE = join(LOG_DIR, "temp-cleanup.log");

  try {
    // Ensure log directory exists
    await fs.mkdir(LOG_DIR, { recursive: true });

    // Format log entry
    const logEntry = `[${stats.timestamp.toISOString()}] Scanned: ${stats.scannedFiles}, Deleted: ${stats.deletedFiles}, Freed: ${(stats.deletedSize / (1024 * 1024)).toFixed(2)} MB, Errors: ${stats.errors.length}\n`;

    // Write to log file (append)
    await fs.appendFile(LOG_FILE, logEntry, "utf8");

    console.log(`Cleanup log written to: ${LOG_FILE}`);
  } catch (error) {
    console.error("Failed to write cleanup log:", error);
  }
}
