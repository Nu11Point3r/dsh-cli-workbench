/**
 * Which ACP adapter and which underlying CLI each agent runs, as the settings page can edit
 * them. The profile's `cordis.patch.yml` stays the default: this module only records what the
 * user changed, and a change applies to the next CLI process started, never to a live one.
 * @module dsh-cli-workbench/agent-settings
 */

import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join, posix, win32 } from 'node:path'
import type { CliAgentConfig } from './session-registry.ts'
import { resolveWindowsCommand } from './windows-command.ts'
import type { FileProbe } from './windows-command.ts'

/** One endpoint and credential a CLI can be pointed at, like a cc-switch profile. */
interface AgentProfile {
  readonly id: string
  readonly name: string
  /** Gateway base URL, e.g. an Anthropic-compatible proxy; empty keeps the vendor's own. */
  readonly baseUrl?: string
  /** The key for that endpoint, as the CLI's own variable expects it. */
  readonly apiKey?: string
  /** The model id the CLI starts on, where the CLI takes one from its environment. */
  readonly model?: string
}

/** What the settings page can change for one CLI. */
export interface AgentPaths {
  /** ACP adapter: a path or a name looked up on PATH; empty means the configured default. */
  readonly adapter?: string
  /** The CLI the adapter should drive, through the adapter's own variable. */
  readonly cli?: string
  /** Saved endpoints this CLI can be pointed at; one of them is active. */
  readonly profiles?: readonly AgentProfile[]
  /** The profile a start uses; unset falls back to the first one. */
  readonly activeProfile?: string
}

/** Those changes, by configured agent id. */
export type AgentPathsById = Readonly<Record<string, AgentPaths>>

/** What one known adapter needs to be installed and pointed at its CLI. */
export interface AdapterProfile {
  /** npm package that ships the adapter. */
  readonly package: string
  /** The command name that package installs. */
  readonly bin: string
  /** The variable the adapter reads for the CLI executable it should run. */
  readonly cliEnv: string
  /** What the settings page calls that CLI. */
  readonly cliLabel: string
  /** The CLI the adapter ships and runs when the user points it at nothing else. */
  readonly bundled?: BundledCli
  /** How a profile reaches the CLI: its environment, or the config file it reads. */
  readonly config: 'env' | 'codex'
  /** The variables that CLI reads for its endpoint, credential and starting model. */
  readonly sourceEnv: {
    readonly baseUrl: string
    readonly apiKey: string
    /** Absent when the CLI takes its model from its own config file instead. */
    readonly model?: string
  }
}

/** A CLI that ships next to its adapter, as a package and a file inside it. */
interface BundledCli {
  /** Package name; `{platform}` and `{arch}` are filled in for this machine. */
  readonly package: string
  /** File inside that package, with the same placeholders. */
  readonly file: string
  /** Whether Windows spells the file with `.exe`. */
  readonly executable?: boolean
}

/**
 * Adapters whose package and CLI variable are known. Any other configured agent still gets an
 * adapter field; there is just nothing to install or to point at a CLI for it.
 */
export const ADAPTER_PROFILES: Readonly<Record<string, AdapterProfile>> = {
  claude: {
    package: '@agentclientprotocol/claude-agent-acp',
    bin: 'claude-agent-acp',
    cliEnv: 'CLAUDE_CODE_EXECUTABLE',
    cliLabel: 'Claude Code',
    // The Agent SDK keeps the Claude CLI in a per-platform package beside itself.
    bundled: { package: '@anthropic-ai/claude-agent-sdk-{platform}-{arch}', file: 'claude', executable: true },
    config: 'env',
    sourceEnv: { baseUrl: 'ANTHROPIC_BASE_URL', apiKey: 'ANTHROPIC_AUTH_TOKEN', model: 'ANTHROPIC_MODEL' },
  },
  codex: {
    package: '@agentclientprotocol/codex-acp',
    bin: 'codex-acp',
    cliEnv: 'CODEX_PATH',
    cliLabel: 'Codex CLI',
    // codex-acp resolves this launcher, which then starts the platform binary in its vendor dir.
    bundled: { package: '@openai/codex', file: 'bin/codex.js' },
    // Codex takes its endpoint, credential and model from config.toml, not from the environment.
    config: 'codex',
    sourceEnv: { baseUrl: 'OPENAI_BASE_URL', apiKey: 'OPENAI_API_KEY' },
  },
}

