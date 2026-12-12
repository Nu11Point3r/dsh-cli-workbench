import { describe, expect, it } from 'vitest'
import { markOf, markRouteOf, providerOfSession } from '../src/client/provider-marks.ts'

describe('markOf', () => {
  it.each([
    ['cli-codex', 'codex'],
    ['cli-claude', 'claude'],
    ['deepseek', 'deepseek'],
    ['my-deepseek-proxy', 'deepseek'],
  ])('gives %s its own mark', (provider, mark) => {
    expect(markOf(provider)).toBe(mark)
  })

  // A CLI someone configured themselves still reads as a CLI in the list.
  it('gives any other CLI the generic mark', () => {
    expect(markOf('cli-someone-elses')).toBe('cli')
  })

  // Claiming a brand for a provider nothing is known about would mislabel it.
  it('gives other providers no mark', () => {
    expect(markOf('openrouter')).toBeUndefined()
  })
})

describe('providerOfSession', () => {
  const row = (modelSelection: unknown) => ({ projectionValues: { modelSelection } })

  it('reads the selection the next turn will use', () => {
    expect(
      providerOfSession(
        row({ next: { provider: 'cli-pi', model: 'x' }, lastUsed: { provider: 'cli-omp', model: 'y' } }),
      ),
    ).toBe('cli-pi')
  })

  it('falls back to the one last used', () => {
    expect(providerOfSession(row({ next: null, lastUsed: { provider: 'cli-omp', model: 'y' } }))).toBe('cli-omp')
  })

  // A cold row's cached block may omit any key, so nothing here can be assumed.
  it.each([
    ['no row', undefined],
    ['no values', {}],
    ['no selection', { projectionValues: {} }],
    ['an empty selection', row({ next: null, lastUsed: null })],
    ['a malformed provider', row({ next: { provider: 5 } })],
  ])('knows nothing from %s', (_name, value) => {
    expect(providerOfSession(value)).toBeUndefined()
  })
})

describe('markRouteOf', () => {
  // A CLI's own route already names the CLI, whatever model it happens to run.
  it.each(['cli-codex', 'cli-claude', 'cli-someone-elses'])('keeps the mark of %s', (provider) => {
    expect(markRouteOf(provider)).toBe(provider)
  })

  // The switcher lists everything the harness runs as its single DeepSeek entry, so a route the
  // user named after nothing (`company-copy`) draws that entry's mark.
  it.each(['company-copy', 'company', 'heihei', 'test'])('draws %s with the harness entry’s mark', (provider) => {
    expect(markOf(markRouteOf(provider))).toBe('deepseek')
  })
})
