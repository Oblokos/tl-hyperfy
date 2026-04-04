import 'ses'
import '../core/lockdown'
import './bootstrap'

import fs from 'fs-extra'
import path from 'path'
import Fastify from 'fastify'
import ws from '@fastify/websocket'
import cors from '@fastify/cors'
import compress from '@fastify/compress'
import statics from '@fastify/static'
import multipart from '@fastify/multipart'

import { createServerWorld } from '../core/createServerWorld'
import { readJWT } from '../core/utils-server'
import { getDB } from './db'
import { Storage } from './Storage'
import { assets } from './assets'
import { collections } from './collections'
import { cleaner } from './cleaner'

const rootDir = path.join(__dirname, '../')
const worldDir = path.join(rootDir, process.env.WORLD)
const port = process.env.PORT
const isProduction = process.env.NODE_ENV === 'production'
const hasAdminCode = !!process.env.ADMIN_CODE
const maxUploadSizeMB = Number(process.env.PUBLIC_MAX_UPLOAD_SIZE)
const maxUploadSizeBytes = maxUploadSizeMB * 1024 * 1024

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function escapeHtmlAttribute(value) {
  return escapeHtml(value).replaceAll('\r', '&#13;').replaceAll('\n', '&#10;')
}

function isValidStoredAssetFilename(filename) {
  return typeof filename === 'string' && /^[a-f0-9]{64}\.[a-z0-9]+$/i.test(filename)
}

// check envs
if (!process.env.WORLD) {
  throw new Error('[envs] WORLD not set')
}
if (!process.env.PORT) {
  throw new Error('[envs] PORT not set')
}
if (!process.env.JWT_SECRET) {
  throw new Error('[envs] JWT_SECRET not set')
}
if (!hasAdminCode) {
  if (isProduction) {
    throw new Error('[envs] ADMIN_CODE must be set in production')
  }
  console.warn('[envs] ADMIN_CODE not set - running in insecure local/dev mode with admin permissions for all users')
}
if (!process.env.SAVE_INTERVAL) {
  throw new Error('[envs] SAVE_INTERVAL not set')
}
if (!process.env.PUBLIC_MAX_UPLOAD_SIZE) {
  throw new Error('[envs] PUBLIC_MAX_UPLOAD_SIZE not set')
}
if (!Number.isFinite(maxUploadSizeMB) || maxUploadSizeMB <= 0) {
  throw new Error('[envs] PUBLIC_MAX_UPLOAD_SIZE must be a positive number')
}
if (!process.env.PUBLIC_WS_URL) {
  throw new Error('[envs] PUBLIC_WS_URL not set')
}
if (!process.env.PUBLIC_WS_URL.startsWith('ws')) {
  throw new Error('[envs] PUBLIC_WS_URL must start with ws:// or wss://')
}
if (!process.env.PUBLIC_API_URL) {
  throw new Error('[envs] PUBLIC_API_URL must be set')
}
if (!process.env.ASSETS) {
  throw new Error(`[envs] ASSETS must be set to 'local' or 's3'`)
}
if (!process.env.ASSETS_BASE_URL) {
  throw new Error(`[envs] ASSETS_BASE_URL must be set`)
}
if (process.env.ASSETS === 's3' && !process.env.ASSETS_S3_URI) {
  throw new Error(`[envs] ASSETS_S3_URI must be set when using ASSETS=s3`)
}

const fastify = Fastify({ logger: { level: 'error' } })

// create world folder if needed
await fs.ensureDir(worldDir)

// init assets
await assets.init({ rootDir, worldDir })

// init collections
await collections.init({ rootDir, worldDir })

// init db
const db = await getDB({ worldDir })

// init cleaner
await cleaner.init({ db })

// init storage
const storage = new Storage(path.join(worldDir, '/storage.json'))

// create world
const world = createServerWorld()
await world.init({
  assetsDir: assets.dir,
  assetsUrl: assets.url,
  db,
  assets,
  storage,
  collections: collections.list,
})

fastify.register(cors)
fastify.register(compress)
fastify.get('/', async (req, reply) => {
  const title = escapeHtml(world.settings.title || 'World')
  const desc = escapeHtmlAttribute(world.settings.desc || '')
  const image = escapeHtmlAttribute(world.resolveURL(world.settings.image?.url) || '')
  const url = escapeHtmlAttribute(process.env.ASSETS_BASE_URL || '')
  const filePath = path.join(__dirname, 'public', 'index.html')
  let html = fs.readFileSync(filePath, 'utf-8')
  html = html.replaceAll('{url}', url)
  html = html.replaceAll('{title}', title)
  html = html.replaceAll('{desc}', desc)
  html = html.replaceAll('{image}', image)
  reply.type('text/html').send(html)
})
fastify.register(statics, {
  root: path.join(__dirname, 'public'),
  prefix: '/',
  decorateReply: false,
  setHeaders: res => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')
    res.setHeader('Pragma', 'no-cache')
    res.setHeader('Expires', '0')
  },
})
if (world.assetsDir) {
  fastify.register(statics, {
    root: world.assetsDir,
    prefix: '/assets/',
    decorateReply: false,
    setHeaders: res => {
      // all assets are hashed & immutable so we can use aggressive caching
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable') // 1 year
      res.setHeader('Expires', new Date(Date.now() + 31536000000).toUTCString()) // older browsers
    },
  })
}
fastify.register(multipart, {
  throwFileSizeLimit: true,
  limits: {
    files: 1,
    fields: 5,
    parts: 6,
    fileSize: maxUploadSizeBytes,
  },
})
fastify.register(ws)
fastify.register(worldNetwork)

