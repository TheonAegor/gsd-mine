#!/usr/bin/env node
import fs from "node:fs/promises";
import fssync from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import readline from "node:readline";

// ── Config ──────────────────────────────────────────────────────────────────
const PLUGIN_NAME = "gsd-mine";
const pkg = JSON.parse(
  fssync.readFileSync(findPackageRoot(import.meta.url) + "/package.json", "utf8")
);

// ── Colors ──────────────────────────────────────────────────────────────────
const c = {
  cyan: "\x1b[36m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  dim: "\x1b[2m",
  bold: "\x1b[1m",
  reset: "\x1b[0m",
};

// ── CLI Flags ───────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const flags = {
  global: args.includes("--global") || args.includes("-g"),
  local: args.includes("--local") || args.includes("-l"),
  uninstall: args.includes("--uninstall") || args.includes("-u"),
  dryRun: args.includes("--dry-run"),
  help: args.includes("--help") || args.includes("-h"),
};

if (flags.global && flags.local) {
  fatal("Use only one of --global or --local.");
}

// ── Banner ──────────────────────────────────────────────────────────────────
function showBanner() {
  console.log(`
${c.cyan}${c.bold}  ${PLUGIN_NAME}${c.reset} ${c.dim}v${pkg.version}${c.reset}
  Claude Code plugin installer
`);
}

function showHelp() {
  console.log(`  ${c.yellow}Usage:${c.reset} npx ${pkg.name} [options]

  ${c.yellow}Options:${c.reset}
    ${c.cyan}-g, --global${c.reset}       Install globally (to ~/.claude)
    ${c.cyan}-l, --local${c.reset}        Install locally (to ./.claude in current dir)
    ${c.cyan}-u, --uninstall${c.reset}    Remove the plugin
    ${c.cyan}--dry-run${c.reset}          Show what would be done without making changes
    ${c.cyan}-h, --help${c.reset}         Show this help message

  ${c.yellow}Examples:${c.reset}
    ${c.dim}# Interactive install (prompts for location)${c.reset}
    npx ${pkg.name}

    ${c.dim}# Install globally${c.reset}
    npx ${pkg.name} --global

    ${c.dim}# Install into current project${c.reset}
    npx ${pkg.name} --local

    ${c.dim}# Uninstall${c.reset}
    npx ${pkg.name} --uninstall --global
`);
}

// ── Main ────────────────────────────────────────────────────────────────────
async function main() {
  showBanner();

  if (flags.help) {
    showHelp();
    return;
  }

  // Determine scope — prompt interactively if not specified
  let scope;
  if (flags.global) {
    scope = "global";
  } else if (flags.local) {
    scope = "local";
  } else {
    scope = await promptScope();
  }

  const baseDir = getClaudeBaseDir(scope);
  const pkgRoot = findPackageRoot(import.meta.url);
  const templateRoot = path.join(pkgRoot, "templates", "claude");

  const targets = {
    baseDir,
    commandsSrc: path.join(templateRoot, "commands", PLUGIN_NAME),
    commandsDest: path.join(baseDir, "commands", PLUGIN_NAME),
    agentsSrc: path.join(templateRoot, "agents"),
    agentsDest: path.join(baseDir, "agents"),
    settingsSrc: path.join(templateRoot, "settings.json"),
    settingsDest: path.join(baseDir, "settings.json"),
    settingsLocalSrc: path.join(templateRoot, "settings.local.json"),
    settingsLocalDest: path.join(baseDir, "settings.local.json"),
  };

  info(`Scope: ${c.bold}${scope}${c.reset}`);
  info(`Target: ${c.dim}${baseDir}${c.reset}`);
  if (flags.dryRun) info(`${c.yellow}Dry run — no files will be modified${c.reset}`);
  console.log();

  if (flags.uninstall) {
    await uninstall(targets);
  } else {
    await install(targets);
  }
}

