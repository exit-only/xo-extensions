import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "..");

const cliArgs = process.argv.slice(2);
const isDryRun = cliArgs.includes("--dry-run") || cliArgs.includes("-n");
const releaseArg = cliArgs.find(arg => !arg.startsWith("-"));

if (cliArgs.includes("--help") || cliArgs.includes("-h")) {
  console.log("Usage: npm run release -- <patch|minor|major|x.y.z> [--dry-run]");
  process.exit(0);
}

if (!releaseArg) {
  console.log("Usage: npm run release -- <patch|minor|major|x.y.z> [--dry-run]");
  process.exit(1);
}

const run = (command, args) => {
  const cmd = `${command} ${args.join(" ")}`;
  if (isDryRun) {
    console.log(`[dry-run] ${cmd}`);
    return;
  }
  execFileSync(command, args, {
    cwd: repoRoot,
    stdio: "inherit",
  });
};

const packageJsonPath = path.join(repoRoot, "package.json");
path.join(repoRoot, "manifest.json");
const parseSemver = (version) => {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) {
    throw new Error(`Unsupported current version format: ${version}`);
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
};

const isExplicitSemver = value => /^(\d+)\.(\d+)\.(\d+)$/.test(value);

const resolveNextVersion = (currentVersion, target) => {
  if (target === "patch" || target === "minor" || target === "major") {
    const v = parseSemver(currentVersion);
    if (target === "patch") {
      return `${v.major}.${v.minor}.${v.patch + 1}`;
    }
    if (target === "minor") {
      return `${v.major}.${v.minor + 1}.0`;
    }
    return `${v.major + 1}.0.0`;
  }
  if (isExplicitSemver(target)) {
    return target;
  }
  throw new Error(`Unsupported release target: ${target}`);
};

try {
  if (isDryRun) {
    console.log("Running release in dry-run mode. No files or git state will be modified.");
  }

  // Update package.json + package-lock.json version without auto-commit/tag.
  run("npm", ["version", releaseArg, "--no-git-tag-version"]);

  // Sync manifest.json to the new package version.
  run("node", ["scripts/sync-version.mjs"]);

  const currentVersion = JSON.parse(fs.readFileSync(packageJsonPath, "utf8")).version;
  const releaseVersion = isDryRun
    ? resolveNextVersion(currentVersion, releaseArg)
    : currentVersion;
  const tag = `v${releaseVersion}`;

  // Build the extension package before commit/tag.
  run("npm", ["run", "package"]);

  // Commit only release metadata files; package artifacts are not committed.
  const filesToStage = ["package.json", "package-lock.json", "manifest.json"]
    .filter(file => fs.existsSync(path.join(repoRoot, file)));

  run("git", ["add", ...filesToStage]);
  run("git", ["commit", "-m", `release: ${tag}`]);
  run("git", ["tag", tag]);
  run("git", ["push", "--tags"]);

  if (isDryRun) {
    console.log(`Dry run complete. Planned tag: ${tag}`);
  } else {
    console.log(`Release complete: ${tag}`);
  }
} catch (error) {
  console.error("Release failed.");
  process.exit(1);
}

