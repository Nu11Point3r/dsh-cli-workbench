import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyCodexConfig,
  claudeSettingsPath,
  codexConfigPath,
  readClaudeConfig,
  readCodexConfig,
} from '../src/cli-config.ts'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cli-workbench-read-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('readClaudeConfig', () => {
  it('reads the endpoint, key and model out of the env block', () => {
    const file = join(dir, 'settings.json')
    writeFileSync(
      file,
      JSON.stringify({
        env: {
          ANTHROPIC_BASE_URL: 'http://gateway.test:15721',
          ANTHROPIC_AUTH_TOKEN: 'sk-managed',
          ANTHROPIC_DEFAULT_SONNET_MODEL: 'deepseek-v4.1-flash',
        },
        hasCompletedOnboarding: true,
      }),
    )
    expect(readClaudeConfig(file)).toEqual({
      baseUrl: 'http://gateway.test:15721',
      apiKey: 'sk-managed',
      model: 'deepseek-v4.1-flash',
    })
  })

  it('falls back to ANTHROPIC_MODEL and ANTHROPIC_API_KEY', () => {
    const file = join(dir, 'settings.json')
    writeFileSync(file, JSON.stringify({ env: { ANTHROPIC_API_KEY: 'sk-1', ANTHROPIC_MODEL: 'm-1' } }))
    expect(readClaudeConfig(file)).toEqual({ apiKey: 'sk-1', model: 'm-1' })
  })

  it('has nothing for a missing, unparsable or empty file', () => {
    expect(readClaudeConfig(join(dir, 'nope.json'))).toBeUndefined()
    const broken = join(dir, 'broken.json')
    writeFileSync(broken, 'not json')
    expect(readClaudeConfig(broken)).toBeUndefined()
    const empty = join(dir, 'empty.json')
    writeFileSync(empty, JSON.stringify({ env: {} }))
    expect(readClaudeConfig(empty)).toBeUndefined()
  })
})

describe('readCodexConfig', () => {
  it('reads the provider table the file points at', () => {
    const file = join(dir, 'config.toml')
    writeFileSync(
      file,
      [
        'model_provider = "custom"',
        'model = "deepseek-v4.1-flash"',
        '',
        '[model_providers.custom]',
        'wire_api = "responses"',
        'base_url = "http://gateway.test:15721"',
        'experimental_bearer_token = "sk-managed"',
        '',
        '[tui]',
        'screen_reader_detection_done = true',
      ].join('\n'),
    )
    expect(readCodexConfig(file, {})).toEqual({
      baseUrl: 'http://gateway.test:15721',
      apiKey: 'sk-managed',
      model: 'deepseek-v4.1-flash',
    })
  })

  it('follows another provider id and its env_key', () => {
    const file = join(dir, 'config.toml')
    writeFileSync(
      file,
      ['model_provider = "mine"', 'model = "m-1"', '', '[model_providers.mine]', 'env_key = "MINE_KEY"'].join('\n'),
    )
    expect(readCodexConfig(file, { MINE_KEY: 'sk-mine' })).toEqual({ model: 'm-1', apiKey: 'sk-mine' })
  })

  it('has nothing for a missing file or one naming no endpoint', () => {
    expect(readCodexConfig(join(dir, 'nope.toml'), {})).toBeUndefined()
    const plain = join(dir, 'plain.toml')
    writeFileSync(plain, '[tui]\nscreen_reader_detection_done = true\n')
    expect(readCodexConfig(plain, {})).toBeUndefined()
  })

  it('round-trips what the writer stored', () => {
    const file = join(dir, 'config.toml')
    applyCodexConfig(file, { baseUrl: 'https://gateway.test', apiKey: 'sk-1', model: 'm-9' })
    expect(readCodexConfig(file, {})).toEqual({ baseUrl: 'https://gateway.test', apiKey: 'sk-1', model: 'm-9' })
  })
})

describe('config paths', () => {
  it('honours CODEX_HOME and CLAUDE_CONFIG_DIR', () => {
    expect(codexConfigPath({ CODEX_HOME: 'D:/codex-home' }, 'C:/Users/me')).toBe(join('D:/codex-home', 'config.toml'))
    expect(claudeSettingsPath({ CLAUDE_CONFIG_DIR: 'D:/claude-home' }, 'C:/Users/me')).toBe(
      join('D:/claude-home', 'settings.json'),
    )
    expect(claudeSettingsPath({}, 'C:/Users/me')).toBe(join('C:/Users/me', '.claude', 'settings.json'))
  })
})