/** No machine has a executable path longer than this, and a longer one is not a path. */
const MAX_PATH_LENGTH = 1024
/** An endpoint URL is short; a key can be long; a model id is a name. */
const MAX_URL_LENGTH = 2048
const MAX_KEY_LENGTH = 8192
const MAX_MODEL_LENGTH = 256
/** Names and ids are what the settings page keeps stable. */
const MAX_ID_LENGTH = 64
const MAX_NAME_LENGTH = 128
/** More saved endpoints than this is a list nobody switches through. */
const MAX_PROFILES = 50
const CONTROL_CHARS = /\p{Cc}/u
/** What Windows falls back to when PATHEXT is unset. */
const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD'

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** @returns the trimmed value, or undefined for anything this plugin will not store. */
function textValue(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (text.length === 0 || text.length > max || CONTROL_CHARS.test(text)) return undefined
  return text
}

/** @returns the trimmed value, or undefined for anything that is not a path this plugin takes. */
function pathValue(value: unknown): string | undefined {
  return textValue(value, MAX_PATH_LENGTH)
}

/** Read the model source a caller sent, keeping only the fields this plugin understands. */
function profileOf(value: unknown): AgentProfile | undefined {
  if (!isObject(value)) return undefined
  const id = textValue(value.id, MAX_ID_LENGTH)
  const name = textValue(value.name, MAX_NAME_LENGTH)
  if (id === undefined || name === undefined) return undefined
  const baseUrl = textValue(value.baseUrl, MAX_URL_LENGTH)
  const apiKey = textValue(value.apiKey, MAX_KEY_LENGTH)
  const model = textValue(value.model, MAX_MODEL_LENGTH)
  return {
    id,
    name,
    ...(baseUrl === undefined ? {} : { baseUrl }),
    ...(apiKey === undefined ? {} : { apiKey }),
    ...(model === undefined ? {} : { model }),
  }
}

function profilesOf(value: unknown): readonly AgentProfile[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, MAX_PROFILES).flatMap((entry) => {
    const profile = profileOf(entry)
    return profile === undefined ? [] : [profile]
  })
}

/** The single endpoint a start used before profiles existed. */
function legacyProfile(value: unknown): AgentProfile | undefined {
  if (!isObject(value)) return undefined
  const baseUrl = textValue(value.baseUrl, MAX_URL_LENGTH)
  const apiKey = textValue(value.apiKey, MAX_KEY_LENGTH)
  const model = textValue(value.model, MAX_MODEL_LENGTH)
  if (baseUrl === undefined && apiKey === undefined && model === undefined) return undefined
  return {
    id: 'legacy',
    name: '当前配置',
    ...(baseUrl === undefined ? {} : { baseUrl }),
    ...(apiKey === undefined ? {} : { apiKey }),
    ...(model === undefined ? {} : { model }),
  }
}

/** Read the endpoint a start uses: the active profile, or the first one. */
function activeProfileOf(paths: AgentPaths | undefined): AgentProfile | undefined {
  const profiles = paths?.profiles ?? []
  return profiles.find((profile) => profile.id === paths?.activeProfile) ?? profiles[0]
}

/** The variables that make every Claude Code tier run the one model a profile names. */
function claudeModelEnv(model: string): Record<string, string> {
  const env: Record<string, string> = { ANTHROPIC_MODEL: model, CLAUDE_CODE_SUBAGENT_MODEL: model }
  for (const tier of ['SONNET', 'OPUS', 'HAIKU', 'FABLE']) {
    env[`ANTHROPIC_DEFAULT_${tier}_MODEL`] = model
    env[`ANTHROPIC_DEFAULT_${tier}_MODEL_NAME`] = model
  }
  return env
}

/** The variables a start writes for the active profile's endpoint and model. */
function profileEnvOf(paths: AgentPaths | undefined, profile: AdapterProfile | undefined): Record<string, string> {
  const env: Record<string, string> = {}
  if (profile?.config === 'codex') return env
  const chosen = activeProfileOf(paths)
  if (profile === undefined || chosen === undefined) return env
  const { baseUrl, apiKey, model } = chosen
  if (baseUrl !== undefined && baseUrl.trim() !== '') env[profile.sourceEnv.baseUrl] = baseUrl.trim()
  if (apiKey !== undefined && apiKey.trim() !== '') env[profile.sourceEnv.apiKey] = apiKey.trim()
  if (model !== undefined && model.trim() !== '') {
    const modelEnv = profile.sourceEnv.model
    if (modelEnv !== undefined) env[modelEnv] = model.trim()
    Object.assign(env, claudeModelEnv(model.trim()))
  }
  return env
}

/** The profile a start would use, exported for the codex config writer. */
export { activeProfileOf }

