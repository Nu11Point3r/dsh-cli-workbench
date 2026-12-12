/**
 * Installs one ACP adapter into the plugin's own directory when the user asks for it on the
 * settings page. Nothing is downloaded on a start: the package comes from npm only when that
 * button is pressed, and it lands where this plugin owns it, not in a global prefix.
 * @module dsh-cli-workbench/agent-install
 */

import { execFile } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { resolveExecutable } from './agent-settings.ts'
import type { AdapterProfile } from './agent-settings.ts'
import { startOnWindows } from './windows-command.ts'
import type { CliCommand } from './windows-command.ts'

/** Where one install has got to. */
type InstallState = 'idle' | 'running' | 'done' | 'error'

/** What the settings page shows for one agent's install. */
export interface InstallStatus {
  readonly state: InstallState
  /** Where the adapter ended up, once it is installed. */
  readonly adapter?: string
  /** Tail of npm's own output; the only place a failure explains itself. */
  readonly output?: string
  readonly error?: string
}

/** Runs a command and settles with its exit code and output; injected so tests need no npm. */
type RunCommand = (
  command: CliCommand,
  timeoutMs: number,
) => Promise<{ readonly code: number; readonly output: string }>

/** What an install needs from the machine and from the plugin. */
export interface InstallerOptions {
  /** The plugin's own directory; `adapters/` is created under it. */
  readonly home: string
  readonly run: RunCommand
  readonly env: Readonly<Record<string, string | undefined>>
  readonly platform: NodeJS.Platform
  /** Told after a successful install, so the next start uses the new path. */
  readonly installed: (id: string, adapter: string) => void
}

const INSTALL_TIMEOUT_MS = 5 * 60_000
/** npm's output is long; only the tail explains a failure. */
const OUTPUT_TAIL_CHARS = 4_000
const ADAPTERS_DIR = 'adapters'
const NPM = 'npm'
/** npm's own build noise easily passes this; the failing lines are what matter. */
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024

const tail = (text: string): string => (text.length > OUTPUT_TAIL_CHARS ? text.slice(-OUTPUT_TAIL_CHARS) : text)

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** The command that installs one adapter package into `dir`. */
function installCommand(npm: string, dir: string, profile: AdapterProfile): CliCommand {
  return {
    argv: [
      npm,
      'install',
      '--prefix',
      dir,
      '--no-save',
      '--no-package-lock',
      '--no-audit',
      '--no-fund',
      `${profile.package}@latest`,
    ],
    env: {},
  }
}

/** The installed command, as the platform spells it: npm's Windows shims carry `.cmd`. */
function adapterIn(dir: string, profile: AdapterProfile, platform: NodeJS.Platform): string | undefined {
  const bin = join(dir, 'node_modules', '.bin', profile.bin)
  const candidates = platform === 'win32' ? [`${bin}.cmd`, bin] : [bin]
  return candidates.find((candidate) => existsSync(candidate))
}

/**
 * Run one command through a plain child process, resolving a Windows `.cmd` shim first. npm
 * does not need the harness's subprocess service, and this keeps the installer testable.
 * @param command - program and arguments, plus the environment to add.
 * @param timeoutMs - how long it may run before it is killed.
 * @returns its exit code, and both output streams joined.
 */
export function runProcess(
  command: CliCommand,
  timeoutMs: number,
): Promise<{ readonly code: number; readonly output: string }> {
  const { argv, env } = startOnWindows(command, process.platform, process.env)
  const [program, ...args] = argv
  if (program === undefined) return Promise.resolve({ code: 1, output: '启动命令为空' })
  return new Promise((resolve) => {
    execFile(
      program,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: MAX_OUTPUT_BYTES,
        encoding: 'utf8',
        env: { ...process.env, ...env },
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1
        resolve({ code, output: `${stdout}${stderr}`.trim() })
      },
    )
  })
}

/** Tracks one install per agent, so a second press does not start a second npm. */
export class AdapterInstaller {
  private statuses: Readonly<Record<string, InstallStatus>> = {}

  constructor(private readonly options: InstallerOptions) {}

  /** @returns the last known state of one agent's install. */
  status(id: string): InstallStatus {
    return this.statuses[id] ?? { state: 'idle' }
  }

  /**
   * Start installing one agent's adapter, unless that is already running.
   * @param id - the configured agent id.
   * @param profile - what to install and where its command lands.
   * @returns the state to show right away: running, or the reason it cannot start.
   */
  start(id: string, profile: AdapterProfile): InstallStatus {
    const current = this.status(id)
    if (current.state === 'running') return current
    const npm = resolveExecutable(NPM, this.options.env, this.options.platform)
    if (npm === undefined) {
      return this.record(id, {
        state: 'error',
        error: '找不到 npm：请先安装 Node.js（包含 npm），或把适配器装好后在设置里填它的路径。',
      })
    }
    const dir = join(this.options.home, ADAPTERS_DIR, id)
    try {
      mkdirSync(dir, { recursive: true })
    } catch (error: unknown) {
      return this.record(id, { state: 'error', error: `无法创建 ${dir}：${messageOf(error)}` })
    }
    const running: InstallStatus = { state: 'running' }
    this.statuses = { ...this.statuses, [id]: running }
    void this.install(id, profile, npm, dir)
    return running
  }

  private async install(id: string, profile: AdapterProfile, npm: string, dir: string): Promise<void> {
    try {
      const { code, output } = await this.options.run(installCommand(npm, dir, profile), INSTALL_TIMEOUT_MS)
      if (code !== 0) {
        this.record(id, { state: 'error', error: `npm 退出码 ${code}`, output: tail(output) })
        return
      }
      const adapter = adapterIn(dir, profile, this.options.platform)
      if (adapter === undefined) {
        this.record(id, {
          state: 'error',
          error: `安装完成，但没有找到 ${profile.bin}，可以手动在设置里填路径。`,
          output: tail(output),
        })
        return
      }
      this.options.installed(id, adapter)
      this.record(id, { state: 'done', adapter })
    } catch (error: unknown) {
      this.record(id, { state: 'error', error: messageOf(error) })
    }
  }

  private record(id: string, status: InstallStatus): InstallStatus {
    this.statuses = { ...this.statuses, [id]: status }
    return status
  }
}
