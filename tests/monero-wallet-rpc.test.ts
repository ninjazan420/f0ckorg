import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  buildDigestAuthorization,
  describeMoneroRpcConfig,
  findPaymentCandidates,
  getIncomingTransfers,
  getMoneroWalletRpcUrl,
  getWalletHeight,
  matchPaymentCandidate,
  moneroRpcCall,
  readMoneroCheckOptions,
  type MoneroIncomingTransfer,
  type MoneroTransport,
  type MoneroTransportRequest,
  type MoneroTransportResponse,
} from "@/lib/moneroWalletRpc";

/**
 * Offline tests for the admin payment check and the receive-only invariant.
 *
 * Nothing here contacts a wallet, a node or a price API: every RPC answer
 * comes from an injected transport fake. The transport seam is the one the
 * production code really uses (a node:http agent pinned to a single
 * keep-alive socket), so the fakes model exactly that contract: one request
 * in, one response out, with the digest 401 as a status.
 */

const RPC_URL = "http://monero:secret@monero-wallet-rpc:18083";
const CHALLENGE =
  'Digest realm="monero-rpc", nonce="abc123", qop="auth", algorithm=MD5';

/**
 * Transport fake that answers a fixed JSON-RPC result per method. With
 * `digest` it first replies 401 with a WWW-Authenticate challenge, the way
 * monero-wallet-rpc does, and only accepts the call once it is signed.
 */
function rpcTransport(
  answers: Record<string, unknown>,
  options: { digest?: boolean } = {},
) {
  const calls: Array<{
    url: string;
    method: string;
    params: unknown;
    authorization: string | null;
  }> = [];
  const transport: MoneroTransport = async (
    request: MoneroTransportRequest,
  ): Promise<MoneroTransportResponse> => {
    const body = JSON.parse(request.body);
    const authorization = request.headers.authorization ?? null;
    calls.push({
      url: `http://${request.hostname}:${request.port}${request.path}`,
      method: body.method,
      params: body.params,
      authorization,
    });

    if (authorization === null && options.digest) {
      return {
        status: 401,
        headers: { "www-authenticate": CHALLENGE },
        body: "",
      };
    }

    const result = answers[body.method];
    if (result instanceof Error) {
      return {
        status: 500,
        headers: {},
        body: JSON.stringify({ error: { message: result.message } }),
      };
    }
    if (result === undefined) {
      return {
        status: 404,
        headers: {},
        body: JSON.stringify({ error: { message: "unknown method" } }),
      };
    }
    return {
      status: 200,
      headers: {},
      body: JSON.stringify({ jsonrpc: "2.0", id: "0", result }),
    };
  };
  return { transport, calls };
}