/**
 * Merge what the user set over the configured agent.
 * @param config - the agent as the profile configures it.
 * @param paths - the user's changes for it, if any.
 * @param profile - what is known about its adapter, when it is a known one.
 * @returns the agent a new process should start; the same object when nothing was changed.
 */
export function applyPaths(
  config: CliAgentConfig,
  paths: AgentPaths | undefined,
  profile: AdapterProfile | undefined,
): CliAgentConfig {
  const adapter = paths?.adapter?.trim() ?? ''
  const cli = paths?.cli?.trim() ?? ''
  const cliEnv = profile !== undefined && cli !== '' ? { [profile.cliEnv]: cli } : {}
  const env = { ...config.env, ...cliEnv, ...profileEnvOf(paths, profile) }
  const command = adapter === '' ? config.command : adapter
  const changed = command !== config.command || JSON.stringify(env) !== JSON.stringify(config.env)
  return changed ? { ...config, command, env } : config
}

/** Read one stored entry, keeping only the fields this module understands. */
function storedPaths(value: unknown): AgentPaths {
  if (!isObject(value)) return {}
  const adapter = pathValue(value.adapter)
  const cli = pathValue(value.cli)
  const profiles = profilesOf(value.profiles)
  // A start used one implicit endpoint before profiles existed; it becomes the first profile.
  const legacy = profiles.length === 0 ? legacyProfile(value.source) : undefined
  const list = legacy === undefined ? profiles : [legacy]
  const activeProfile = list.length === 0 ? undefined : (textValue(value.activeProfile, MAX_ID_LENGTH) ?? list[0]?.id)
  return {
    ...(adapter === undefined ? {} : { adapter }),
    ...(cli === undefined ? {} : { cli }),
    ...(list.length === 0 ? {} : { profiles: list }),
    ...(activeProfile === undefined ? {} : { activeProfile }),
  }
}

function stored(value: unknown): AgentPathsById {
  if (!isObject(value)) return {}
  const entries = Object.entries(value).flatMap(([id, entry]) => {
    const paths = storedPaths(entry)
    return Object.keys(paths).length === 0 ? [] : [[id, paths] as const]
  })
  return Object.fromEntries(entries)
}

/**
 * Read an edit the settings page posted.
 * @param value - the request body's `paths` field.
 * @param known - the configured agent ids.
 * @returns the paths to store, or the reason the body was refused.
 */
export function readPaths(
  value: unknown,
  known: readonly string[],
): { readonly ok: true; readonly paths: AgentPathsById } | { readonly ok: false; readonly error: string } {
  if (!isObject(value)) return { ok: false, error: '请求缺少 CLI 路径配置' }
  const ids = Object.keys(value)
  const unknown = ids.filter((id) => !known.includes(id))
  if (unknown.length > 0) return { ok: false, error: `未知的 CLI：${unknown.join(', ')}` }
  const entries = ids.map((id) => {
    const entry = value[id]
    return [id, isObject(entry) ? storedPaths(entry) : {}] as const
  })
  return { ok: true, paths: Object.fromEntries(entries) }
}

/** The user's changes, read from and written to a file the plugin owns. */
export class AgentPathStore {
  private paths: AgentPathsById = {}

  constructor(private readonly file: string) {}

  /** Read the stored changes; a missing or unreadable file simply means the defaults. */
  load(): void {
    try {
      this.paths = stored(JSON.parse(readFileSync(this.file, 'utf8')) as unknown)
    } catch {
      // First run, or a hand-edited file: the configured defaults are what a start uses.
    }
  }

  /** @returns every stored change. */
  all(): AgentPathsById {
    return this.paths
  }

  /** @returns one agent's changes, if it has any. */
  get(id: string): AgentPaths | undefined {
    return this.paths[id]
  }

  /** Replace every agent's changes and persist them. */
  save(paths: AgentPathsById): void {
    this.paths = paths
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, `${JSON.stringify(paths, null, 2)}\n`)
  }

  /** @returns the same file with one agent's paths set, then stored. */
  set(id: string, paths: AgentPaths): void {
    this.save({ ...this.paths, [id]: paths })
  }
}

/** How a name is spelled on the platform's path lookups. */
function candidatesFor(
  name: string,
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
): readonly string[] {
  if (platform !== 'win32') return [name]
  const exts = (env.PATHEXT ?? DEFAULT_PATHEXT)
    .split(';')
    .map((ext) => ext.trim().toLowerCase())
    .filter((ext) => ext.startsWith('.'))
  const already = exts.some((ext) => name.toLowerCase().endsWith(ext))
  return already ? [name] : exts.map((ext) => `${name}${ext}`)
}

const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false