// ── Install ─────────────────────────────────────────────────────────────────
async function install(t) {
  await ensureDir(t.baseDir);

  // Commands
  if (await exists(t.commandsSrc)) {
    step("Installing commands");
    if (!flags.dryRun) {
      await ensureDir(path.dirname(t.commandsDest));
      await fs.rm(t.commandsDest, { recursive: true, force: true });
      await fs.cp(t.commandsSrc, t.commandsDest, { recursive: true });
    }
  } else {
    skip("No commands found in template");
  }

  // Agents
  if (await exists(t.agentsSrc)) {
    step("Installing agents");
    const files = await listFilesRecursive(t.agentsSrc);
    for (const rel of files) {
      if (!flags.dryRun) {
        const dest = path.join(t.agentsDest, rel);
        await ensureDir(path.dirname(dest));
        await fs.copyFile(path.join(t.agentsSrc, rel), dest);
      }
    }
    detail(`${files.length} agent file(s)`);
  } else {
    skip("No agents found in template");
  }

  // Settings
  await mergeSettings(t.settingsSrc, t.settingsDest, "settings.json");
  await mergeSettings(t.settingsLocalSrc, t.settingsLocalDest, "settings.local.json");

  console.log();
  success(`${PLUGIN_NAME} installed successfully.`);
  console.log();
  console.log(`  ${c.dim}Config dir:${c.reset} ${t.baseDir}`);
  console.log();
  console.log(`  ${c.yellow}Next steps:${c.reset}`);
  console.log(`  1. Restart Claude Code (or run /reload-plugins)`);
  console.log(`  2. Try /${PLUGIN_NAME}:help`);
  console.log();
}

// ── Uninstall ───────────────────────────────────────────────────────────────
async function uninstall(t) {
  // Commands
  if (await exists(t.commandsDest)) {
    step("Removing commands");
    if (!flags.dryRun) {
      await fs.rm(t.commandsDest, { recursive: true, force: true });
    }
  }

  // Agents
  if (await exists(t.agentsSrc)) {
    step("Removing agents");
    const files = await listFilesRecursive(t.agentsSrc);
    for (const rel of files) {
      const target = path.join(t.agentsDest, rel);
      if (await exists(target)) {
        if (!flags.dryRun) await fs.rm(target);
        await removeEmptyParents(path.dirname(target), t.agentsDest);
      }
    }
  }

  // Settings
  await removeSettingsKeys(t.settingsSrc, t.settingsDest, "settings.json");
  await removeSettingsKeys(t.settingsLocalSrc, t.settingsLocalDest, "settings.local.json");

  console.log();
  success(`${PLUGIN_NAME} uninstalled from ${t.baseDir}`);
  console.log();
}

// ── Settings Merge ──────────────────────────────────────────────────────────
async function mergeSettings(src, dest, label) {
  if (!(await exists(src))) {
    skip(`No ${label} template`);
    return;
  }

  const patch = JSON.parse(await fs.readFile(src, "utf8"));
  const current = (await exists(dest))
    ? JSON.parse(await fs.readFile(dest, "utf8"))
    : {};

  const merged = deepMerge(current, patch);

  step(`Merging ${label}`);
  if (!flags.dryRun) {
    await ensureDir(path.dirname(dest));
    await backupIfExists(dest);
    await fs.writeFile(dest, JSON.stringify(merged, null, 2) + "\n", "utf8");
  }
}

async function removeSettingsKeys(src, dest, label) {
  if (!(await exists(src)) || !(await exists(dest))) return;

  const patch = JSON.parse(await fs.readFile(src, "utf8"));
  const current = JSON.parse(await fs.readFile(dest, "utf8"));
  const cleaned = deepRemove(current, patch);

  step(`Cleaning ${label}`);
  if (!flags.dryRun) {
    await backupIfExists(dest);
    await fs.writeFile(dest, JSON.stringify(cleaned, null, 2) + "\n", "utf8");
  }
}

// ── Deep Merge / Remove ────────────────────────────────────────────────────
function deepMerge(base, patch) {
  if (Array.isArray(base) && Array.isArray(patch)) {
    return mergeArrays(base, patch);
  }
  if (isObj(base) && isObj(patch)) {
    const out = { ...base };
    for (const [k, v] of Object.entries(patch)) {
      out[k] = k in out ? deepMerge(out[k], v) : v;
    }
    return out;
  }
  return patch;
}

function deepRemove(base, patch) {
  if (Array.isArray(base) && Array.isArray(patch)) {
    return removeArrayItems(base, patch);
  }
  if (isObj(base) && isObj(patch)) {
    const out = { ...base };
    for (const [k, v] of Object.entries(patch)) {
      if (!(k in out)) continue;
      if (isObj(out[k]) && isObj(v)) {
        out[k] = deepRemove(out[k], v);
        if (Object.keys(out[k]).length === 0) delete out[k];
      } else if (Array.isArray(out[k]) && Array.isArray(v)) {
        out[k] = removeArrayItems(out[k], v);
        if (out[k].length === 0) delete out[k];
      } else {
        delete out[k];
      }
    }
    return out;
  }
  return base;
}