describe("monero-wallet-rpc client", () => {
  it("posts JSON-RPC to <url>/json_rpc with the method and params", async () => {
    const { transport, calls } = rpcTransport({ get_height: { height: 3_781_264 } });

    const height = await getWalletHeight(RPC_URL, { transport });

    expect(height).toBe(3_781_264);
    expect(calls).toHaveLength(1);
    // Credentials are parsed out of the URL, never sent with the request.
    expect(calls[0].url).toBe("http://monero-wallet-rpc:18083/json_rpc");
    expect(calls[0].url).not.toContain("secret");
    expect(calls[0].method).toBe("get_height");
    expect(calls[0].params).toEqual({});
  });

  it("returns the raw result object for a successful call", async () => {
    const { transport } = rpcTransport({ ping: { status: "OK" } });
    await expect(moneroRpcCall(RPC_URL, "ping", {}, { transport })).resolves.toEqual({
      status: "OK",
    });
  });

  it("throws when the wallet answers with a JSON-RPC error", async () => {
    const { transport } = rpcTransport({ get_height: new Error("no wallet is open") });
    await expect(getWalletHeight(RPC_URL, { transport })).rejects.toThrow(
      /wallet RPC get_height: no wallet is open/,
    );
  });

  it("throws on a non-JSON response instead of guessing", async () => {
    const transport: MoneroTransport = async () => ({
      status: 200,
      headers: {},
      body: "<html>502 Bad Gateway</html>",
    });

    await expect(getWalletHeight(RPC_URL, { transport })).rejects.toThrow(/non-JSON/);
  });

  it("turns transport failures into an error, not a hang", async () => {
    const transport: MoneroTransport = async () => {
      throw new Error("socket hang up");
    };

    await expect(getWalletHeight(RPC_URL, { transport })).rejects.toThrow(
      /wallet RPC get_height: socket hang up/,
    );
  });

  it("refuses to run at all without a configured URL", async () => {
    const { transport } = rpcTransport({ get_height: { height: 1 } });
    await expect(getWalletHeight("", { transport })).rejects.toThrow(
      /MONERO_WALLET_RPC_URL/,
    );
  });

  it("asks once and signs nothing when the wallet answers 200", async () => {
    const { transport, calls } = rpcTransport({ get_height: { height: 7 } });

    await expect(getWalletHeight(RPC_URL, { transport })).resolves.toBe(7);
    expect(calls).toHaveLength(1);
    expect(calls[0].authorization).toBeNull();
  });

  it("rejects a URL with an unsupported protocol instead of guessing", async () => {
    const { transport } = rpcTransport({ get_height: { height: 1 } });
    await expect(
      getWalletHeight("ftp://monero:secret@monero-wallet-rpc:18083", { transport }),
    ).rejects.toThrow(/unsupported RPC protocol/);
  });

  it("maps incoming_transfers to atomic amounts with confirmations", async () => {
    const { transport } = rpcTransport({
      incoming_transfers: {
        transfers: [
          { amount: 18077000000, tx_hash: "a".repeat(64), block_height: 3_781_250 },
          { amount: 99960000000, tx_hash: "b".repeat(64), block_height: 0 }, // in pool
          { amount: null, tx_hash: "c".repeat(64) }, // unusable row
        ],
      },
    });

    const { height, transfers } = await getIncomingTransfers(RPC_URL, {
      transport,
      currentHeight: 3_781_260,
    });

    expect(height).toBe(3_781_260);
    expect(transfers).toHaveLength(2);
    expect(transfers[0]).toEqual({
      txHash: "a".repeat(64),
      amountPiconero: BigInt("18077000000"),
      blockHeight: 3_781_250,
      // Mined at 3781250, tip 3781260 -> 11 confirmations, not 10.
      confirmations: 11,
      ticker: "xmr",
    });
    expect(transfers[1].confirmations).toBeNull();
    expect(transfers[1].amountPiconero).toBe(BigInt("99960000000"));
  });

  it("asks the wallet for its height when none was passed", async () => {
    const { transport, calls } = rpcTransport({
      get_height: { height: 100 },
      incoming_transfers: {
        transfers: [{ amount: 1, tx_hash: "d".repeat(64), block_height: 95 }],
      },
    });

    const { height, transfers } = await getIncomingTransfers(RPC_URL, { transport });

    expect(height).toBe(100);
    expect(calls.map((c) => c.method)).toEqual(["incoming_transfers", "get_height"]);
    expect(transfers[0].confirmations).toBe(6);
  });
});

/**
 * monero-wallet-rpc authenticates with HTTP digest, and epee scopes the
 * challenge nonce to the TCP connection that received it - so the signed
 * retry has to ride the same socket (the production agent guarantees it).
 * These tests pin the hash math and the handshake shape.
 */
