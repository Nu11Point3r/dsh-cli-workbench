import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyCodexConfig, codexConfigPath } from '../src/cli-config.ts'

let dir: string
let file: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cli-workbench-config-'))
  file = join(dir, 'config.toml')
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const read = (): string => readFileSync(file, 'utf8')

describe('applyCodexConfig', () => {
  it('creates a config pointing at the profile when there is none', () => {
    applyCodexConfig(file, { baseUrl: 'https://gateway.test', apiKey: 'sk-1', model: 'm-1' })
    const text = read()
    expect(text).toContain('model_provider = "custom"')
    expect(text).toContain('model = "m-1"')
    expect(text).toContain('review_model = "m-1"')
    expect(text).toContain('[model_providers.custom]')
    expect(text).toContain('base_url = "https://gateway.test"')
    expect(text).toContain('experimental_bearer_token = "sk-1"')
    expect(text).toContain('wire_api = "responses"')
    expect(text).toContain('requires_openai_auth = false')
  })

  it('edits an existing file and keeps everything else', () => {
    writeFileSync(
      file,
      [
        'notify = ["x"]',
        'model_provider = "custom"',
        'model = "old"',
        'review_model = "old"',
        '',
        '[model_providers.custom]',
        'name = "OpenAI"',
        'wire_api = "responses"',
        'requires_openai_auth = false',
        'base_url = "http://old"',
        'experimental_bearer_token = "old-key"',
        '',
        '[tui]',
        'screen_reader_detection_done = true',
        '',
      ].join('\n'),
    )
    applyCodexConfig(file, { baseUrl: 'https://new.test', apiKey: 'sk-new', model: 'deepseek-v4.1-flash' })
    const text = read()
    expect(text).toContain('model = "deepseek-v4.1-flash"')
    expect(text).toContain('review_model = "deepseek-v4.1-flash"')
    expect(text).toContain('base_url = "https://new.test"')
    expect(text).toContain('experimental_bearer_token = "sk-new"')
    expect(text).toContain('name = "OpenAI"')
    expect(text).toContain('notify = ["x"]')
    expect(text).toContain('[tui]')
    expect(text).toContain('screen_reader_detection_done = true')
    // A key the file already had keeps its value.
    expect(text.match(/wire_api/g)).toHaveLength(1)
  })

  it('leaves the file alone when a profile names nothing', () => {
    applyCodexConfig(file, {})
    const text = read()
    expect(text).toContain('model_provider = "custom"')
    expect(text).not.toContain('model = ')
    expect(text).not.toContain('base_url')
  })

  it('keeps a backup of what it replaced', () => {
    writeFileSync(file, 'model = "old"\n')
    applyCodexConfig(file, { model: 'new' })
    expect(readFileSync(`${file}.bak-cli-workbench`, 'utf8')).toBe('model = "old"\n')
    expect(read()).toContain('model = "new"')
  })

  it('creates the file when its directory exists but the file does not', () => {
    applyCodexConfig(file, { model: 'm-1' })
    expect(read()).toContain('model = "m-1"')
  })
})

describe('codexConfigPath', () => {
  it('prefers CODEX_HOME when it is set', () => {
    expect(codexConfigPath({ CODEX_HOME: 'D:/codex-home' }, 'C:/Users/me')).toBe(join('D:/codex-home', 'config.toml'))
    expect(codexConfigPath({ CODEX_HOME: '  ' }, 'C:/Users/me')).toBe(join('C:/Users/me', '.codex', 'config.toml'))
    expect(codexConfigPath({}, 'C:/Users/me')).toBe(join('C:/Users/me', '.codex', 'config.toml'))
  })
})

describe('a nested directory is created by the caller', () => {
  it('writes into a directory that already exists', () => {
    const nested = join(dir, 'nested')
    mkdirSync(nested)
    applyCodexConfig(join(nested, 'config.toml'), { model: 'm' })
    expect(readFileSync(join(nested, 'config.toml'), 'utf8')).toContain('model = "m"')
  })
})
