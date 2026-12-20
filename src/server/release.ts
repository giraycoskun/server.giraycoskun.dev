import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const RELEASE_BUMPS = ["patch", "minor", "major"] as const;
export type ReleaseBump = (typeof RELEASE_BUMPS)[number];

const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
type VersionParts = [major: number, minor: number, patch: number];

function parseVersion(value: string): VersionParts | undefined {
  const match = VERSION_PATTERN.exec(value);
  return match
    ? [Number(match[1]), Number(match[2]), Number(match[3])]
    : undefined;
}

function compareVersions(left: VersionParts, right: VersionParts) {
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index])
      return left[index] > right[index] ? 1 : -1;
  }
  return 0;
}

export function nextReleaseVersion(
  current: string,
  bump: string,
  requested?: string,
) {
  const currentParts = parseVersion(current);
  if (!currentParts)
    throw new Error(
      `Current package version "${current}" must be MAJOR.MINOR.PATCH.`,
    );
  const exact = requested?.trim();
  if (exact) {
    const normalized = exact.replace(/^v/i, "");
    const nextParts = parseVersion(normalized);
    if (!nextParts)
      throw new Error(`Version "${exact}" must be MAJOR.MINOR.PATCH.`);
    if (compareVersions(nextParts, currentParts) <= 0)
      throw new Error(
        `Version ${normalized} must be greater than current version ${current}.`,
      );
    return normalized;
  }
  if (!RELEASE_BUMPS.includes(bump as ReleaseBump))
    throw new Error("Bump must be patch, minor, or major.");
  const [major, minor, patch] = currentParts;
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

export function updatePackageVersion(packagePath: string, version: string) {
  if (!parseVersion(version))
    throw new Error(`Version "${version}" must be MAJOR.MINOR.PATCH.`);
  const pkg = JSON.parse(readFileSync(packagePath, "utf8")) as {
    version?: unknown;
  };
  if (typeof pkg.version !== "string")
    throw new Error("package.json must contain a string version.");
  pkg.version = version;
  writeFileSync(packagePath, `${JSON.stringify(pkg, null, 2)}\n`);
}

function releaseTagExists(tag: string) {
  const result = spawnSync(
    "git",
    ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}`],
    { stdio: "ignore" },
  );
  if (result.error) throw result.error;
  if (result.status === 0) return true;
  if (result.status === 1) return false;
  throw new Error(`Unable to check whether tag ${tag} already exists.`);
}

function runCli() {
  const [bump = "", requested = ""] = process.argv.slice(2);
  const packagePath = fileURLToPath(
    new URL("../../package.json", import.meta.url),
  );
  const current = (
    JSON.parse(readFileSync(packagePath, "utf8")) as { version?: unknown }
  ).version;
  if (typeof current !== "string")
    throw new Error("package.json must contain a string version.");
  const version = nextReleaseVersion(current, bump, requested || undefined);
  const tag = `v${version}`;
  if (releaseTagExists(tag)) throw new Error(`Tag ${tag} already exists.`);
  updatePackageVersion(packagePath, version);
  console.log(version);
}

const invokedPath = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : "";
if (import.meta.url === invokedPath) {
  try {
    runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