/**
 * Find the file a command names, the way a shell would.
 * @param command - a path, or a name to look up on PATH.
 * @param env - the environment, for PATH and PATHEXT.
 * @param platform - the current platform.
 * @returns the file's path, or undefined when nothing matches.
 */
export function resolveExecutable(
  command: string,
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
): string | undefined {
  const name = command.trim()
  if (name === '') return undefined
  const named = isAbsolute(name) || name.includes('/') || name.includes('\\')
  if (named) return candidatesFor(name, env, platform).find(isFile)
  const dirs = (env.PATH ?? '').split(delimiter).filter((dir) => dir !== '')
  const candidates = candidatesFor(name, env, platform)
  for (const dir of dirs) {
    const found = candidates.map((candidate) => join(dir, candidate)).find(isFile)
    if (found !== undefined) return found
  }
  return undefined
}

/** What finding an adapter's bundled CLI needs to know about the machine. */
export interface CliProbe {
  readonly platform: NodeJS.Platform
  readonly arch: string
  readonly env: Readonly<Record<string, string | undefined>>
}

type PathApi = typeof posix

const WIN32 = 'win32'

/** The path rules the run would use, which is what the adapter's own script was resolved with. */
const pathApi = (platform: NodeJS.Platform): PathApi => (platform === WIN32 ? win32 : posix)

const diskFiles: FileProbe = {
  isFile: (path) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false,
  read: (path) => {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      // A shim that cannot be read is one a start would fail on, not a detection problem.
      return undefined
    }
  },
}

/** The script an adapter's command really starts, when that is a script at all. */
function adapterScript(resolved: string, probe: CliProbe, files: FileProbe): string | undefined {
  if (probe.platform !== WIN32) {
    try {
      return realpathSync(resolved)
    } catch {
      // A command that does not exist was already a problem the start would report.
      return undefined
    }
  }
  const { argv } = resolveWindowsCommand(
    { argv: [resolved], env: {} },
    { path: probe.env.PATH, pathExt: probe.env.PATHEXT, files },
  )
  return argv.length > 1 ? argv[1] : undefined
}

interface PackageLookup {
  readonly files: FileProbe
  readonly path: PathApi
}

/** The package an adapter's script belongs to: the nearest directory with a `package.json`. */
function packageDir(script: string, lookup: PackageLookup): string | undefined {
  let dir = lookup.path.dirname(script)
  for (let level = 0; level < 4; level += 1) {
    if (lookup.files.isFile(lookup.path.join(dir, 'package.json'))) return dir
    const parent = lookup.path.dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
  return undefined
}

/** A file inside a package, found the way Node resolves one: this package first, then upwards. */
function findInPackage(dir: string, name: string, file: string, lookup: PackageLookup): string | undefined {
  const parts = [...name.split('/'), ...file.split('/')]
  let current = dir
  for (let level = 0; level < 5; level += 1) {
    const candidate = lookup.path.join(current, 'node_modules', ...parts)
    if (lookup.files.isFile(candidate)) return candidate
    const parent = lookup.path.dirname(current)
    if (parent === current) return undefined
    current = parent
  }
  return undefined
}

const fill = (text: string, probe: CliProbe): string =>
  text.replaceAll('{platform}', probe.platform).replaceAll('{arch}', probe.arch)

/**
 * Find the CLI an adapter ships, so the settings page can show what a start would actually run.
 * @param adapterCommand - the adapter as it is configured or was chosen.
 * @param profile - what is known about that adapter.
 * @param probe - the platform, architecture and environment to look with.
 * @param files - the file system to read; the real one unless a test says otherwise.
 * @returns the bundled CLI's path, or undefined when the adapter has none this plugin knows.
 */
export function bundledCliPath(
  adapterCommand: string,
  profile: AdapterProfile,
  probe: CliProbe,
  files: FileProbe = diskFiles,
): string | undefined {
  const bundled = profile.bundled
  if (bundled === undefined) return undefined
  const resolved = resolveExecutable(adapterCommand, probe.env, probe.platform)
  if (resolved === undefined) return undefined
  const script = adapterScript(resolved, probe, files)
  if (script === undefined) return undefined
  const lookup: PackageLookup = { files, path: pathApi(probe.platform) }
  const dir = packageDir(script, lookup)
  if (dir === undefined) return undefined
  const name = fill(bundled.package, probe)
  const file = fill(bundled.file, probe)
  const suffix = bundled.executable === true && probe.platform === WIN32 && !file.endsWith('.exe') ? '.exe' : ''
  return findInPackage(dir, name, `${file}${suffix}`, lookup)
}
