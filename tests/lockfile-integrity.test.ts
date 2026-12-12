import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Regression guard from the 7.0.0 release.
 *
 * A version-bump pass rewrote the `version` field of three lockfile entries
 * (semver, chai, tinybench) to the app version (7.0.0) while their `resolved`
 * tarball and `integrity` hash still pointed at the real packages (6.3.2,
 * 6.3.0, 6.2.5). `npm audit` and Dependabot then reported a high severity
 * advisory (GHSA-c2qf-rxjj-qqgw) for a semver version that was never
 * installed. A lockfile whose `version` disagrees with its tarball is corrupt,
 * whatever the cause - keep it that way.
 */
interface LockEntry {
  version?: string;
  resolved?: string;
}

const root = resolve(__dirname, "..");
const lock = JSON.parse(
  readFileSync(resolve(root, "package-lock.json"), "utf8"),
) as { packages?: Record<string, LockEntry> };
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as {
  version: string;
};

const TARBALL_VERSION = /-(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\.tgz$/;

describe("package-lock.json integrity", () => {
  it("every package version matches the tarball it resolves to", () => {
    const mismatches: string[] = [];
    for (const [path, meta] of Object.entries(lock.packages ?? {})) {
      const tarball = TARBALL_VERSION.exec(meta?.resolved ?? "");
      if (meta?.version && tarball && tarball[1] !== meta.version) {
        mismatches.push(`${path}: lock says ${meta.version}, tarball is ${tarball[1]}`);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it("no dependency is pinned to the app version by accident", () => {
    const suspicious = Object.entries(lock.packages ?? {})
      .filter(([path, meta]) => {
        if (path === "") return false;
        if (meta?.version !== pkg.version) return false;
        return !(meta?.resolved ?? "").includes(`-${pkg.version}.tgz`);
      })
      .map(([path, meta]) => `${path}: ${meta?.version} without a matching tarball`);
    expect(suspicious).toEqual([]);
  });
});
