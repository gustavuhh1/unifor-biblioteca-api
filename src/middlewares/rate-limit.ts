import { createHash } from 'node:crypto'
import type { Request, RequestHandler } from 'express'
import { AppError } from '../shared/errors.js'

interface RateLimitEntry {
  count: number
  resetAt: number
}

interface RateLimitOptions {
  name: string
  limit: number
  windowMs: number
  key?: (request: Request) => string
  now?: () => number
}

function requestIp(request: Request): string {
  return request.ip ?? request.socket.remoteAddress ?? 'unknown'
}

export function rateLimitByUserOrIp(request: Request): string {
  return request.user?.uid ?? requestIp(request)
}

function hashedKey(name: string, key: string): string {
  return createHash('sha256').update(`${name}:${key}`).digest('base64url')
}

// Limitador local por instância. Ele não grava IPs ou UIDs em texto puro e é
// suficiente para conter rajadas antes de chamadas caras ou sensíveis.
export function createRateLimit(options: RateLimitOptions): RequestHandler {
  const entries = new Map<string, RateLimitEntry>()
  const now = options.now ?? Date.now
  let nextCleanupAt = 0

  return (request, response, next) => {
    const currentTime = now()
    if (currentTime >= nextCleanupAt) {
      for (const [storedKey, storedEntry] of entries) {
        if (storedEntry.resetAt <= currentTime) entries.delete(storedKey)
      }
      nextCleanupAt = currentTime + options.windowMs
    }
    const key = hashedKey(
      options.name,
      (options.key ?? requestIp)(request),
    )
    const current = entries.get(key)
    const entry =
      current === undefined || current.resetAt <= currentTime
        ? { count: 0, resetAt: currentTime + options.windowMs }
        : current

    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((entry.resetAt - currentTime) / 1_000),
    )
    response.set('RateLimit-Limit', String(options.limit))
    response.set('RateLimit-Reset', String(retryAfterSeconds))

    if (entry.count >= options.limit) {
      response.set('RateLimit-Remaining', '0')
      next(
        new AppError(
          429,
          'rate_limit_exceeded',
          'Muitas tentativas. Aguarde antes de tentar novamente.',
          { retryAfterSeconds },
        ),
      )
      return
    }

    entry.count += 1
    entries.set(key, entry)
    response.set(
      'RateLimit-Remaining',
      String(Math.max(0, options.limit - entry.count)),
    )
    next()
  }
}

const MINUTE = 60_000

export const signupRateLimit = createRateLimit({
  name: 'signup',
  limit: 20,
  windowMs: 15 * MINUTE,
})

export const passwordRateLimit = createRateLimit({
  name: 'password',
  limit: 10,
  windowMs: 15 * MINUTE,
})

export const passkeyRateLimit = createRateLimit({
  name: 'passkey',
  limit: 30,
  windowMs: 5 * MINUTE,
  key: rateLimitByUserOrIp,
})

export const isbnLookupRateLimit = createRateLimit({
  name: 'isbn_lookup',
  limit: 30,
  windowMs: MINUTE,
  key: rateLimitByUserOrIp,
})

export const assistantMessageRateLimit = createRateLimit({
  name: 'assistant_message',
  limit: 12,
  windowMs: MINUTE,
  key: rateLimitByUserOrIp,
})
