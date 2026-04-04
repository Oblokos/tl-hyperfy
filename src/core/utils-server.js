import crypto from 'crypto'
import fs from 'fs'
import jwt from 'jsonwebtoken'

/**
 *
 * Hash File
 *
 * takes a file and generates a sha256 unique hash.
 * carefully does this the same way as the client function.
 *
 */

export async function hashFile(file) {
  const hash = crypto.createHash('sha256')
  hash.update(file)
  return hash.digest('hex')
}

export function hashFilePath(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(filePath)
    stream.on('data', chunk => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

export function readBooleanEnv(name, fallback = false) {
  const value = process.env[name]
  if (value === undefined) return fallback
  const normalized = value.trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false
  return fallback
}

function parseCsvEnv(name) {
  const value = process.env[name]
  if (!value) return []
  return value
    .split(',')
    .map(item => item.trim().toLowerCase())
    .filter(Boolean)
}

function isIpv4(hostname) {
  const parts = hostname.split('.')
  if (parts.length !== 4) return false
  return parts.every(part => /^\d+$/.test(part) && Number(part) >= 0 && Number(part) <= 255)
}

function isPrivateIpv4(hostname) {
  if (!isIpv4(hostname)) return false
  const [a, b] = hostname.split('.').map(Number)
  if (a === 10) return true
  if (a === 127) return true
  if (a === 0) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

function isBlockedHostname(hostname) {
  const normalized = hostname.toLowerCase()
  if (!normalized) return true
  if (normalized === 'localhost' || normalized.endsWith('.localhost')) return true
  if (normalized === '::1' || normalized === '::' || normalized === '[::1]') return true
  if (normalized.startsWith('fe80:')) return true
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true
  if (isPrivateIpv4(normalized)) return true
  return false
}

function isAllowedRemoteHost(hostname) {
  const allowedHosts = parseCsvEnv('ALLOWED_REMOTE_ASSET_HOSTS')
  if (allowedHosts.length === 0) return true
  const normalized = hostname.toLowerCase()
  return allowedHosts.some(allowedHost => normalized === allowedHost || normalized.endsWith(`.${allowedHost}`))
}

export function validateRemoteAssetURL(rawUrl, type = 'asset') {
  const url = new URL(rawUrl)
  const protocol = url.protocol.toLowerCase()
  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new Error(`[loader] unsupported remote ${type} URL scheme: ${protocol}`)
  }
  if (!readBooleanEnv('ALLOW_REMOTE_ASSET_URLS', false)) {
    throw new Error(
      `[loader] remote ${type} URLs are disabled by default. Use asset://... or set ALLOW_REMOTE_ASSET_URLS=true.`
    )
  }
  const hostname = url.hostname.toLowerCase()
  if (isBlockedHostname(hostname)) {
    throw new Error(`[loader] remote ${type} URL host is blocked: ${hostname}`)
  }
  if (!isAllowedRemoteHost(hostname)) {
    throw new Error(`[loader] remote ${type} URL host is not allowlisted: ${hostname}`)
  }
  return url.toString()
}

export function stripLocalPathQuery(url) {
  return String(url).split(/[?#]/, 1)[0]
}

/**
 * JSON Web Tokens
 */

const jwtSecret = process.env.JWT_SECRET

export function createJWT(data) {
  return new Promise((resolve, reject) => {
    jwt.sign(data, jwtSecret, (err, token) => {
      if (err) return reject(err)
      resolve(token)
    })
  })
}

export function readJWT(token) {
  return new Promise(resolve => {
    jwt.verify(token, jwtSecret, (err, data) => {
      resolve(err ? null : data)
    })
  })
}