describe("digest auth handshake", () => {
  // The RFC 2617 §3.5.2 example: proves the MD5 math without a wallet.
  const RFC_CHALLENGE =
    'Digest realm="testrealm@host.com", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", qop="auth"';

  it("matches the RFC 2617 §3.5.2 example response hash exactly", () => {
    const header = buildDigestAuthorization(RFC_CHALLENGE, {
      user: "Mufasa",
      pass: "Circle Of Life",
      method: "GET",
      uri: "/dir/index.html",
      cnonce: "0a4f113b",
      nc: "00000001",
    });

    // The published vector: MD5(HA1:nonce:nc:cnonce:qop:HA2).
    expect(header).toContain('response="6629fae49393a05397450978507c4ef1"');
    expect(header).toContain('username="Mufasa"');
    expect(header).toContain('realm="testrealm@host.com"');
    expect(header).toContain('qop=auth');
    expect(header).toContain("nc=00000001");
    expect(header).toContain('cnonce="0a4f113b"');
    expect(header?.startsWith("Digest ")).toBe(true);
  });

  it("falls back to the legacy form when the server offers no qop", () => {
    const header = buildDigestAuthorization('Digest realm="r", nonce="n"', {
      user: "u",
      pass: "p",
      method: "POST",
      uri: "/json_rpc",
      cnonce: "c",
      nc: "00000001",
    });

    const md5 = (value: string) => crypto.createHash("md5").update(value).digest("hex");
    const expected = md5(`${md5("u:r:p")}:n:${md5("POST:/json_rpc")}`);
    expect(header).toContain(`response="${expected}"`);
    expect(header).not.toContain("qop=");
    expect(header).not.toContain("nc=");
  });

  it("refuses to build a header without a nonce", () => {
    expect(
      buildDigestAuthorization('Digest realm="r"', {
        user: "u",
        pass: "p",
        method: "POST",
        uri: "/json_rpc",
      }),
    ).toBeNull();
  });

  it("answers the wallet's 401 challenge with a signed retry, exactly once", async () => {
    const { transport, calls } = rpcTransport(
      { get_height: { height: 42 } },
      { digest: true },
    );

    const height = await getWalletHeight(RPC_URL, { transport });

    expect(height).toBe(42);
    expect(calls).toHaveLength(2);
    // First try goes out unauthenticated; the digest header answers the 401.
    expect(calls[0].authorization).toBeNull();
    expect(calls[1].authorization).toMatch(/^Digest username="monero"/);
    expect(calls[1].authorization).toMatch(/response="[0-9a-f]{32}"/);
    expect(calls[1].authorization).toMatch(/nc=00000001/);
    // Neither request carries credentials in its target.
    expect(calls[0].url).toBe("http://monero-wallet-rpc:18083/json_rpc");
    expect(calls[1].url).toBe("http://monero-wallet-rpc:18083/json_rpc");
  });

  it("signs with a fresh client nonce for every call", async () => {
    const { transport, calls } = rpcTransport(
      { get_height: { height: 1 }, get_address: { address: "4x" } },
      { digest: true },
    );

    await getWalletHeight(RPC_URL, { transport });
    await moneroRpcCall(RPC_URL, "get_address", {}, { transport });

    const cnonces = calls
      .map((call) => /cnonce="([^"]+)"/.exec(call.authorization ?? "")?.[1])
      .filter(Boolean);
    expect(cnonces).toHaveLength(2);
    expect(new Set(cnonces).size).toBe(2);
  });

  it("surfaces a rejected digest as an error instead of looping", async () => {
    const transport: MoneroTransport = async () => ({
      status: 401,
      headers: { "www-authenticate": CHALLENGE },
      body: "",
    });

    await expect(getWalletHeight(RPC_URL, { transport })).rejects.toThrow(/HTTP 401/);
  });

  it("cannot handshake without credentials in the URL and fails closed", async () => {
    let calls = 0;
    const transport: MoneroTransport = async () => {
      calls += 1;
      return {
        status: 401,
        headers: { "www-authenticate": CHALLENGE },
        body: "",
      };
    };

    await expect(
      getWalletHeight("http://127.0.0.1:18083", { transport }),
    ).rejects.toThrow(/HTTP 401/);
    expect(calls).toBe(1);
  });

  it("treats a 401 without a WWW-Authenticate header as a plain failure", async () => {
    const transport: MoneroTransport = async () => ({
      status: 401,
      headers: {},
      body: "no challenge here",
    });

    await expect(getWalletHeight(RPC_URL, { transport })).rejects.toThrow(/HTTP 401/);
  });

  it("reads the challenge when the header arrives as an array", async () => {
    // Some servers send the challenge more than once (MD5 and MD5-sess,
    // like epee does); the joined or repeated header must still parse.
    let calls = 0;
    const arrayTransport: MoneroTransport = async (request) => {
      calls += 1;
      if ((request.headers.authorization ?? null) === null) {
        return {
          status: 401,
          headers: {
            "www-authenticate": [
              'Digest realm="monero-rpc", nonce="n1", qop="auth", algorithm=MD5',
              'Digest realm="monero-rpc", nonce="n1", qop="auth", algorithm=MD5-sess',
            ],
          },
          body: "",
        };
      }
      expect(request.headers.authorization).toMatch(/^Digest username="monero"/);
      expect(request.headers.authorization).toContain('nonce="n1"');
      return { status: 200, headers: {}, body: '{"result":{"height":5}}' };
    };

    const height = await getWalletHeight(RPC_URL, { transport: arrayTransport });
    expect(height).toBe(5);
    expect(calls).toBe(2);
  });
});

