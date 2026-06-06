import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const packageJsonPath = path.resolve(__dirname, "../package.json");
const manifestJsonPath = path.resolve(__dirname, "../manifest.json");

const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
const manifestJson = JSON.parse(fs.readFileSync(manifestJsonPath, "utf8"));

manifestJson.version = packageJson.version;

fs.writeFileSync(manifestJsonPath, `${JSON.stringify(manifestJson, null, 2)}\n`);

console.log(`Synced manifest.json version to ${packageJson.version}`);

