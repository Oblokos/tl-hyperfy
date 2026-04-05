import fs from 'fs-extra'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'
import Database from 'better-sqlite3'

import { importApp } from '../core/extras/appTools.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.join(__dirname, '../..')
const supportedAssetTypes = new Set(['model', 'image', 'video'])
const unresolvedAssetTypes = new Set(['portal', 'document', 'sticky_note'])

const defaultOptions = {
  mode: 'dry-run',
  dryRun: undefined,
  copyAssets: undefined,
  attachMetadata: true,
  namePrefix: 'imported__',
  scaleMultiplier: 1,
  imageShadows: false,
  skipManualObjects: false,
  maxImageNodes: null,
  maxImageAssetBytes: null,
  skipUnsupported: true,
  reimportExisting: false,
}

export async function importSceneBundleIntoHyperfyWorld({ sceneBundlePath, worldDir, options = {} }) {
  const opts = normalizeOptions(options)
  const writeRequested = !opts.dryRun
  const assetsMode = process.env.ASSETS || 'local'
  const dbUri = process.env.DB_URI || 'local'

  if (!sceneBundlePath) {
    throw new Error('sceneBundlePath is required')
  }
  if (!worldDir) {
    throw new Error('worldDir is required')
  }

  const resolvedBundlePath = path.resolve(sceneBundlePath)
  const resolvedWorldDir = path.resolve(worldDir)
  const bundleDir = path.dirname(resolvedBundlePath)
  const importId = createImportId()
  const importsDir = path.join(resolvedWorldDir, 'imports')
  const runDir = path.join(importsDir, importId)
  const registryPath = path.join(importsDir, 'imported-scene-registry.json')
  const manifestPath = path.join(runDir, 'scene-import-manifest.json')
  const reportPath = path.join(runDir, 'hyperfy-import-report.json')
  const unresolvedPath = path.join(runDir, 'hyperfy-unresolved.json')

  await fs.ensureDir(runDir)

  const bundle = await loadBundle(resolvedBundlePath)
  validateBundle(bundle)

  if (writeRequested && dbUri !== 'local') {
    throw new Error(`write modes require DB_URI=local (received "${dbUri}")`)
  }
  if (writeRequested && assetsMode === 's3') {
    throw new Error('write modes require ASSETS=local for this first implementation')
  }

  const registry = await loadRegistry(registryPath)
  const registryNodeIds = new Map()
  for (const entry of registry.entries) {
    registryNodeIds.set(entry.sourceNodeId, entry)
  }

  const assetRecords = indexAssets(bundle.assets || [])
  const sceneId = bundle.scene?.id || null
  const db = writeRequested && dbUri === 'local' ? openDatabase(path.join(resolvedWorldDir, 'db.sqlite')) : null
  const entityRows = db ? db.prepare('SELECT id, data FROM entities').all() : []
  const blueprintRows = db ? db.prepare('SELECT id, data FROM blueprints').all() : []
  const existingEntityIds = new Set(entityRows.map(row => row.id))

  if (writeRequested) {
    await ensureWorldAssetsDir(resolvedWorldDir)
  }

  const existingAssetFilenames = await listLocalAssets(path.join(resolvedWorldDir, 'assets'))
  const templateCache = new Map()
  const proposedBlueprints = new Map()
  const proposedEntities = []
  const importState = {
    plannedImageNodes: 0,
  }
  const unresolvedEntries = []
  const copiedAssets = []
  const reusedAssets = []
  const missingAssets = []
  const importedRegistryEntries = []
  const skippedEntries = []
  const existingBlueprintIds = new Set(blueprintRows.map(row => row.id))
  const usedBlueprintIds = new Set(existingBlueprintIds)

  const resolvedAssets = []
  for (const asset of assetRecords.values()) {
    const resolved = await resolveAsset({
      asset,
      bundleDir,
      existingAssetFilenames,
      writeRequested,
      copyAssets: opts.copyAssets,
      worldDir: resolvedWorldDir,
    })
    resolvedAssets.push(resolved)
    asset.resolved = resolved
    if (resolved.status === 'missing') {
      missingAssets.push({
        asset_id: asset.asset_id,
        local_file: asset.local_file || null,
        reason: resolved.reason,
      })
    } else if (resolved.status === 'already-accessible') {
      reusedAssets.push({
        asset_id: asset.asset_id,
        targetAssetUrl: resolved.targetAssetUrl,
      })
    } else if (resolved.status === 'copied') {
      copiedAssets.push({
        asset_id: asset.asset_id,
        targetAssetUrl: resolved.targetAssetUrl,
      })
    }
  }

  for (const node of bundle.nodes || []) {
    const classification = classifyNode({
      node,
      assetRecord: assetRecords.get(node.asset_id),
      registryNodeIds,
      existingEntityIds,
      importState,
      options: opts,
    })

    if (!classification.supported) {
      const unresolved = createUnresolvedEntry({
        node,
        asset: classification.assetRecord,
        reason: classification.reason,
        detail: classification.detail,
      })
      unresolvedEntries.push(unresolved)
      skippedEntries.push({ nodeId: node.id, reason: classification.reason })
      continue
    }

    if (classification.reason === 'already_imported') {
      const unresolved = createUnresolvedEntry({
        node,
        asset: classification.assetRecord,
        reason: classification.reason,
        detail: classification.detail,
      })
      unresolvedEntries.push(unresolved)
      skippedEntries.push({ nodeId: node.id, reason: classification.reason })
      continue
    }

    const plan = await buildImportPlan({
      node,
      assetRecord: classification.assetRecord,
      opts,
      templateCache,
      proposedBlueprints,
      proposedEntities,
      usedBlueprintIds,
      sceneId,
      bundle,
      importState,
    })

    if (!plan.ok) {
      unresolvedEntries.push(
        createUnresolvedEntry({
          node,
          asset: classification.assetRecord,
          reason: plan.reason,
          detail: plan.detail,
        })
      )
      skippedEntries.push({ nodeId: node.id, reason: plan.reason })
      continue
    }

    importedRegistryEntries.push(
      createRegistryEntry({
        importId,
        sceneId,
        node,
        asset: classification.assetRecord,
        blueprintId: plan.entity.blueprint,
        entityId: plan.entity.id,
        targetAssetUrl: classification.assetRecord?.resolved?.targetAssetUrl || null,
        bundle,
        derivedRotation: plan.derivedRotation,
      })
    )
  }

  for (const manualObject of bundle.overrides?.manualObjects || []) {
    if (opts.skipManualObjects) {
      const manualNode = createManualObjectNode(manualObject, bundle)
      unresolvedEntries.push(
        createUnresolvedEntry({
          node: manualNode,
          asset: null,
          reason: 'manual_objects_skipped',
          detail: { skipManualObjects: true },
        })
      )
      skippedEntries.push({ nodeId: manualNode.id, reason: 'manual_objects_skipped' })
      continue
    }

    const manualNode = createManualObjectNode(manualObject, bundle)
    const manualAsset = createManualObjectAssetRecord(manualObject, bundleDir)
    manualAsset.resolved = await resolveAsset({
      asset: manualAsset,
      bundleDir,
      existingAssetFilenames,
      writeRequested,
      copyAssets: opts.copyAssets,
      worldDir: resolvedWorldDir,
    })
    resolvedAssets.push(manualAsset.resolved)
    trackResolvedAssetOutcome({
      resolved: manualAsset.resolved,
      asset: manualAsset,
      missingAssets,
      copiedAssets,
      reusedAssets,
    })

    const classification = classifyNode({
      node: manualNode,
      assetRecord: manualAsset,
      registryNodeIds,
      existingEntityIds,
      importState,
      options: opts,
    })

    if (!classification.supported) {
      unresolvedEntries.push(
        createUnresolvedEntry({
          node: manualNode,
          asset: manualAsset,
          reason: classification.reason,
          detail: classification.detail,
        })
      )
      skippedEntries.push({ nodeId: manualNode.id, reason: classification.reason })
      continue
    }

    const plan = await buildImportPlan({
      node: manualNode,
      assetRecord: manualAsset,
      opts,
      templateCache,
      proposedBlueprints,
      proposedEntities,
      usedBlueprintIds,
      sceneId,
      bundle,
      importState,
    })

    if (!plan.ok) {
      unresolvedEntries.push(
        createUnresolvedEntry({
          node: manualNode,
          asset: manualAsset,
          reason: plan.reason,
          detail: plan.detail,
        })
      )
      skippedEntries.push({ nodeId: manualNode.id, reason: plan.reason })
      continue
    }

    importedRegistryEntries.push(
      createRegistryEntry({
        importId,
        sceneId,
        node: manualNode,
        asset: manualAsset,
        blueprintId: plan.entity.blueprint,
        entityId: plan.entity.id,
        targetAssetUrl: manualAsset.resolved?.targetAssetUrl || null,
        bundle,
        derivedRotation: plan.derivedRotation,
      })
    )
  }

  const manifest = {
    importId,
    createdAt: new Date().toISOString(),
    options: opts,
    scene: bundle.scene,
    summary: {
      totalAssets: assetRecords.size,
      totalNodes: (bundle.nodes || []).length,
      totalManualObjects: bundle.overrides?.manualObjects?.length || 0,
      proposedBlueprints: proposedBlueprints.size,
      proposedEntities: proposedEntities.length,
      unresolved: unresolvedEntries.length,
    },
    resolvedAssets,
    proposedBlueprints: Array.from(proposedBlueprints.values()),
    proposedEntities,
    unresolved: unresolvedEntries,
  }
  await fs.writeJson(manifestPath, manifest, { spaces: 2 })

  let importedNodes = 0
  if (writeRequested && db) {
    const now = new Date().toISOString()
    const insertBlueprint = db.prepare('INSERT INTO blueprints (id, data, createdAt, updatedAt) VALUES (?, ?, ?, ?)')
    const insertEntity = db.prepare('INSERT INTO entities (id, data, createdAt, updatedAt) VALUES (?, ?, ?, ?)')
    for (const blueprint of proposedBlueprints.values()) {
      insertBlueprint.run(blueprint.id, JSON.stringify(blueprint), now, now)
    }
    for (const entity of proposedEntities) {
      insertEntity.run(entity.id, JSON.stringify(entity), now, now)
      existingEntityIds.add(entity.id)
      importedNodes++
    }

    registry.entries.push(...importedRegistryEntries)
    registry.updatedAt = now
    await fs.writeJson(registryPath, registry, { spaces: 2 })
  }

  const report = {
    importId,
    mode: opts.mode,
    sceneId,
    totalNodes: (bundle.nodes || []).length,
    importedNodes: writeRequested ? importedNodes : 0,
    skippedNodes: skippedEntries.length,
    unresolvedNodes: unresolvedEntries.length,
    missingAssets,
    copiedAssets,
    reusedAssets,
    manifestPath,
    unresolvedPath,
    registryPath,
  }

  await fs.writeJson(reportPath, report, { spaces: 2 })
  await fs.writeJson(unresolvedPath, unresolvedEntries, { spaces: 2 })

  return {
    importId,
    mode: opts.mode,
    dryRun: opts.dryRun,
    paths: {
      manifestPath,
      reportPath,
      unresolvedPath,
      registryPath,
    },
    report,
  }
}

