/**
 * A page that started without the server (the phone app, src/phone/app-bridge.ts): a computer that is switched off, or
 * whose firewall drops the packets, does not refuse a request, it lets it hang. Such a page must not wait for that:
 * a request gets a few seconds and is not tried again, so kept data can answer. Found on a real phone (21 Nov 2026).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRemotePlatform } from './remote'
import { isNetworkError, setOfflineHook, type OfflineHook } from './offline-hook'

/** a server that never answers: the request ends only when it is aborted */
const hanging = () => vi.fn((_input: string, init: RequestInit = {}) => new Promise<Response>((_resolve, reject) => {
  init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
}))

const hook = (away: boolean, kept: unknown): OfflineHook => ({
  divert: () => false, accepts: () => false, queue: () => {}, storeAnswer: () => {}, cachedAnswer: async () => undefined, noteNetwork: () => {},
  startedOffline: () => away,
  keptApp: async () => kept,
} as unknown as OfflineHook)

afterEach(() => {
  setOfflineHook(null)
  vi.useRealTimers()
})

describe('requests of a page that started without the server', () => {
  it('give up after a few seconds, once, and the kept app answers', async () => {
    vi.useFakeTimers()
    const fetchStub = hanging()
    setOfflineHook(hook(true, { name: 'Kept app' }))
    const p = createRemotePlatform({ fetch: fetchStub as unknown as typeof fetch })
    const loading = p.apps.load('app_1')
    await vi.advanceTimersByTimeAsync(5100)
    expect(await loading).toEqual({ name: 'Kept app' })
    expect(fetchStub).toHaveBeenCalledTimes(1)
  })

  it('without a kept answer the request fails as "no connection" instead of hanging', async () => {
    vi.useFakeTimers()
    setOfflineHook(hook(true, undefined))
    const p = createRemotePlatform({ fetch: hanging() as unknown as typeof fetch })
    const failed = p.apps.load('app_1').then(() => null, (e) => e)
    await vi.advanceTimersByTimeAsync(5100)
    expect(isNetworkError(await failed)).toBe(true)
  })

  it('a page that started with the server is not cut off (long answers stay possible)', async () => {
    vi.useFakeTimers()
    const fetchStub = hanging()
    setOfflineHook(hook(false, { name: 'Kept app' }))
    const p = createRemotePlatform({ fetch: fetchStub as unknown as typeof fetch })
    let settled = false
    void p.apps.load('app_1').then(() => { settled = true }, () => { settled = true })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(settled).toBe(false)
    expect(fetchStub).toHaveBeenCalledTimes(1)
    expect((fetchStub.mock.calls[0][1] as RequestInit).signal ?? null).toBeNull()
  })
})
