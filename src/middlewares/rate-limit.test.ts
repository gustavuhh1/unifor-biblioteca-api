import express from 'express'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { errorHandler } from './error-handler.js'
import { createRateLimit } from './rate-limit.js'

const servers: ReturnType<ReturnType<typeof express>['listen']>[] = []

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => server.close(() => resolve())),
    ),
  )
})

async function serve(limit: ReturnType<typeof createRateLimit>) {
  const app = express()
  app.get('/limited', limit, (_request, response) => {
    response.json({ ok: true })
  })
  app.use(errorHandler)

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const started = app.listen(0, () => resolve(started))
  })
  servers.push(server)
  const { port } = server.address() as AddressInfo
  return (key: string) =>
    fetch(`http://127.0.0.1:${port}/limited`, {
      headers: { 'x-test-key': key },
    })
}

describe('limite de requisições (createRateLimit)', () => {
  it('bloqueia acima do limite e informa quando tentar novamente', async () => {
    let currentTime = 1_000
    const call = await serve(
      createRateLimit({
        name: 'test',
        limit: 2,
        windowMs: 10_000,
        key: (request) => request.header('x-test-key') ?? 'sem-chave',
        now: () => currentTime,
      }),
    )

    const first = await call('aluno-1')
    const second = await call('aluno-1')
    const blocked = await call('aluno-1')

    expect(first.status).toBe(200)
    expect(first.headers.get('ratelimit-remaining')).toBe('1')
    expect(second.status).toBe(200)
    expect(second.headers.get('ratelimit-remaining')).toBe('0')
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('retry-after')).toBe('10')
    await expect(blocked.json()).resolves.toMatchObject({
      code: 'rate_limit_exceeded',
      retryAfterSeconds: 10,
    })

    currentTime += 10_000
    expect((await call('aluno-1')).status).toBe(200)
  })

  it('mantém contadores separados para chaves diferentes', async () => {
    const call = await serve(
      createRateLimit({
        name: 'test',
        limit: 1,
        windowMs: 10_000,
        key: (request) => request.header('x-test-key') ?? 'sem-chave',
      }),
    )

    expect((await call('aluno-1')).status).toBe(200)
    expect((await call('aluno-1')).status).toBe(429)
    expect((await call('aluno-2')).status).toBe(200)
  })
})