function normalizeOptions(options) {
  const normalized = { ...defaultOptions }
  for (const [key, value] of Object.entries(options || {})) {
    if (value !== undefined) {
      normalized[key] = value
    }
  }
  normalized.mode = normalized.mode || 'dry-run'
  if (normalized.dryRun === undefined) {
    normalized.dryRun = normalized.mode === 'dry-run'
  }
  if (normalized.copyAssets === undefined) {
    normalized.copyAssets = normalized.mode === 'import-with-assets'
  }
  normalized.scaleMultiplier = Number(normalized.scaleMultiplier)
  if (!Number.isFinite(normalized.scaleMultiplier) || normalized.scaleMultiplier <= 0) {
    normalized.scaleMultiplier = 1
  }
  if (normalized.maxImageNodes !== null && normalized.maxImageNodes !== undefined) {
    normalized.maxImageNodes = Number(normalized.maxImageNodes)
    if (!Number.isFinite(normalized.maxImageNodes) || normalized.maxImageNodes <= 0) {
      normalized.maxImageNodes = null
    } else {
      normalized.maxImageNodes = Math.floor(normalized.maxImageNodes)
    }
  } else {
    normalized.maxImageNodes = null
  }
  if (normalized.maxImageAssetBytes !== null && normalized.maxImageAssetBytes !== undefined) {
    normalized.maxImageAssetBytes = Number(normalized.maxImageAssetBytes)
    if (!Number.isFinite(normalized.maxImageAssetBytes) || normalized.maxImageAssetBytes <= 0) {
      normalized.maxImageAssetBytes = null
    }
  } else {
    normalized.maxImageAssetBytes = null
  }
  normalized.imageShadows = Boolean(normalized.imageShadows)
  normalized.skipManualObjects = Boolean(normalized.skipManualObjects)
  if (normalized.dryRun) {
    normalized.copyAssets = false
  }
  return normalized
}

