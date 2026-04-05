import 'dotenv-flow/config'

import path from 'path'
import { fileURLToPath } from 'url'

import { cleanupSceneBundleImportFromHyperfyWorld } from '../src/server/cleanupSceneBundleImportFromHyperfyWorld.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.join(__dirname, '../')

const args = parseArgs(process.argv.slice(2))
const worldName = args.world || process.env.WORLD || 'world'
const worldDir = path.resolve(rootDir, worldName)

const options = {
  importId: args['import-id'],
  all: parseBooleanArg(args.all) || false,
  dryRun: parseBooleanArg(args['dry-run']) ?? true,
}

try {
  const result = await cleanupSceneBundleImportFromHyperfyWorld({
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
  const normalized = String(value).trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false
  return undefined
}
