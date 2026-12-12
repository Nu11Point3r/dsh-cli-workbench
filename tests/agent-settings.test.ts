import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ADAPTER_PROFILES,
  AgentPathStore,
  applyPaths,
  bundledCliPath,
  readPaths,
  resolveExecutable,
} from '../src/agent-settings.ts'
import type { AdapterProfile, CliProbe } from '../src/agent-settings.ts'
import type { CliAgentConfig } from '../src/session-registry.ts'

const profileOf = (id: string): AdapterProfile => {
  const profile = ADAPTER_PROFILES[id]
  if (profile === undefined) throw new Error(`没有 ${id} 的适配器配置`)
  return profile
}

const CLAUDE = profileOf('claude')
const CODEX = profileOf('codex')
const CUSTOM: AdapterProfile = {
  package: 'my-adapter',
  bin: 'my-adapter',
  cliEnv: 'MY_CLI',
  cliLabel: 'My CLI',
  config: 'env',
  sourceEnv: { baseUrl: 'MY_BASE_URL', apiKey: 'MY_API_KEY' },
}
const CONFIG: CliAgentConfig = {
  id: 'claude',
  name: 'Claude Code',
  command: 'claude-agent-acp',
  args: [],
  env: { TOKEN: 'x' },
}

let scratch: string

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'cli-workbench-agents-'))
})
afterEach(() => {
  rmSync(scratch, { recursive: true, force: true })
})

describe('applyPaths', () => {
  it('keeps the configured agent when nothing was changed', () => {
    expect(applyPaths(CONFIG, undefined, CLAUDE)).toBe(CONFIG)
    expect(applyPaths(CONFIG, { adapter: '  ', cli: '' }, CLAUDE)).toBe(CONFIG)
  })

  it('replaces the command with the chosen adapter', () => {
    const merged = applyPaths(CONFIG, { adapter: 'D:\\tools\\claude-agent-acp.cmd' }, CLAUDE)
    expect(merged.command).toBe('D:\\tools\\claude-agent-acp.cmd')
    expect(merged.env).toEqual({ TOKEN: 'x' })
  })

  it('points the adapter at the chosen CLI through its own variable', () => {
    const merged = applyPaths(CONFIG, { cli: 'C:\\Users\\me\\.local\\bin\\claude.exe' }, CLAUDE)
    expect(merged.command).toBe('claude-agent-acp')
    expect(merged.env).toEqual({ TOKEN: 'x', CLAUDE_CODE_EXECUTABLE: 'C:\\Users\\me\\.local\\bin\\claude.exe' })
  })

  it('writes the active profile into the variables that CLI reads', () => {
    const merged = applyPaths(
      CONFIG,
      {
        profiles: [{ id: 'p1', name: '网关', baseUrl: 'https://example.test', apiKey: 'sk-1', model: 'm-1' }],
        activeProfile: 'p1',
      },
      CLAUDE,
    )
    expect(merged.env).toEqual({
      TOKEN: 'x',
      ANTHROPIC_BASE_URL: 'https://example.test',
      ANTHROPIC_AUTH_TOKEN: 'sk-1',
      ANTHROPIC_MODEL: 'm-1',
      CLAUDE_CODE_SUBAGENT_MODEL: 'm-1',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'm-1',
      ANTHROPIC_DEFAULT_SONNET_MODEL_NAME: 'm-1',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'm-1',
      ANTHROPIC_DEFAULT_OPUS_MODEL_NAME: 'm-1',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'm-1',
      ANTHROPIC_DEFAULT_HAIKU_MODEL_NAME: 'm-1',
      ANTHROPIC_DEFAULT_FABLE_MODEL: 'm-1',
      ANTHROPIC_DEFAULT_FABLE_MODEL_NAME: 'm-1',
    })
  })

  it('writes no model variable for a CLI that takes its model from its own config', () => {
    const merged = applyPaths(CONFIG, { profiles: [{ id: 'p1', name: '网关', model: 'm-1' }] }, CODEX)
    expect(merged.env).toEqual({ TOKEN: 'x' })
  })

  it('ignores a CLI path for an adapter that does not take one', () => {
    const merged = applyPaths(CONFIG, { adapter: 'x', cli: 'y' }, undefined)
    expect(merged.command).toBe('x')
    expect(merged.env).toEqual({ TOKEN: 'x' })
  })
})