async function loadBundle(sceneBundlePath) {
  try {
    return await fs.readJson(sceneBundlePath)
  } catch (error) {
    throw new Error(`failed to read scene bundle: ${error.message}`)
  }
}

function validateBundle(bundle) {
  if (!bundle || typeof bundle !== 'object') {
    throw new Error('scene bundle must be an object')
  }
  if (bundle.format !== 'scene.bundle') {
    throw new Error(`unsupported bundle format: ${bundle.format}`)
  }
  if (bundle.version !== 1) {
    throw new Error(`unsupported bundle version: ${bundle.version}`)
  }
  for (const key of ['scene', 'assets', 'nodes', 'overrides', 'registry']) {
    if (!(key in bundle)) {
      throw new Error(`scene bundle missing required key: ${key}`)
    }
  }
  if (!Array.isArray(bundle.assets)) throw new Error('scene bundle assets must be an array')
  if (!Array.isArray(bundle.nodes)) throw new Error('scene bundle nodes must be an array')
}

function indexAssets(assets) {
  const records = new Map()
  for (const asset of assets) {
    records.set(asset.asset_id, { ...asset })
  }
  return records
}

async function resolveAsset({ asset, bundleDir, existingAssetFilenames, writeRequested, copyAssets, worldDir }) {
  const localFile = asset.local_file ? path.resolve(bundleDir, asset.local_file) : null
  const ext = localFile ? path.extname(localFile).slice(1).toLowerCase() : null

  if (asset.asset_type === 'portal' || asset.asset_type === 'document' || asset.asset_type === 'sticky_note') {
    return {
      asset_id: asset.asset_id,
      asset_type: asset.asset_type,
      status: 'unsupported',
      reason: `unsupported_asset_type:${asset.asset_type}`,
      localFile,
    }
  }

  if (!localFile) {
    return {
      asset_id: asset.asset_id,
      asset_type: asset.asset_type,
      status: 'missing',
      reason: 'missing_local_file',
      localFile,
    }
  }

  const exists = await fs.pathExists(localFile)
  if (!exists) {
    return {
      asset_id: asset.asset_id,
      asset_type: asset.asset_type,
      status: 'missing',
      reason: 'missing_asset_file',
      localFile,
    }
  }

  const stats = await fs.stat(localFile)
  const fileBytes = stats.size

  const hash = await hashFilePath(localFile)
  const filename = `${hash}.${ext}`
  const targetAssetUrl = `asset://${filename}`
  const alreadyAccessible = existingAssetFilenames.has(filename)

  if (alreadyAccessible) {
    return {
      asset_id: asset.asset_id,
      asset_type: asset.asset_type,
      status: 'already-accessible',
      localFile,
      fileBytes,
      filename,
      targetAssetUrl,
    }
  }

  if (!copyAssets || !writeRequested) {
    return {
      asset_id: asset.asset_id,
      asset_type: asset.asset_type,
      status: 'requires-copy',
      reason: 'asset_copy_required',
      localFile,
      fileBytes,
      filename,
      targetAssetUrl,
    }
  }

  await uploadLocalAssetPath(localFile, worldDir)
  existingAssetFilenames.add(filename)

  return {
    asset_id: asset.asset_id,
    asset_type: asset.asset_type,
    status: 'copied',
    localFile,
    fileBytes,
    filename,
    targetAssetUrl,
  }
}

