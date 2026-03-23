# gsd-mine

A Claude Code plugin installer. Copies commands, agents, and settings from bundled templates into your Claude Code configuration directory.

## Installation

```bash
# Interactive — prompts for global vs local
npx gsd-mine

# Global install (to ~/.claude)
npx gsd-mine --global

# Local install (to ./.claude in current project)
npx gsd-mine --local

# Uninstall
npx gsd-mine --uninstall --global

# Preview without changes
npx gsd-mine --dry-run --global
```

## CLI Flags

| Flag | Short | Description |
|------|-------|-------------|
| `--global` | `-g` | Install to `~/.claude` (or `$CLAUDE_CONFIG_DIR`) |
| `--local` | `-l` | Install to `./.claude` in the current directory |
| `--uninstall` | `-u` | Remove the plugin |
| `--dry-run` | | Show what would happen without writing files |
| `--help` | `-h` | Print usage information |

## Template Structure

The installer expects templates in `templates/claude/` relative to the package root:

```
templates/claude/
├── commands/
│   └── gsd-mine/        → copied to {target}/commands/gsd-mine/
│       ├── help.md
│       └── ...
├── agents/              → copied to {target}/agents/
│   ├── my-agent.md
│   └── ...
├── settings.json        → deep-merged into {target}/settings.json
└── settings.local.json  → deep-merged into {target}/settings.local.json
```

- **Commands** are replaced entirely on each install (old dir removed, new dir copied).
- **Agents** are copied file-by-file, preserving any non-plugin agents already in the target.
- **Settings** are deep-merged into existing config (never overwrites the whole file).

## How install.js Works

### Entry Point

```
main()  ←  called at the bottom of the file, errors caught and printed
```

### Execution Flow

```
main()
 ├─ showBanner()                  Print plugin name + version
 ├─ [--help] → showHelp()        Print usage and exit
 │
 ├─ Determine scope:
 │   ├─ --global flag  → "global"
 │   ├─ --local flag   → "local"
 │   └─ neither        → promptScope()       Interactive 1/2 choice
 │
 ├─ getClaudeBaseDir(scope)       Resolve target directory
 ├─ findPackageRoot()             Locate package root (walks up to package.json)
 ├─ Build `targets` object        Map all src → dest paths
 │
 ├─ [--uninstall] → uninstall(targets)
 └─ [default]     → install(targets)
```

### Install Flow

```
install(targets)
 ├─ ensureDir(baseDir)
 │
 ├─ Commands:
 │   ├─ exists(commandsSrc)?
 │   │   yes → rm(commandsDest) + cp(commandsSrc → commandsDest)
 │   │   no  → skip
 │
 ├─ Agents:
 │   ├─ exists(agentsSrc)?
 │   │   yes → listFilesRecursive(agentsSrc)
 │   │         for each file → copyFile(src → dest)
 │   │   no  → skip
 │
 ├─ mergeSettings(settingsSrc, settingsDest, "settings.json")
 └─ mergeSettings(settingsLocalSrc, settingsLocalDest, "settings.local.json")
```

### Uninstall Flow

```
uninstall(targets)
 ├─ Commands:
 │   └─ exists(commandsDest)? → rm(commandsDest)
 │
 ├─ Agents:
 │   └─ exists(agentsSrc)? → listFilesRecursive(agentsSrc)
 │       for each file:
 │         rm(target) + removeEmptyParents(dir → agentsDest)
 │
 ├─ removeSettingsKeys(settingsSrc, settingsDest, "settings.json")
 └─ removeSettingsKeys(settingsLocalSrc, settingsLocalDest, "settings.local.json")
```

### Settings Merge

```
mergeSettings(src, dest, label)
 ├─ Read patch from template src
 ├─ Read current from dest (or {})
 ├─ deepMerge(current, patch) → merged
 ├─ backupIfExists(dest)            Create {file}.bak.{ISO-timestamp}
 └─ Write merged JSON to dest
```

```
removeSettingsKeys(src, dest, label)
 ├─ Read patch from template src
 ├─ Read current from dest
 ├─ deepRemove(current, patch) → cleaned
 ├─ backupIfExists(dest)
 └─ Write cleaned JSON to dest
```

### Deep Merge Algorithm

`deepMerge(base, patch)` recursively combines two values:

| base type | patch type | result |
|-----------|-----------|--------|
| object | object | Recurse into each key; patch keys added or merged |
| array | array | Delegate to `mergeArrays` |
| any | any | patch wins (overwrite) |

`mergeArrays(base, patch)`:

- **All primitives** — deduplicate via `Set`, union both arrays.
- **Objects with `matcher` or `name` key** — find existing item by that key; if found, deep-merge in place; otherwise append.
- **Other objects** — append to end.

`deepRemove(base, patch)` is the inverse — walks the same structure and deletes matching keys/items. Empty objects and arrays are pruned after removal.

### Function Reference

| Function | Purpose |
|----------|---------|
| `main()` | Entry point. Parses scope, builds paths, routes to install/uninstall |
| `showBanner()` | Print colored plugin name and version |
| `showHelp()` | Print CLI usage |
| `promptScope()` | Interactive readline prompt — returns `"global"` or `"local"` |
| `install(targets)` | Copy commands, agents, merge settings |
| `uninstall(targets)` | Remove commands, agents, reverse settings merge |
| `mergeSettings(src, dest, label)` | Deep-merge a template JSON into an existing settings file |
| `removeSettingsKeys(src, dest, label)` | Remove template keys from an existing settings file |
| `deepMerge(base, patch)` | Recursive object/array merge |
| `deepRemove(base, patch)` | Recursive key/item removal |
| `mergeArrays(base, patch)` | Smart array merge (dedup primitives, match objects by name/matcher) |
| `removeArrayItems(base, patch)` | Remove array items by primitive value or name/matcher key |
| `isObj(v)` | Type guard — `true` for plain objects (not null, not array) |
| `getClaudeBaseDir(scope)` | Resolve `~/.claude`, `$CLAUDE_CONFIG_DIR`, or `./.claude` |
| `findPackageRoot(moduleUrl)` | Walk up from current file to find nearest `package.json` |
| `exists(target)` | Async check if a path is accessible |
| `ensureDir(dir)` | Create directory recursively (skipped in dry-run) |
| `backupIfExists(file)` | Copy file to `{file}.bak.{ISO-timestamp}` before overwriting |
| `listFilesRecursive(root)` | Walk a directory tree, return relative file paths |
| `removeEmptyParents(start, stop)` | Clean up empty directories upward until `stop` |
| `step(msg)` | Log an action (`+ ...`) |
| `skip(msg)` | Log a skipped step (`- ...` dimmed) |
| `detail(msg)` | Log indented detail |
| `info(msg)` | Log informational line |
| `success(msg)` | Log success (`OK ...`) |
| `fatal(msg)` | Log error and `process.exit(1)` |

## Settings Backup

Before any settings file is overwritten, a timestamped backup is created next to it:

```
settings.json.bak.2026-03-23T10-15-30-000Z
```

This lets you restore previous configuration if something goes wrong.

## Environment Variables

| Variable | Effect |
|----------|--------|
| `CLAUDE_CONFIG_DIR` | Override the global Claude config directory (instead of `~/.claude`) |
