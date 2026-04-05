import 'dotenv-flow/config'

import path from 'path'
import { fileURLToPath } from 'url'

import { importSceneBundleIntoHyperfyWorld } from '../src/server/importSceneBundleIntoHyperfyWorld.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.join(__dirname, '../')

const args = parseArgs(process.argv.slice(2))
const worldName = args.world || process.env.WORLD || 'world'
const bundlePath = args.bundle || 'scene.bundle.v1.json'
const mode = args.mode || 'dry-run'

const worldDir = path.resolve(rootDir, worldName)
const sceneBundlePath = path.resolve(rootDir, bundlePath)
const options = {
  mode,
  namePrefix: args['name-prefix'],
  scaleMultiplier: parseNumberArg(args['scale-multiplier']),
  imageShadows: parseBooleanArg(args['image-shadows']),
  skipManualObjects: parseBooleanArg(args['skip-manual-objects']),
  maxImageNodes: parseNumberArg(args['max-image-nodes']),
  maxImageAssetBytes: parseNumberArg(args['max-image-asset-bytes']),
  copyAssets: parseBooleanArg(args['copy-assets']),
  attachMetadata: parseBooleanArg(args['attach-metadata']),
  skipUnsupported: parseBooleanArg(args['skip-unsupported']),
  reimportExisting: parseBooleanArg(args['reimport-existing']),
}

try {
  const result = await importSceneBundleIntoHyperfyWorld({
    sceneBundlePath,
    worldDir,
    options,
  })

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} catch (error) {
  console.error(error.message)
  process.exit(1)
}

function parseArgs(argv) {
  const parsed = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith('--')) continue
    const key = arg.slice(2)
    const next = argv[i + 1]
    if (!next || next.startsWith('--')) {
      parsed[key] = 'true'
      continue
    }
    parsed[key] = next
    i++
  }
  return parsed
}

function parseBooleanArg(value) {
  if (value === undefined) return undefined
  if (typeof value === 'boolean') return value
  const normalized = String(value).trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false
  return undefined
}

function parseNumberArg(value) {
  if (value === undefined) return undefined
  const number = Number(value)
  return Number.isFinite(number) ? number : undefined
}