function trackResolvedAssetOutcome({ resolved, asset, missingAssets, copiedAssets, reusedAssets }) {
  if (resolved.status === 'missing') {
    missingAssets.push({
      asset_id: asset.asset_id,
      local_file: asset.local_file || null,
      reason: resolved.reason,
    })
  } else if (resolved.status === 'already-accessible') {
    reusedAssets.push({
      asset_id: asset.asset_id,
      targetAssetUrl: resolved.targetAssetUrl,
    })
  } else if (resolved.status === 'copied') {
    copiedAssets.push({
      asset_id: asset.asset_id,
      targetAssetUrl: resolved.targetAssetUrl,
    })
  }
}

function classifyNode({ node, assetRecord, registryNodeIds, existingEntityIds, importState, options }) {
  if (!assetRecord) {
    return {
      supported: false,
      assetRecord,
      reason: 'missing_asset_record',
    }
  }

  const existing = registryNodeIds.get(node.id)
  if (existing && !options.reimportExisting) {
    const stillExists = existingEntityIds.has(existing.entityId)
    if (stillExists) {
      return {
        supported: false,
        assetRecord,
        reason: 'already_imported',
        detail: { entityId: existing.entityId, blueprintId: existing.blueprintId },
      }
    }
  }

  if (unresolvedAssetTypes.has(assetRecord.asset_type)) {
    return {
      supported: false,
      assetRecord,
      reason: `unsupported_asset_type:${assetRecord.asset_type}`,
    }
  }

  if (!supportedAssetTypes.has(assetRecord.asset_type)) {
    return {
      supported: false,
      assetRecord,
      reason: `ambiguous_asset_type:${assetRecord.asset_type}`,
    }
  }

  if (assetRecord.resolved?.status === 'missing') {
    return {
      supported: false,
      assetRecord,
      reason: 'missing_asset',
    }
  }

  if (assetRecord.resolved?.status === 'requires-copy' && options.mode === 'import-supported') {
    return {
      supported: false,
      assetRecord,
      reason: 'asset_copy_required',
    }
  }

  if (assetRecord.asset_type === 'image') {
    if (
      options.maxImageAssetBytes !== null &&
      assetRecord.resolved?.fileBytes &&
      assetRecord.resolved.fileBytes > options.maxImageAssetBytes
    ) {
      return {
        supported: false,
        assetRecord,
        reason: 'image_asset_too_large',
        detail: {
          fileBytes: assetRecord.resolved.fileBytes,
          maxImageAssetBytes: options.maxImageAssetBytes,
        },
      }
    }
    if (options.maxImageNodes !== null && importState.plannedImageNodes >= options.maxImageNodes) {
      return {
        supported: false,
        assetRecord,
        reason: 'image_node_limit_exceeded',
        detail: {
          maxImageNodes: options.maxImageNodes,
        },
      }
    }
  }

  if (!node.transform?.position || !node.transform?.scale) {
    return {
      supported: false,
      assetRecord,
      reason: 'invalid_transform',
    }
  }

  return {
    supported: true,
    assetRecord,
  }
}

