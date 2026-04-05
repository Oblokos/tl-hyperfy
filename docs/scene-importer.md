# Scene Importer

This tool imports a `scene.bundle.v1.json` file into a local Hyperfy world in an additive and inspectable way.

It is designed for iterative local workflows:

- import a scene bundle into `world/db.sqlite`
- preserve provenance in `world/imports/`
- inspect unresolved nodes and copied assets
- clean up a specific import run
- reimport with adjusted parameters such as global scale

## Requirements

- Node `22.11.0`
- A local world folder, usually `world/`
- `DB_URI=local`
- `ASSETS=local`

After a write-mode import or cleanup, restart the Hyperfy server so it reloads `blueprints` and `entities` from the database.

## Import Command

Run via npm:

```powershell
npm run scene:import -- --bundle scene.bundle.v1.json --world world --mode dry-run
```

Or directly:

```powershell
node scripts/import-scene-bundle.mjs --bundle scene.bundle.v1.json --world world --mode dry-run
```

### Purpose

- Parse a `scene.bundle.v1.json`
- Resolve local assets into `asset://...`
- Create Hyperfy `blueprints` and `entities` for supported nodes
- Write reports and provenance sidecars under `world/imports/`

### Supported Modes

- `dry-run`
  - Parses and plans the import.
  - Writes manifest and reports.
  - Does not modify the DB or assets.
- `import-supported`
  - Imports only nodes whose assets are already accessible.
  - Does not copy missing assets.
- `import-with-assets`
  - Imports supported nodes and copies local assets into `world/assets/` when needed.

### Arguments

- `--bundle <path>`
  - Path to the `scene.bundle.v1.json`.
  - Default: `scene.bundle.v1.json`
- `--world <folder>`
  - Target world folder.
  - Default: `WORLD` from `.env`, usually `world`
- `--mode <dry-run|import-supported|import-with-assets>`
  - Import mode.
  - Default: `dry-run`
- `--name-prefix <text>`
  - Prefix added to generated blueprint names.
  - Default: `imported__`
- `--scale-multiplier <number>`
  - Global multiplier applied to imported positions and scales.
  - Default: `1`
  - Useful when the imported scene is too large or too small relative to the Hyperfy world.
- `--image-shadows <true|false>`
  - Controls whether imported image apps cast and receive shadows.
  - Default: `false`
  - Recommended to keep `false` for large image-heavy imports.
- `--skip-manual-objects <true|false>`
  - Skips `overrides.manualObjects` and reports them as unresolved instead.
  - Default: `false`
- `--max-image-nodes <number>`
  - Caps how many image nodes are imported in a single run.
  - Additional image nodes are reported as unresolved with `image_node_limit_exceeded`.
- `--max-image-asset-bytes <number>`
  - Skips image assets larger than the given file size in bytes.
  - Large images are reported as unresolved with `image_asset_too_large`.
- `--copy-assets <true|false>`
  - Overrides the mode default for asset copying.
- `--attach-metadata <true|false>`
  - Controls whether provenance metadata is written into blueprint props.
- `--skip-unsupported <true|false>`
  - Keeps unsupported nodes out of import creation and reports them instead.
- `--reimport-existing <true|false>`
  - Allows reimporting nodes already present in the sidecar registry.

### Examples

Dry-run:

```powershell
npm run scene:import -- --bundle scene.bundle.v1.json --world world --mode dry-run
```

Import with asset copy:

```powershell
npm run scene:import -- --bundle scene.bundle.v1.json --world world --mode import-with-assets
```

Reimport at half scale:

```powershell
npm run scene:import -- --bundle scene.bundle.v1.json --world world --mode import-with-assets --scale-multiplier 0.5
```

Reimport at double scale:

```powershell
npm run scene:import -- --bundle scene.bundle.v1.json --world world --mode import-with-assets --scale-multiplier 2
```

Safer image-heavy import:

```powershell
npm run scene:import -- --bundle scene.bundle.onlyimages.json --world world --mode import-with-assets --skip-manual-objects true --image-shadows false --max-image-nodes 100 --max-image-asset-bytes 2097152
```

## Cleanup Command

Run via npm:

```powershell
npm run scene:cleanup -- --import-id scene-import-2026-04-05T03-42-11-112Z --world world --dry-run true
```

Or directly:

```powershell
node scripts/cleanup-scene-import.mjs --import-id scene-import-2026-04-05T03-42-11-112Z --world world --dry-run true
```

### Purpose

Remove entities and blueprints created by a previous scene import, using `world/imports/imported-scene-registry.json` as the source of truth.

This command is intended to support safe iteration when testing different scale multipliers or revised importer mappings.

### Arguments

- `--world <folder>`
  - Target world folder.
  - Default: `WORLD` from `.env`, usually `world`
- `--import-id <id>`
  - Clean only a specific import run.
- `--all <true|false>`
  - Remove all imports tracked by this tool.
- `--dry-run <true|false>`
  - Preview the cleanup without writing changes.
  - Default: `true`

### Behavior

- Deletes imported `entities` for the selected import set.
- Deletes imported `blueprints` only if they are no longer referenced by remaining entities.
- Removes the matching entries from `world/imports/imported-scene-registry.json`.
- Does not delete report folders.
- Does not delete hashed assets from `world/assets/`.

### Examples

Preview cleanup of one import:

```powershell
npm run scene:cleanup -- --import-id scene-import-2026-04-05T03-42-11-112Z --world world --dry-run true
```

Execute cleanup of one import:

```powershell
npm run scene:cleanup -- --import-id scene-import-2026-04-05T03-42-11-112Z --world world --dry-run false
```

Preview cleanup of all scene imports:

```powershell
npm run scene:cleanup -- --all true --world world --dry-run true
```

Execute cleanup of all scene imports:

```powershell
npm run scene:cleanup -- --all true --world world --dry-run false
```

## Recommended Iteration Flow

1. Preview the cleanup for the import you want to replace.
2. Execute the cleanup.
3. Restart the Hyperfy server.
4. Reimport with a new `--scale-multiplier`.
5. Restart the Hyperfy server again if needed.
6. Inspect `world/imports/<importId>/` for the new manifest and reports.
7. For image-heavy scenes, start with `--skip-manual-objects true`, `--image-shadows false`, and a conservative `--max-image-nodes`.

Example:

```powershell
npm run scene:cleanup -- --import-id scene-import-2026-04-05T03-42-11-112Z --world world --dry-run false
npm run scene:import -- --bundle scene.bundle.v1.json --world world --mode import-with-assets --scale-multiplier 0.5
```