describe('readPaths', () => {
  it('keeps the fields of a known agent', () => {
    expect(readPaths({ claude: { adapter: 'a', cli: 'c' } }, ['claude'])).toEqual({
      ok: true,
      paths: { claude: { adapter: 'a', cli: 'c' } },
    })
  })

  it('keeps the profiles of a known agent, dropping values it will not store', () => {
    expect(
      readPaths(
        {
          claude: {
            profiles: [{ id: 'p1', name: '网关', baseUrl: 'https://example.test', apiKey: 'sk-1', model: 'm-1' }],
            activeProfile: 'p1',
          },
        },
        ['claude'],
      ),
    ).toEqual({
      ok: true,
      paths: {
        claude: {
          profiles: [{ id: 'p1', name: '网关', baseUrl: 'https://example.test', apiKey: 'sk-1', model: 'm-1' }],
          activeProfile: 'p1',
        },
      },
    })
    expect(
      readPaths({ claude: { profiles: [{ id: 'p1', name: 'x', baseUrl: 5, apiKey: 'a\nb' }] } }, ['claude']),
    ).toEqual({
      ok: true,
      paths: { claude: { profiles: [{ id: 'p1', name: 'x' }], activeProfile: 'p1' } },
    })
  })

  it('drops empty fields, so an emptied input means the default', () => {
    expect(readPaths({ claude: { adapter: '', cli: '   ' } }, ['claude'])).toEqual({ ok: true, paths: { claude: {} } })
  })

  it('refuses an unknown CLI and a body that is not a mapping', () => {
    expect(readPaths({ nope: {} }, ['claude'])).toEqual({ ok: false, error: '未知的 CLI：nope' })
    expect(readPaths(undefined, ['claude']).ok).toBe(false)
  })

  it('refuses a value that is not a usable path', () => {
    const long = 'x'.repeat(2_000)
    expect(readPaths({ claude: { adapter: 5 } }, ['claude'])).toEqual({ ok: true, paths: { claude: {} } })
    expect(readPaths({ claude: { adapter: long } }, ['claude'])).toEqual({ ok: true, paths: { claude: {} } })
    expect(readPaths({ claude: { adapter: 'a\nb' } }, ['claude'])).toEqual({ ok: true, paths: { claude: {} } })
  })
})

describe('AgentPathStore', () => {
  it('writes and reads the paths back', () => {
    const file = join(scratch, 'nested', 'agents.json')
    const store = new AgentPathStore(file)
    store.load()
    expect(store.all()).toEqual({})
    store.save({
      claude: {
        adapter: '/opt/claude-agent-acp',
        profiles: [{ id: 'p1', name: '网关', baseUrl: 'https://example.test', apiKey: 'sk-1' }],
        activeProfile: 'p1',
      },
    })
    const reopened = new AgentPathStore(file)
    reopened.load()
    expect(reopened.get('claude')).toEqual({
      adapter: '/opt/claude-agent-acp',
      profiles: [{ id: 'p1', name: '网关', baseUrl: 'https://example.test', apiKey: 'sk-1' }],
      activeProfile: 'p1',
    })
    expect(reopened.get('codex')).toBeUndefined()
  })

  it('turns an older single endpoint into the first profile', () => {
    const file = join(scratch, 'legacy.json')
    writeFileSync(file, JSON.stringify({ claude: { source: { baseUrl: 'https://old.test', apiKey: 'sk-old' } } }))
    const store = new AgentPathStore(file)
    store.load()
    expect(store.get('claude')).toEqual({
      profiles: [{ id: 'legacy', name: '当前配置', baseUrl: 'https://old.test', apiKey: 'sk-old' }],
      activeProfile: 'legacy',
    })
  })

  it('starts from the defaults when the file is missing or unreadable', () => {
    const missing = new AgentPathStore(join(scratch, 'missing.json'))
    missing.load()
    expect(missing.all()).toEqual({})
    const broken = join(scratch, 'broken.json')
    writeFileSync(broken, 'not json')
    const store = new AgentPathStore(broken)
    store.load()
    expect(store.all()).toEqual({})
  })

  it('keeps one agent when setting it', () => {
    const store = new AgentPathStore(join(scratch, 'agents.json'))
    store.save({ codex: { cli: '/opt/codex' } })
    store.set('claude', { adapter: '/opt/claude-agent-acp' })
    expect(store.all()).toEqual({
      codex: { cli: '/opt/codex' },
      claude: { adapter: '/opt/claude-agent-acp' },
    })
  })
})