async function buildImportPlan({
  node,
  assetRecord,
  opts,
  templateCache,
  proposedBlueprints,
  proposedEntities,
  usedBlueprintIds,
  sceneId,
  bundle,
  importState,
}) {
  const transform = normalizeNodeTransform(node, opts.scaleMultiplier)
  if (!transform) {
    return { ok: false, reason: 'invalid_transform' }
  }

  const blueprintKey = getBlueprintKeyForAsset(assetRecord)
  let blueprint = proposedBlueprints.get(blueprintKey)
  if (!blueprint) {
    try {
      blueprint = await createBlueprintForAsset({
        assetRecord,
        opts,
        templateCache,
        usedBlueprintIds,
        sceneId,
        bundle,
      })
    } catch (error) {
      return { ok: false, reason: 'blueprint_template_failed', detail: { message: error.message } }
    }
    proposedBlueprints.set(blueprintKey, blueprint)
  }

  const entity = {
    id: createUuid(),
    type: 'app',
    blueprint: blueprint.id,
    position: transform.position,
    quaternion: transform.quaternion,
    scale: transform.scale,
    mover: null,
    uploader: null,
    pinned: false,
    state: {},
  }
  proposedEntities.push(entity)
  if (assetRecord.asset_type === 'image') {
    importState.plannedImageNodes++
  }

  return {
    ok: true,
    entity,
    derivedRotation: transform.derivedRotation,
  }
}

