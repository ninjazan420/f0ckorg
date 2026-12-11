import mongoose from "mongoose";
// Import ensureIndexes dynamically to avoid circular dependencies
// import { ensureIndexes } from './ensureIndexes';

interface MongooseCache {
  conn: mongoose.Connection | null;
  promise: Promise<mongoose.Connection> | null;
  indexesEnsured: boolean;
}

declare global {
  // eslint-disable-next-line no-var
  var mongoose: MongooseCache | undefined;
}

function getMongoUri(): string {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error(
      "MONGODB_URI is not defined. Set it in .env / environment (see .env.example).",
    );
  }
  return uri;
}

// Initialize cached connection variable (serverless-safe global cache)
function getCache(): MongooseCache {
  if (!global.mongoose) {
    global.mongoose = {
      conn: null,
      promise: null,
      indexesEnsured: false,
    };
  }
  return global.mongoose;
}

function buildConnectOptions(): mongoose.ConnectOptions {
  return {
    bufferCommands: false,
    autoCreate: true,
    autoIndex: false, // Wir pflegen Indizes manuell via ensureIndexes
    maxPoolSize: Number(process.env.MONGODB_MAX_POOL_SIZE || 10),
    minPoolSize: Number(process.env.MONGODB_MIN_POOL_SIZE || 1),
    serverSelectionTimeoutMS: Number(
      process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS || 10000,
    ),
    socketTimeoutMS: Number(process.env.MONGODB_SOCKET_TIMEOUT_MS || 45000),
    connectTimeoutMS: Number(process.env.MONGODB_CONNECT_TIMEOUT_MS || 10000),
    retryWrites: true,
  };
}

async function ensureIndexesOnce(
  cached: MongooseCache,
): Promise<void> {
  if (cached.indexesEnsured) return;
  try {
    // Import ensureIndexes dynamically to avoid circular dependencies
    const { ensureIndexes } = await import("./ensureIndexes");
    await ensureIndexes();
    cached.indexesEnsured = true;
  } catch (error) {
    console.error("Failed to ensure indexes:", error);
    // Don't fail the entire connection if indexes fail
  }
}

async function dbConnect(
  retries = 3,
): Promise<mongoose.Connection | undefined> {
  const cached = getCache();

  // Lazy URI-Auflösung: kein Crash beim Build/Import ohne MONGODB_URI.
  let uri: string;
  try {
    uri = getMongoUri();
  } catch (error) {
    if (process.env.NEXT_PHASE === "phase-production-build") {
      console.warn(
        "dbConnect skipped during production build: MONGODB_URI not set.",
      );
      return undefined;
    }
    throw error;
  }

  let lastError: unknown = null;
  for (let i = 0; i < retries; i++) {
    try {
      if (cached.conn && mongoose.connection.readyState === 1) {
        // If connection already exists, ensure indexes if not done yet
        await ensureIndexesOnce(cached);
        return cached.conn;
      }
      // Stale handle (z.B. nach HMR/Disconnect) verwerfen
      if (cached.conn && mongoose.connection.readyState !== 1) {
        cached.conn = null;
        cached.promise = null;
      }

      if (!cached.promise) {
        const opts = buildConnectOptions();

        cached.promise = mongoose.connect(uri, opts).then(async (m) => {
          console.log("Connected to MongoDB");
          await ensureIndexesOnce(cached);
          return m.connection;
        });
        // Promise-Rejection sauber zurücksetzen, damit Retries neu wählen
        cached.promise.catch(() => {
          cached.promise = null;
        });
      }

      cached.conn = await cached.promise;
      return cached.conn;
    } catch (error) {
      lastError = error;
      cached.promise = null;
      cached.conn = null;
      if (i === retries - 1) break;
      await new Promise((resolve) =>
        setTimeout(resolve, 1000 * Math.pow(2, i)),
      );
    }
  }
  const message =
    lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`Failed to connect to MongoDB after ${retries} attempts: ${message}`);
}

export default dbConnect;