function mergeArrays(base, patch) {
  const allPrimitive =
    base.every((x) => !isObj(x)) && patch.every((x) => !isObj(x));

  if (allPrimitive) return [...new Set([...base, ...patch])];

  const result = [...base];
  for (const item of patch) {
    const key = isObj(item) && ("matcher" in item ? "matcher" : "name" in item ? "name" : null);
    if (key) {
      const idx = result.findIndex((x) => isObj(x) && x[key] === item[key]);
      if (idx >= 0) {
        result[idx] = deepMerge(result[idx], item);
      } else {
        result.push(item);
      }
    } else {
      result.push(item);
    }
  }
  return result;
}

function removeArrayItems(base, patch) {
  const allPrimitive =
    base.every((x) => !isObj(x)) && patch.every((x) => !isObj(x));

  if (allPrimitive) {
    const set = new Set(patch);
    return base.filter((x) => !set.has(x));
  }

  let result = [...base];
  for (const item of patch) {
    const key = isObj(item) && ("matcher" in item ? "matcher" : "name" in item ? "name" : null);
    if (key) {
      result = result.filter((x) => !(isObj(x) && x[key] === item[key]));
    }
  }
  return result;
}

function isObj(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

// ── Interactive Prompt ──────────────────────────────────────────────────────
async function promptScope() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = (q) => new Promise((resolve) => rl.question(q, resolve));

  console.log(`  Where do you want to install?`);
  console.log(`    ${c.cyan}1${c.reset}) Global  ${c.dim}~/.claude${c.reset}`);
  console.log(`    ${c.cyan}2${c.reset}) Local   ${c.dim}./.claude (current project)${c.reset}`);
  console.log();

  const answer = await ask(`  Choice [${c.cyan}1${c.reset}]: `);
  rl.close();
  console.log();

  return answer.trim() === "2" ? "local" : "global";
}

// ── Path Helpers ────────────────────────────────────────────────────────────
function getClaudeBaseDir(scope) {
  if (scope === "local") return path.join(process.cwd(), ".claude");
  if (process.env.CLAUDE_CONFIG_DIR) return process.env.CLAUDE_CONFIG_DIR;
  return path.join(os.homedir(), ".claude");
}

function findPackageRoot(moduleUrl) {
  let dir = path.dirname(new URL(moduleUrl).pathname);
  while (dir !== path.dirname(dir)) {
    if (fssync.existsSync(path.join(dir, "package.json"))) return dir;
    dir = path.dirname(dir);
  }
  throw new Error("Could not locate package root.");
}

// ── FS Helpers ──────────────────────────────────────────────────────────────
async function exists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function ensureDir(dir) {
  if (!flags.dryRun) await fs.mkdir(dir, { recursive: true });
}

async function backupIfExists(file) {
  if (!(await exists(file))) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await fs.copyFile(file, `${file}.bak.${stamp}`);
}

async function listFilesRecursive(root) {
  const result = [];
  async function walk(dir, prefix = "") {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      const rel = path.join(prefix, e.name);
      if (e.isDirectory()) {
        await walk(path.join(dir, e.name), rel);
      } else {
        result.push(rel);
      }
    }
  }
  await walk(root);
  return result;
}

async function removeEmptyParents(startDir, stopDir) {
  let current = startDir;
  while (current.startsWith(stopDir) && current !== stopDir) {
    const entries = await fs.readdir(current);
    if (entries.length > 0) break;
    await fs.rmdir(current);
    current = path.dirname(current);
  }
}

// ── Logging ─────────────────────────────────────────────────────────────────
function step(msg) { console.log(`  ${c.green}+${c.reset} ${msg}`); }
function skip(msg) { console.log(`  ${c.dim}-${c.reset} ${c.dim}${msg}${c.reset}`); }
function detail(msg) { console.log(`    ${c.dim}${msg}${c.reset}`); }
function info(msg) { console.log(`  ${msg}`); }
function success(msg) { console.log(`  ${c.green}OK${c.reset} ${msg}`); }
function fatal(msg) { console.error(`  ${c.red}Error:${c.reset} ${msg}`); process.exit(1); }

// ── Run ─────────────────────────────────────────────────────────────────────
main().catch((err) => {
  console.error(`\n  ${c.red}Installation failed:${c.reset}`);
  console.error(`  ${err?.message || String(err)}`);
  process.exit(1);
});