function normalizeNodeTransform(node, scaleMultiplier = 1) {
  const position = scaleVector(toVector(node.transform?.position, 3), scaleMultiplier)
  const scale = scaleVector(toVector(node.transform?.scale, 3), scaleMultiplier)
  if (!position || !scale) return null

  let quaternion = toVector(node.transform?.rotation?.quaternion, 4)
  let derivedRotation = false
  if (!quaternion) {
    const eulerDegrees = toVector(node.transform?.rotation?.eulerDegrees, 3)
    if (!eulerDegrees) return null
    quaternion = quaternionFromEulerDegrees(eulerDegrees)
    derivedRotation = true
  }

  return {
    position,
    quaternion,
    scale,
    derivedRotation,
  }
}

function scaleVector(vector, multiplier) {
  if (!vector) return null
  return vector.map(value => value * multiplier)
}

function toVector(value, length) {
  if (!Array.isArray(value) || value.length !== length) return null
  const numbers = value.map(item => Number(item))
  if (numbers.some(item => !Number.isFinite(item))) return null
  return numbers
}

function quaternionFromEulerDegrees([xDeg, yDeg, zDeg]) {
  const x = degreesToRadians(xDeg)
  const y = degreesToRadians(yDeg)
  const z = degreesToRadians(zDeg)
  const c1 = Math.cos(y / 2)
  const c2 = Math.cos(x / 2)
  const c3 = Math.cos(z / 2)
  const s1 = Math.sin(y / 2)
  const s2 = Math.sin(x / 2)
  const s3 = Math.sin(z / 2)
  return [
    s2 * c1 * c3 + c2 * s1 * s3,
    c2 * s1 * c3 - s2 * c1 * s3,
    c2 * c1 * s3 + s2 * s1 * c3,
    c2 * c1 * c3 - s2 * s1 * s3,
  ]
}

function degreesToRadians(value) {
  return (Number(value) * Math.PI) / 180
}

function getBlueprintKeyForAsset(assetRecord) {
  return `${assetRecord.asset_type}:${assetRecord.asset_id}`
}

async function createBlueprintForAsset({ assetRecord, opts, templateCache, usedBlueprintIds, sceneId, bundle }) {
  if (assetRecord.asset_type === 'model') {
    return createModelBlueprint({ assetRecord, opts, usedBlueprintIds, sceneId, bundle })
  }
  if (assetRecord.asset_type === 'image') {
    return createTemplatedBlueprint({
      assetRecord,
      opts,
      templateCache,
      usedBlueprintIds,
      sceneId,
      bundle,
      templateName: 'Image',
      propKey: 'image',
    })
  }
  if (assetRecord.asset_type === 'video') {
    return createTemplatedBlueprint({
      assetRecord,
      opts,
      templateCache,
      usedBlueprintIds,
      sceneId,
      bundle,
      templateName: 'Video',
      propKey: 'video',
    })
  }
  throw new Error(`unsupported blueprint asset type: ${assetRecord.asset_type}`)
}

function createModelBlueprint({ assetRecord, opts, usedBlueprintIds, sceneId, bundle }) {
  const blueprintId = createUniqueBlueprintId(usedBlueprintIds)
  return {
    id: blueprintId,
    version: 0,
    name: makeBlueprintName(assetRecord, opts.namePrefix),
    image: null,
    author: pickBlueprintAuthor(assetRecord),
    url: pickBlueprintUrl(assetRecord),
    desc: pickBlueprintDescription(assetRecord),
    model: assetRecord.resolved.targetAssetUrl,
    script: null,
    props: buildImportProps({ assetRecord, sceneId, bundle, attachMetadata: opts.attachMetadata }),
    preload: false,
    public: false,
    locked: false,
    unique: false,
    scene: false,
    disabled: false,
  }
}