describe("matching a ticket against the wallet", () => {
  // `0n` literals need target ES2020; this project stays on ES2017.
  const p = (value: string | number) => BigInt(value);

  const transfer: MoneroIncomingTransfer = {
    txHash: "a".repeat(64),
    amountPiconero: p("18077000000"),
    blockHeight: 3_781_250,
    confirmations: 11,
    ticker: "xmr",
  };

  it("matches when the wallet holds exactly the frozen amount", () => {
    const candidate = matchPaymentCandidate(
      { id: "p1", xmrAmount: 0.018077 },
      [transfer],
    );
    expect(candidate?.amountMatches).toBe(true);
    expect(candidate?.hashMatches).toBe(false);
    expect(candidate?.settled).toBe(true);
    expect(candidate?.txHash).toBe("a".repeat(64));
  });

  it("prefers the tx hash the user reported over a plain amount match", () => {
    const other: MoneroIncomingTransfer = {
      ...transfer,
      txHash: "b".repeat(64),
      amountPiconero: p("18077000000"),
      blockHeight: 3_781_240,
      confirmations: 21,
      ticker: "xmr",
    };
    const candidate = matchPaymentCandidate(
      { id: "p1", xmrAmount: 0.018077, txHash: "a".repeat(64) },
      [other, transfer],
    );
    expect(candidate?.txHash).toBe("a".repeat(64));
    expect(candidate?.hashMatches).toBe(true);
    expect(candidate?.confirmations).toBe(11);
  });

  it("matches a reported tx hash even when the amount differs", () => {
    const candidate = matchPaymentCandidate(
      { id: "p1", xmrAmount: 0.5, txHash: "a".repeat(64) },
      [transfer],
    );
    expect(candidate?.hashMatches).toBe(true);
    expect(candidate?.amountMatches).toBe(false);
  });

  it("returns null when nothing in the wallet fits", () => {
    expect(matchPaymentCandidate({ id: "p1", xmrAmount: 0.5 }, [transfer])).toBeNull();
    expect(matchPaymentCandidate({ id: "p1", xmrAmount: 0 }, [transfer])).toBeNull();
    expect(matchPaymentCandidate({ id: "p1", xmrAmount: 0.018077 }, [])).toBeNull();
  });

  it("does not call an unconfirmed transfer settled", () => {
    const unconfirmed: MoneroIncomingTransfer = {
      ...transfer,
      blockHeight: 0,
      confirmations: null,
    };
    const candidate = matchPaymentCandidate(
      { id: "p1", xmrAmount: 0.018077 },
      [unconfirmed],
    );
    expect(candidate?.settled).toBe(false);
    expect(candidate?.amountMatches).toBe(true);
  });

  it("is case-insensitive about the reported tx hash", () => {
    const candidate = matchPaymentCandidate(
      { id: "p1", xmrAmount: 1, txHash: "A".repeat(64) },
      [transfer],
    );
    expect(candidate?.hashMatches).toBe(true);
  });
});