const publicEnvs = {}
for (const key in process.env) {
  if (key.startsWith('PUBLIC_')) {
    const value = process.env[key]
    publicEnvs[key] = value
  }
}
const envsCode = `
  if (!globalThis.env) globalThis.env = {}
  globalThis.env = ${JSON.stringify(publicEnvs)}
`
fastify.get('/env.js', async (req, reply) => {
  reply.type('application/javascript').send(envsCode)
})

async function requireUploadAuth(req, reply) {
  const authHeader = req.headers.authorization || ''
  const authToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null
  if (!authToken) {
    reply.code(401).send({ error: 'Authentication is required for uploads' })
    return null
  }
  const session = await readJWT(authToken)
  if (!session?.userId) {
    reply.code(401).send({ error: 'Invalid upload authentication token' })
    return null
  }
  return session
}

fastify.post('/api/upload', async (req, reply) => {
  if (!(await requireUploadAuth(req, reply))) return
  const files = await req.saveRequestFiles()
  if (files.length !== 1) {
    return reply.code(400).send({ error: 'Exactly one file upload is required' })
  }
  const file = files[0]
  if (!file.filename || file.filename !== path.basename(file.filename)) {
    return reply.code(400).send({ error: 'Invalid upload filename' })
  }
  const ext = path.extname(file.filename).slice(1).toLowerCase()
  if (!ext) {
    return reply.code(400).send({ error: 'Upload filename must include an extension' })
  }
  await assets.uploadPath(file.filepath, file.filename)
  return reply.code(204).send()
})

fastify.get('/api/upload-check', async (req, reply) => {
  if (!(await requireUploadAuth(req, reply))) return
  if (!isValidStoredAssetFilename(req.query.filename)) {
    return reply.code(400).send({ error: 'Invalid asset filename' })
  }
  const exists = await assets.exists(req.query.filename)
  return { exists }
})

fastify.get('/health', async (request, reply) => {
  try {
    // Basic health check
    const health = {
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
    }

    return reply.code(200).send(health)
  } catch (error) {
    console.error('Health check failed:', error)
    return reply.code(503).send({
      status: 'error',
      timestamp: new Date().toISOString(),
    })
  }
})

fastify.get('/status', async (request, reply) => {
  try {
    const payload = {
      status: 'ok',
      uptime: Math.round(world.time),
      timestamp: new Date().toISOString(),
    }

    if (!isProduction) {
      const connectedUsers = Array.from(world.network.sockets.values()).map(socket => ({
        id: socket.id,
        name: socket.player?.data?.name ?? null,
        position: socket.player?.data?.position ?? null,
      }))

      payload.connectedUsers = connectedUsers
      payload.connectedUserCount = connectedUsers.length
      payload.commitHash = process.env.COMMIT_HASH || 'local'
      payload.runtime = {
        nodeEnv: process.env.NODE_ENV || 'development',
        hasAdminCode,
        allowRemoteAssetUrls: process.env.ALLOW_REMOTE_ASSET_URLS === 'true',
        assetsMode: process.env.ASSETS,
        maxUploadSizeMB,
      }
    }

    return reply.code(200).send(payload)
  } catch (error) {
    console.error('Status failed:', error)
    return reply.code(503).send({
      status: 'error',
      timestamp: new Date().toISOString(),
    })
  }
})

fastify.setErrorHandler((err, req, reply) => {
  console.error(err)
  if (err?.code === 'FST_REQ_FILE_TOO_LARGE') {
    return reply.code(413).send({ error: `Upload exceeds the configured limit of ${maxUploadSizeMB}MB` })
  }
  if (err?.statusCode === 413) {
    return reply.code(413).send({ error: 'Upload rejected by multipart limits' })
  }
  reply.status(500).send()
})

try {
  await fastify.listen({ port, host: '0.0.0.0' })
} catch (err) {
  console.error(err)
  console.error(`failed to launch on port ${port}`)
  process.exit(1)
}

async function worldNetwork(fastify) {
  fastify.get('/ws', { websocket: true }, (ws, req) => {
    world.network.onConnection(ws, req.query)
  })
}

console.log(`server listening on port ${port}`)

// Graceful shutdown
process.on('SIGINT', async () => {
  await fastify.close()
  process.exit(0)
})

process.on('SIGTERM', async () => {
  await fastify.close()
  process.exit(0)
})