async function createTemplatedBlueprint({
  assetRecord,
  opts,
  templateCache,
  usedBlueprintIds,
  sceneId,
  bundle,
  templateName,
  propKey,
}) {
  let template = templateCache.get(templateName)
  if (!template) {
    template = await loadTemplateBlueprint(templateName)
    templateCache.set(templateName, template)
  }

  const blueprintId = createUniqueBlueprintId(usedBlueprintIds)
  const props = {
    ...template.props,
    [propKey]: {
      type: assetRecord.asset_type,
      name: path.basename(assetRecord.local_file || assetRecord.resolved?.localFile || assetRecord.title || `${assetRecord.asset_id}`),
      url: assetRecord.resolved.targetAssetUrl,
    },
    __importAsset: buildImportAssetMetadata({ assetRecord, sceneId, bundle }),
  }
  if (assetRecord.asset_type === 'image') {
    props.shadows = opts.imageShadows
  }

  return {
    ...template,
    id: blueprintId,
    version: 0,
    name: makeBlueprintName(assetRecord, opts.namePrefix),
    author: pickBlueprintAuthor(assetRecord) || template.author || null,
    url: pickBlueprintUrl(assetRecord) || template.url || null,
    desc: pickBlueprintDescription(assetRecord) || template.desc || null,
    props,
  }
}

async function loadTemplateBlueprint(name) {
  const templatePath = path.join(rootDir, 'src/world/collections/default', `${name}.hyp`)
  const buffer = await fs.readFile(templatePath)
  const file = new File([buffer], `${name}.hyp`, { type: 'application/octet-stream' })
  const imported = await importApp(file)
  return imported.blueprint
}

function buildImportProps({ assetRecord, sceneId, bundle, attachMetadata }) {
  const props = {}
  if (attachMetadata) {
    props.__importAsset = buildImportAssetMetadata({ assetRecord, sceneId, bundle })
  }
  return props
}

function buildImportAssetMetadata({ assetRecord, sceneId, bundle }) {
  return {
    sceneId,
    sceneName: bundle.scene?.name || null,
    asset_id: assetRecord.asset_id,
    content_id: assetRecord.content_id || null,
    asset_type: assetRecord.asset_type || null,
    provider: assetRecord.provider || null,
    license: assetRecord.license || null,
    source_url: assetRecord.source_url || null,
    links: assetRecord.links || null,
    title: assetRecord.title || null,
    creator: assetRecord.creator || null,
    author: assetRecord.author || null,
    description: assetRecord.description || null,
    registry: bundle.registry || {},
    metadata: assetRecord.metadata || {},
  }
}

function makeBlueprintName(assetRecord, prefix) {
  const base = assetRecord.title || assetRecord.metadata?.title || assetRecord.asset_id
  return `${prefix || ''}${base}`
}

function pickBlueprintAuthor(assetRecord) {
  return normalizeOptionalText(assetRecord.author) || normalizeOptionalText(assetRecord.creator) || null
}

function pickBlueprintDescription(assetRecord) {
  return normalizeOptionalText(assetRecord.description) || null
}

function pickBlueprintUrl(assetRecord) {
  const candidates = [assetRecord.links?.target, assetRecord.links?.source, assetRecord.source_url]
  for (const candidate of candidates) {
    if (isPublicHttpUrl(candidate)) {
      return candidate
    }
  }
  return null
}

function normalizeOptionalText(value) {
  if (value === null || value === undefined) return null
  const trimmed = String(value).trim()
  return trimmed ? trimmed : null
}

function isPublicHttpUrl(value) {
  if (!value) return false
  return /^https?:\/\//i.test(String(value).trim())
}

function createUniqueBlueprintId(usedBlueprintIds) {
  let id = createUuid()
  while (usedBlueprintIds.has(id)) {
    id = createUuid()
  }
  usedBlueprintIds.add(id)
  return id
}

function createRegistryEntry({ importId, sceneId, node, asset, blueprintId, entityId, targetAssetUrl, bundle, derivedRotation }) {
  return {
    importId,
    sourceSceneId: sceneId,
    sourceSceneName: bundle.scene?.name || null,
    sourceNodeId: node.id,
    sourceInstanceId: node.instanceId || null,
    asset_id: asset.asset_id,
    content_id: asset.content_id || node.content_id || null,
    blueprintId,
    entityId,
    targetAssetUrl,
    transform: {
      position: node.transform?.position || null,
      quaternion: node.transform?.rotation?.quaternion || null,
      eulerDegrees: node.transform?.rotation?.eulerDegrees || null,
      displayMode: node.transform?.rotation?.displayMode || null,
      scale: node.transform?.scale || null,
      derivedQuaternion: derivedRotation,
    },
    node: {
      name: node.name || null,
      visible: node.visible !== false,
      metadata: node.metadata || {},
    },
    asset: {
      title: asset.title || null,
      creator: asset.creator || null,
      author: asset.author || null,
      description: asset.description || null,
      provider: asset.provider || null,
      license: asset.license || null,
      source_url: asset.source_url || null,
      links: asset.links || null,
      registry: bundle.registry || {},
      metadata: asset.metadata || {},
    },
  }
}