describe("findPaymentCandidates", () => {
  // `0n` literals need target ES2020; this project stays on ES2017.
  const p = (value: string | number) => BigInt(value);

  it("answers one candidate per open ticket in a single RPC round", async () => {
    const { transport, calls } = rpcTransport({
      incoming_transfers: {
        transfers: [
          { amount: 18077000000, tx_hash: "a".repeat(64), block_height: 100 },
        ],
      },
      get_height: { height: 110 },
    });

    const result = await findPaymentCandidates(
      RPC_URL,
      [
        { id: "p1", xmrAmount: 0.018077 },
        { id: "p2", xmrAmount: 0.09996 },
      ],
      { transport },
    );

    expect(calls.map((c) => c.method)).toEqual(["incoming_transfers", "get_height"]);
    expect(result.height).toBe(110);
    expect(result.candidates.p1?.amountPiconero).toBe(BigInt("18077000000"));
    expect(result.candidates.p2).toBeNull();
  });
});

describe("RPC configuration reporting", () => {
  it("reports presence only and never the URL with its credentials", () => {
    const described = describeMoneroRpcConfig({ MONERO_WALLET_RPC_URL: RPC_URL });
    expect(described).toEqual({ configured: true });
    expect(JSON.stringify(described)).not.toContain("secret");
    expect(JSON.stringify(described)).not.toContain("monero-wallet-rpc");
  });

  it("treats a blank URL as unconfigured", () => {
    expect(getMoneroWalletRpcUrl({ MONERO_WALLET_RPC_URL: "   " })).toBeNull();
    expect(getMoneroWalletRpcUrl({})).toBeNull();
    expect(getMoneroWalletRpcUrl({ MONERO_WALLET_RPC_URL: `  ${RPC_URL}  ` })).toBe(RPC_URL);
    expect(describeMoneroRpcConfig({}).configured).toBe(false);
  });
});

describe("check options from the environment", () => {
  it("defaults to 10 confirmations and a 15s timeout", () => {
    expect(readMoneroCheckOptions({})).toEqual({
      minConfirmations: 10,
      timeoutMs: 15000,
    });
  });

  it("honours a configured confirmation count and timeout", () => {
    expect(
      readMoneroCheckOptions({
        MONERO_MIN_CONFIRMATIONS: "3",
        MONERO_RPC_TIMEOUT_MS: "2500",
      }),
    ).toEqual({ minConfirmations: 3, timeoutMs: 2500 });
  });

  it("accepts zero confirmations (an operator may want to see fresh transfers)", () => {
    expect(readMoneroCheckOptions({ MONERO_MIN_CONFIRMATIONS: "0" }).minConfirmations).toBe(0);
  });

  it("clamps nonsense instead of failing the route", () => {
    expect(readMoneroCheckOptions({ MONERO_MIN_CONFIRMATIONS: "-5" }).minConfirmations).toBe(0);
    expect(readMoneroCheckOptions({ MONERO_MIN_CONFIRMATIONS: "9999" }).minConfirmations).toBe(100);
    expect(readMoneroCheckOptions({ MONERO_MIN_CONFIRMATIONS: "abc" }).minConfirmations).toBe(10);
    expect(readMoneroCheckOptions({ MONERO_RPC_TIMEOUT_MS: "0" }).timeoutMs).toBe(15000);
    expect(readMoneroCheckOptions({ MONERO_RPC_TIMEOUT_MS: "-1" }).timeoutMs).toBe(15000);
    expect(readMoneroCheckOptions({ MONERO_RPC_TIMEOUT_MS: "999999" }).timeoutMs).toBe(120000);
  });
});

/**
 * The receive-only invariant, checked against the real source tree instead of
 * trusting a comment.
 *
 * Scope is *code* (.ts/.tsx/.js/.jsx/.cjs/.mjs) plus the tracked env templates.
 * Markdown is where the invariant is explained, so the vocabulary itself has to
 * be allowed there; the guard file is skipped so it can name what it forbids.
 */
