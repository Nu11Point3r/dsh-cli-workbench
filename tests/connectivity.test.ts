import { describe, expect, it, vi } from 'vitest'
import { probeGateway } from '../src/connectivity.ts'
import type { FetchLike } from '../src/connectivity.ts'

const ok = (status = 200): Response => ({ ok: status >= 200 && status < 300, status }) as unknown as Response

const fetchOf = (response: () => Promise<Response>) => vi.fn<FetchLike>(response)

describe('probeGateway', () => {
  it('reports a reachable endpoint with a good key', async () => {
    const fetch = fetchOf(() => Promise.resolve(ok()))
    await expect(probeGateway('https://gateway.test', 'sk-1', { fetch })).resolves.toEqual({
      state: 'ok',
      status: 200,
      message: '已连接，密钥可用',
    })
    const call = fetch.mock.calls[0]
    expect(call?.[0]).toBe('https://gateway.test/v1/models')
    expect(call?.[1].method).toBe('GET')
    expect(call?.[1].headers).toEqual({
      accept: 'application/json',
      'anthropic-version': '2023-06-01',
      authorization: 'Bearer sk-1',
      'x-api-key': 'sk-1',
    })
  })

  it('trims a trailing slash from the address, and sends no key when there is none', async () => {
    const fetch = fetchOf(() => Promise.resolve(ok()))
    await probeGateway('https://gateway.test///', undefined, { fetch })
    expect(fetch.mock.calls[0]?.[0]).toBe('https://gateway.test/v1/models')
    expect(fetch.mock.calls[0]?.[1].headers).toEqual({
      accept: 'application/json',
      'anthropic-version': '2023-06-01',
    })
  })

  it('tells a rejected key from an unreachable host', async () => {
    await expect(
      probeGateway('https://gateway.test', 'sk-1', { fetch: fetchOf(() => Promise.resolve(ok(401))) }),
    ).resolves.toMatchObject({ state: 'auth', status: 401 })
    await expect(
      probeGateway('https://gateway.test', undefined, {
        fetch: fetchOf(() => Promise.reject(new Error('connect ECONNREFUSED'))),
      }),
    ).resolves.toEqual({ state: 'unreachable', message: '连不上：connect ECONNREFUSED' })
  })

  it('treats a wrong path and a broken server as reachable', async () => {
    await expect(
      probeGateway('https://gateway.test', undefined, { fetch: fetchOf(() => Promise.resolve(ok(404))) }),
    ).resolves.toMatchObject({ state: 'reachable', status: 404 })
    await expect(
      probeGateway('https://gateway.test', undefined, { fetch: fetchOf(() => Promise.resolve(ok(502))) }),
    ).resolves.toMatchObject({ state: 'reachable', status: 502 })
  })

  it('refuses an address that is not an http URL', async () => {
    const fetch = fetchOf(() => Promise.resolve(ok()))
    await expect(probeGateway('gateway.test', undefined, { fetch })).resolves.toEqual({
      state: 'unreachable',
      message: '地址要以 http:// 或 https:// 开头',
    })
    expect(fetch).not.toHaveBeenCalled()
  })
})