describe('resolveExecutable', () => {
  const env = (path: string): Readonly<Record<string, string>> => ({ PATH: path, PATHEXT: '.EXE;.CMD' })

  it('finds an absolute path', () => {
    const file = join(scratch, 'claude.exe')
    writeFileSync(file, '')
    expect(resolveExecutable(file, env(''), 'win32')).toBe(file)
    expect(resolveExecutable(join(scratch, 'nope.exe'), env(''), 'win32')).toBeUndefined()
  })

  it('looks a bare name up on PATH, trying the platform extensions', () => {
    const dir = join(scratch, 'bin')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'codex.cmd'), '')
    expect(resolveExecutable('codex', env(dir), 'win32')).toBe(join(dir, 'codex.cmd'))
    expect(resolveExecutable('codex', env(scratch), 'win32')).toBeUndefined()
  })

  it('takes a name as it is on other platforms', () => {
    const dir = join(scratch, 'bin')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'codex'), '')
    expect(resolveExecutable('codex', env(dir), 'linux')).toBe(join(dir, 'codex'))
  })

  it('has nothing for an empty command', () => {
    expect(resolveExecutable('   ', env(scratch), 'linux')).toBeUndefined()
  })
})

describe('bundledCliPath', () => {
  const platform = process.platform
  const arch = 'x64'
  const probeOf = (): CliProbe => ({
    platform,
    arch,
    env: { PATH: join(scratch, 'bin'), PATHEXT: '.EXE;.CMD' },
  })

  function put(...files: readonly string[]): void {
    for (const file of files) {
      const path = join(scratch, file)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, '')
    }
  }

  /** An npm-style adapter: a `.cmd` shim on Windows, the script itself elsewhere. */
  function adapterCommand(): string {
    put('pkg/package.json', 'pkg/dist/index.js')
    if (platform !== 'win32') return join(scratch, 'pkg/dist/index.js')
    // The shim names its interpreter the way npm does, and the interpreter is on PATH.
    put('bin/node.exe')
    const shim = join(scratch, 'pkg', 'adapter.cmd')
    writeFileSync(shim, 'node  "%~dp0\\dist\\index.js" %*')
    return shim
  }

  it('finds the Claude CLI the adapter ships', () => {
    const adapter = adapterCommand()
    const file = platform === 'win32' ? 'claude.exe' : 'claude'
    const bundled = join(scratch, 'pkg/node_modules/@anthropic-ai', `claude-agent-sdk-${platform}-${arch}`, file)
    put(`pkg/node_modules/@anthropic-ai/claude-agent-sdk-${platform}-${arch}/${file}`)
    expect(bundledCliPath(adapter, CLAUDE, probeOf())).toBe(bundled)
  })

  it('finds the codex launcher the adapter resolves', () => {
    const adapter = adapterCommand()
    put('pkg/node_modules/@openai/codex/bin/codex.js')
    expect(bundledCliPath(adapter, CODEX, probeOf())).toBe(join(scratch, 'pkg/node_modules/@openai/codex/bin/codex.js'))
  })

  it('finds a dependency hoisted out of the adapter package', () => {
    const adapter = adapterCommand()
    put('node_modules/@openai/codex/bin/codex.js')
    expect(bundledCliPath(adapter, CODEX, probeOf())).toBe(join(scratch, 'node_modules/@openai/codex/bin/codex.js'))
  })

  it('has nothing for an adapter it knows no CLI for, or one that cannot be found', () => {
    const adapter = adapterCommand()
    expect(bundledCliPath(adapter, CUSTOM, probeOf())).toBeUndefined()
    expect(bundledCliPath(join(scratch, 'nope-adapter'), CODEX, probeOf())).toBeUndefined()
  })

  it('has nothing when the bundle is not where it should be', () => {
    const adapter = adapterCommand()
    expect(bundledCliPath(adapter, CODEX, probeOf())).toBeUndefined()
  })

  it('stops at something that is not a script at all', () => {
    put('native/package.json')
    const native = join(scratch, 'native', 'codex-acp.exe')
    writeFileSync(native, '')
    expect(bundledCliPath(native, CODEX, probeOf())).toBeUndefined()
  })
})
