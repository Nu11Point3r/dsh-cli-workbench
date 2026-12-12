import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdapterProfile } from '../src/agent-settings.ts'
import { AdapterInstaller, runProcess } from '../src/agent-install.ts'
import type { CliCommand } from '../src/windows-command.ts'

const PROFILE: AdapterProfile = {
  package: '@agentclientprotocol/claude-agent-acp',
  bin: 'claude-agent-acp',
  cliEnv: 'CLAUDE_CODE_EXECUTABLE',
  cliLabel: 'Claude Code',
  config: 'env',
  sourceEnv: { baseUrl: 'ANTHROPIC_BASE_URL', apiKey: 'ANTHROPIC_AUTH_TOKEN', model: 'ANTHROPIC_MODEL' },
}

let home: string
let npmDir: string

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'cli-workbench-install-'))
  npmDir = mkdtempSync(join(tmpdir(), 'cli-workbench-npm-'))
  writeFileSync(join(npmDir, 'npm.cmd'), '')
})
afterEach(() => {
  rmSync(home, { recursive: true, force: true })
  rmSync(npmDir, { recursive: true, force: true })
})

/** The command the adapter ends up at, given where an install puts it. */
function installedAt(id: string, file = `${PROFILE.bin}.cmd`): string {
  return join(home, 'adapters', id, 'node_modules', '.bin', file)
}

function writeAdapter(id: string): void {
  mkdirSync(join(home, 'adapters', id, 'node_modules', '.bin'), { recursive: true })
  writeFileSync(installedAt(id), '')
}

interface Harness {
  readonly installer: AdapterInstaller
  readonly run: ReturnType<typeof vi.fn>
  readonly installed: readonly { readonly id: string; readonly adapter: string }[]
}

function harness(
  run: (command: CliCommand) => Promise<{ readonly code: number; readonly output: string }>,
  env: Readonly<Record<string, string>> = { PATH: npmDir, PATHEXT: '.CMD' },
): Harness {
  const installed: { id: string; adapter: string }[] = []
  const spy = vi.fn(run)
  const installer = new AdapterInstaller({
    home,
    run: (command) => spy(command),
    env,
    platform: 'win32',
    installed: (id, adapter) => installed.push({ id, adapter }),
  })
  return { installer, run: spy, installed }
}

describe('runProcess', () => {
  it('runs a command and returns what it printed', async () => {
    const result = await runProcess({ argv: [process.execPath, '-e', 'console.log("installed")'], env: {} }, 10_000)
    expect(result.code).toBe(0)
    expect(result.output).toContain('installed')
  })

  it('reports the exit code of a failing command', async () => {
    const result = await runProcess({ argv: [process.execPath, '-e', 'process.exit(3)'], env: {} }, 10_000)
    expect(result.code).toBe(3)
  })

  it('has nothing to run for an empty command', async () => {
    await expect(runProcess({ argv: [], env: {} }, 1_000)).resolves.toEqual({ code: 1, output: '启动命令为空' })
  })
})

describe('AdapterInstaller', () => {
  it('starts at idle', () => {
    expect(harness(() => Promise.resolve({ code: 0, output: '' })).installer.status('claude')).toEqual({
      state: 'idle',
    })
  })

  it('installs the package into the plugin directory and reports the command', async () => {
    const { installer, run, installed } = harness(async () => {
      writeAdapter('claude')
      return { code: 0, output: 'added 1 package' }
    })
    expect(installer.start('claude', PROFILE)).toEqual({ state: 'running' })
    await vi.waitFor(() => expect(installer.status('claude').state).toBe('done'))
    const command = run.mock.calls[0]?.[0] as CliCommand
    expect(command.argv).toEqual([
      join(npmDir, 'npm.cmd'),
      'install',
      '--prefix',
      join(home, 'adapters', 'claude'),
      '--no-save',
      '--no-package-lock',
      '--no-audit',
      '--no-fund',
      `${PROFILE.package}@latest`,
    ])
    expect(installer.status('claude')).toEqual({ state: 'done', adapter: installedAt('claude') })
    expect(installed).toEqual([{ id: 'claude', adapter: installedAt('claude') }])
  })

  it('keeps npm output when the install fails', async () => {
    const { installer, installed } = harness(() => Promise.resolve({ code: 3, output: 'npm said no' }))
    installer.start('claude', PROFILE)
    await vi.waitFor(() => expect(installer.status('claude').state).toBe('error'))
    expect(installer.status('claude')).toMatchObject({ error: 'npm 退出码 3', output: 'npm said no' })
    expect(installed).toEqual([])
  })

  it('says so when npm is not on PATH', () => {
    const { installer, run } = harness(() => Promise.resolve({ code: 0, output: '' }), { PATH: '' })
    expect(installer.start('claude', PROFILE)).toMatchObject({ state: 'error' })
    expect(installer.status('claude').error).toContain('找不到 npm')
    expect(run).not.toHaveBeenCalled()
  })

  it('reports an install that left no command behind', async () => {
    const { installer } = harness(() => Promise.resolve({ code: 0, output: 'done' }))
    installer.start('claude', PROFILE)
    await vi.waitFor(() => expect(installer.status('claude').state).toBe('error'))
    expect(installer.status('claude').error).toContain('没有找到')
  })

  it('does not start a second install while one runs', async () => {
    const pending = Promise.withResolvers<{ readonly code: number; readonly output: string }>()
    const { installer, run } = harness(() => pending.promise)
    installer.start('claude', PROFILE)
    expect(installer.start('claude', PROFILE)).toEqual({ state: 'running' })
    writeAdapter('claude')
    pending.resolve({ code: 0, output: '' })
    await vi.waitFor(() => expect(installer.status('claude').state).toBe('done'))
    expect(run).toHaveBeenCalledTimes(1)
  })
})
