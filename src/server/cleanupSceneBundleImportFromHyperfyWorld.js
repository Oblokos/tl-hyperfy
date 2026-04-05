import fs from 'fs-extra'
import path from 'path'
import { fileURLToPath } from 'url'
import Database from 'better-sqlite3'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.join(__dirname, '../..')

export async function cleanupSceneBundleImportFromHyperfyWorld({ worldDir, options = {} }) {
  const opts = normalizeCleanupOptions(options)
  const resolvedWorldDir = path.resolve(worldDir)
  const importsDir = path.join(resolvedWorldDir, 'imports')
  const registryPath = path.join(importsDir, 'imported-scene-registry.json')

  if (!(await fs.pathExists(registryPath))) {
    throw new Error(`import registry not found: ${registryPath}`)
  }

  const registry = await fs.readJson(registryPath)
  const allEntries = Array.isArray(registry.entries) ? registry.entries : []
  const selectedEntries = selectEntries(allEntries, opts)

  if (selectedEntries.length === 0) {
    return {
      dryRun: opts.dryRun,
      removedImportIds: [],
      entitiesDeleted: 0,
      blueprintsDeleted: 0,
      registryEntriesRemoved: 0,
      remainingRegistryEntries: allEntries.length,
    }
  }

  const dbPath = path.join(resolvedWorldDir, 'db.sqlite')
  const db = new Database(dbPath)

  const entitiesToDelete = new Set(selectedEntries.map(entry => entry.entityId).filter(Boolean))
  const blueprintsToConsider = new Set(selectedEntries.map(entry => entry.blueprintId).filter(Boolean))
  const entityRows = db.prepare('SELECT id, data FROM entities').all()
  const remainingEntityRows = entityRows.filter(row => !entitiesToDelete.has(row.id))
  const remainingBlueprintRefs = new Set()
  for (const row of remainingEntityRows) {
    try {
      const entity = JSON.parse(row.data)
      if (entity?.blueprint) {
        remainingBlueprintRefs.add(entity.blueprint)
      }
    } catch {
      // ignore malformed rows during cleanup planning
    }
  }

  const blueprintsToDelete = new Set()
  for (const blueprintId of blueprintsToConsider) {
    if (!remainingBlueprintRefs.has(blueprintId)) {
      blueprintsToDelete.add(blueprintId)
    }
  }

  const remainingRegistryEntries = allEntries.filter(entry => !matchesEntry(entry, opts))
  const removedImportIds = Array.from(new Set(selectedEntries.map(entry => entry.importId).filter(Boolean)))

  if (!opts.dryRun) {
    const deleteEntity = db.prepare('DELETE FROM entities WHERE id = ?')
    const deleteBlueprint = db.prepare('DELETE FROM blueprints WHERE id = ?')
    const transaction = db.transaction(() => {
      for (const entityId of entitiesToDelete) {
        deleteEntity.run(entityId)
      }
      for (const blueprintId of blueprintsToDelete) {
        deleteBlueprint.run(blueprintId)
      }
    })
    transaction()

    registry.entries = remainingRegistryEntries
    registry.updatedAt = new Date().toISOString()
    await fs.writeJson(registryPath, registry, { spaces: 2 })
  }

  return {
    dryRun: opts.dryRun,
    removedImportIds,
    entitiesDeleted: entitiesToDelete.size,
    blueprintsDeleted: blueprintsToDelete.size,
    registryEntriesRemoved: selectedEntries.length,
    remainingRegistryEntries: remainingRegistryEntries.length,
    registryPath,
  }
}

function normalizeCleanupOptions(options) {
  const normalized = {
    dryRun: true,
    importId: null,
    all: false,
    ...options,
  }
  normalized.dryRun = Boolean(normalized.dryRun)
  normalized.all = Boolean(normalized.all)
  if (!normalized.all && !normalized.importId) {
    throw new Error('cleanup requires --import-id <id> or --all')
  }
  return normalized
}

function selectEntries(entries, options) {
  return entries.filter(entry => matchesEntry(entry, options))
}

function matchesEntry(entry, options) {
  if (options.all) return true
  return entry.importId === options.importId
}

export function getSceneImporterDocsPath() {
  return path.join(rootDir, 'docs', 'scene-importer.md')
}
