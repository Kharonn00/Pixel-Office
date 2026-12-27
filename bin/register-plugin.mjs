import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pluginDir = path.resolve(__dirname, "..");
const parentDir = path.dirname(pluginDir);
const pluginFolderName = path.basename(pluginDir);

const configDir = path.join(os.homedir(), ".gemini", "config");
const pluginsJsonPath = path.join(configDir, "plugins.json");

fs.mkdirSync(configDir, { recursive: true });

let data = { entries: [] };
if (fs.existsSync(pluginsJsonPath)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(pluginsJsonPath, "utf8"));
    if (parsed && typeof parsed === "object") {
      data = parsed;
      if (!Array.isArray(data.entries)) data.entries = [];
    }
  } catch (err) {
    console.error(`Could not parse ${pluginsJsonPath}:`, err);
    process.exit(1);
  }
}

const alreadyRegistered = data.entries.some(
  (entry) =>
    entry &&
    entry.path === parentDir &&
    Array.isArray(entry.include_only) &&
    entry.include_only.includes(pluginFolderName)
);

if (!alreadyRegistered) {
  data.entries.push({
    path: parentDir,
    include_only: [pluginFolderName],
  });
  fs.writeFileSync(pluginsJsonPath, JSON.stringify(data, null, 2) + "\n", "utf8");
  console.log(`Registered "${pluginFolderName}" in ${pluginsJsonPath}`);
} else {
  console.log(`"${pluginFolderName}" is already registered in ${pluginsJsonPath}`);
}