describe("receive-only Monero rail", () => {
  const root = path.resolve(__dirname, "..");
  const scannedDirs = ["src", "scripts", "wiki", "tests"];
  const thisFile = "monero-wallet-rpc.test.ts"; // this guard names what it forbids
  const codeFile = /\.(tsx?|jsx?|mjs|cjs|json|ya?ml)$/;

  function sourceFiles(): string[] {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
          walk(full);
          continue;
        }
        if (codeFile.test(entry.name)) files.push(full);
      }
    };
    for (const dir of scannedDirs) {
      const full = path.join(root, dir);
      if (fs.existsSync(full)) walk(full);
    }
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isFile() || !codeFile.test(entry.name)) continue;
      if (/^(package|package-lock|tsconfig|next\.config|vitest\.config)/.test(entry.name)) {
        files.push(path.join(root, entry.name));
      }
    }
    return files.filter((file) => path.basename(file) !== thisFile);
  }

  // Wallet-RPC verbs that move money. `"transfer"` is quoted on purpose: the
  // read-only method this project uses is `incoming_transfers`.
  const spendMethods = [
    '"transfer"',
    "'transfer'",
    "transfer_split",
    "send_to_address",
    "sweep_all",
    "sweep_dust",
    "sweep_single",
    "sweep_unmixable",
    "sign_transfer",
    "submit_transfer",
    "make_uri",
    "open_wallet",
    "generate_from_keys",
  ];

  it("contains no wallet-RPC spend method anywhere in the code", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles()) {
      const content = fs.readFileSync(file, "utf8");
      for (const method of spendMethods) {
        if (content.includes(method)) offenders.push(`${file}: ${method}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("contains no payout or withdrawal vocabulary in the code", () => {
    const offenders: string[] = [];
    const words = ["payout", "withdraw", "withdrawal"];
    for (const file of sourceFiles()) {
      const content = fs.readFileSync(file, "utf8").toLowerCase();
      for (const word of words) {
        if (content.includes(word)) offenders.push(`${file}: ${word}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps the secret view key out of the code, the docs and the env templates", () => {
    // The secret is read from the deployment env files, never written down
    // here: a hardcoded literal would be the very leak this guards against.
    const secret = readSecretViewKeyFromEnvFiles();

    // Tracked files that must never carry it.
    const tracked = [
      path.join(root, ".env.example"),
      path.join(root, ".env.template"),
      ...sourceFiles(),
      ...fs
        .readdirSync(root, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith(".md"))
        .map((e) => path.join(root, e.name)),
    ];

    const offenders: string[] = [];
    for (const file of tracked) {
      if (!fs.existsSync(file)) continue;
      if (fs.readFileSync(file, "utf8").includes(secret)) offenders.push(file);
    }
    expect(offenders).toEqual([]);

    // And the template documents it as empty, so a future edit cannot quietly
    // fill it in without this failing.
    const example = fs.readFileSync(path.join(root, ".env.example"), "utf8");
    expect(example).toMatch(/^MONERO_SECRET_VIEW_KEY=.*$/m);
    expect(example).not.toMatch(/^MONERO_SECRET_VIEW_KEY=\S{10,}$/m);
  });

  it("reads the secret from the deployment env files that are gitignored", () => {
    // Sanity check for the helper above: the gitignored files hold it, the
    // tracked template does not.
    const secret = readSecretViewKeyFromEnvFiles();
    if (secret.length >= 32) {
      const local = path.join(root, ".env.local");
      expect(fs.existsSync(local)).toBe(true);
      expect(fs.readFileSync(local, "utf8")).toContain(secret);
    }
  });
});

/** The operator's secret view key, taken from the gitignored deployment files. */
function readSecretViewKeyFromEnvFiles(): string {
  const fromEnv = (process.env.MONERO_SECRET_VIEW_KEY || "").trim();
  if (fromEnv.length >= 32) return fromEnv;

  for (const name of [".env.local", ".env.production", ".env"]) {
    const file = path.join(path.resolve(__dirname, ".."), name);
    if (!fs.existsSync(file)) continue;
    const match = fs
      .readFileSync(file, "utf8")
      .match(/^MONERO_SECRET_VIEW_KEY=(.*)$/m);
    const value = match?.[1]?.trim();
    if (value) return value;
  }
  // No secret configured: the helper falls back to a value that cannot exist.
  return "\u0000no-secret-view-key-configured\u0000";
}