function createUnresolvedEntry({ node, asset, reason, detail }) {
  return {
    nodeId: node?.id || null,
    reason,
    detail: detail || null,
    sourceNode: node || null,
    sourceAsset: asset || null,
  }
}

async function loadRegistry(registryPath) {
  if (!(await fs.pathExists(registryPath))) {
    return {
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      entries: [],
    }
  }
  const registry = await fs.readJson(registryPath)
  if (!Array.isArray(registry.entries)) {
    registry.entries = []
  }
  return registry
}

function createImportId() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  return `scene-import-${stamp}`
}

function createUuid() {
  return crypto.randomUUID().replace(/-/g, '')
}

function openDatabase(dbPath) {
  return new Database(dbPath)
}

async function ensureWorldAssetsDir(worldDir) {
  const assetsDir = path.join(worldDir, 'assets')
  await fs.ensureDir(assetsDir)
  await fs.copy(path.join(rootDir, 'src/world/assets'), assetsDir)
}

async function listLocalAssets(assetsDir) {
  const assets = new Set()
  if (!(await fs.pathExists(assetsDir))) return assets
  const files = await fs.readdir(assetsDir)
  for (const file of files) {
    const filePath = path.join(assetsDir, file)
    const stats = await fs.stat(filePath)
    if (!stats.isFile()) continue
    if (file.split('.')[0]?.length !== 64) continue
    assets.add(file)
  }
  return assets
}

async function uploadLocalAssetPath(filePath, worldDir) {
  const hash = await hashFilePath(filePath)
  const ext = path.extname(filePath).slice(1).toLowerCase()
  const filename = `${hash}.${ext}`
  const assetsDir = path.join(worldDir, 'assets')
  await fs.ensureDir(assetsDir)
  const destination = path.join(assetsDir, filename)
  if (!(await fs.pathExists(destination))) {
    await fs.copy(filePath, destination)
  }
  return filename
}

function hashFilePath(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(filePath)
    stream.on('data', chunk => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

function createManualObjectNode(manualObject) {
  return {
    id: `manual__${slugify(manualObject.name || 'object')}`,
    instanceId: null,
    asset_id: `manual__${slugify(manualObject.file || manualObject.name || 'object')}`,
    content_id: `manual:${manualObject.file || manualObject.name || 'object'}`,
    name: manualObject.name || 'Manual Object',
    visible: true,
    transform: {
      position: manualObject.position || [0, 0, 0],
      rotation: {
        quaternion: null,
        eulerDegrees: manualObject.rotation || [0, 0, 0],
        displayMode: 'manualObject',
      },
      scale: manualObject.scale || [1, 1, 1],
    },
    metadata: {
      manualObject: true,
      sourceFile: manualObject.file || null,
      sourceType: manualObject.type || null,
    },
  }
}

function createManualObjectAssetRecord(manualObject, bundleDir) {
  const relativeFile = String(manualObject.file || '').replace(/^[/\\]+/, '')
  return {
    asset_id: `manual__${slugify(relativeFile || manualObject.name || 'object')}`,
    content_id: `manual:${relativeFile || manualObject.name || 'object'}`,
    asset_type: manualObject.type === 'model' ? 'model' : 'unknown',
    provider: 'manualObject',
    source_url: relativeFile || null,
    local_file: relativeFile ? relativeFile : null,
    title: manualObject.name || '',
    creator: '',
    author: '',
    description: '',
    license: '',
    links: {
      source: relativeFile ? path.join(bundleDir, relativeFile) : null,
      target: null,
    },
    metadata: {
      manualObject: true,
    },
  }
}

function slugify(value) {
  return String(value || 'item')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}
