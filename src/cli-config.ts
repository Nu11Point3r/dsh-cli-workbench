/**
 * Writes the endpoint a Codex profile names into Codex's own config file, and reads what the
 * CLI's own files already say so the settings page starts from them. Codex takes its model and
 * provider from `config.toml`, not from the environment; Claude Code reads its values from
 * `settings.json`'s `env` block and from the environment.
 * @module dsh-cli-workbench/cli-config
 */

import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The endpoint one profile names, as the writers need it. */
export interface ConfigProfile {
  readonly baseUrl?: string
  readonly apiKey?: string
  readonly model?: string
}

/** The provider table this plugin writes into; the name is what `model_provider` points at. */
const PROVIDER_ID = 'custom'
const BACKUP_SUFFIX = '.bak-cli-workbench'

const TABLE_HEADER = /^\s*\[([^\]]+)\]\s*$/
const KEY_LINE = (key: string): RegExp => new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=`)

const quote = (value: string): string => `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`

interface Update {
  /** The table the key belongs to; undefined means the top of the file. */
  readonly table: string | undefined
  readonly key: string
  readonly value: string
  /** Replace a key that already has a value, or only add one that is missing. */
  readonly overwrite: boolean
}

/** Where one section starts and ends, and where a new key would go in it. */
interface Section {
  readonly start: number
  readonly end: number
}

function sectionOf(lines: readonly string[], table: string | undefined): Section {
  if (table === undefined) {
    const first = lines.findIndex((line) => TABLE_HEADER.test(line))
    return { start: 0, end: first === -1 ? lines.length : first }
  }
  const header = lines.findIndex((line) => {
    const found = TABLE_HEADER.exec(line)
    return found?.[1]?.trim() === table
  })
  if (header === -1) return { start: -1, end: -1 }
  let end = lines.length
  for (let index = header + 1; index < lines.length; index += 1) {
    if (TABLE_HEADER.test(lines[index] ?? '')) {
      end = index
      break
    }
  }
  return { start: header, end }
}

/** Apply one update, appending a missing table at the end of the file. */
function applyUpdate(lines: readonly string[], update: Update): readonly string[] {
  const section = sectionOf(lines, update.table)
  if (section.start === -1) {
    const table = update.table ?? ''
    return [...lines, '', `[${table}]`, `${update.key} = ${update.value}`]
  }
  const existing = lines.findIndex(
    (line, index) => index > section.start && index < section.end && KEY_LINE(update.key).test(line),
  )
  if (existing !== -1) {
    if (!update.overwrite) return lines
    return lines.map((line, index) => (index === existing ? `${update.key} = ${update.value}` : line))
  }
  const insertAt = section.end
  return [...lines.slice(0, insertAt), `${update.key} = ${update.value}`, ...lines.slice(insertAt)]
}

/**
 * Point Codex at one endpoint, keeping everything else the file says.
 * @param file - the config file to edit; created when it does not exist.
 * @param profile - what the profile names; fields it leaves empty are not written.
 */
export function applyCodexConfig(file: string, profile: ConfigProfile): void {
  const original = existsSync(file) ? readFileSync(file, 'utf8') : ''
  let lines: readonly string[] = original.split('\n')
  const updates: readonly Update[] = [
    { table: undefined, key: 'model_provider', value: quote(PROVIDER_ID), overwrite: true },
    ...(profile.model === undefined
      ? []
      : [
          { table: undefined, key: 'model', value: quote(profile.model), overwrite: true },
          { table: undefined, key: 'review_model', value: quote(profile.model), overwrite: true },
        ]),
    { table: `model_providers.${PROVIDER_ID}`, key: 'wire_api', value: quote('responses'), overwrite: false },
    { table: `model_providers.${PROVIDER_ID}`, key: 'requires_openai_auth', value: 'false', overwrite: false },
    ...(profile.baseUrl === undefined
      ? []
      : [{ table: `model_providers.${PROVIDER_ID}`, key: 'base_url', value: quote(profile.baseUrl), overwrite: true }]),
    ...(profile.apiKey === undefined
      ? []
      : [
          {
            table: `model_providers.${PROVIDER_ID}`,
            key: 'experimental_bearer_token',
            value: quote(profile.apiKey),
            overwrite: true,
          },
        ]),
  ]
  for (const update of updates) lines = applyUpdate(lines, update)
  if (existsSync(file)) copyFileSync(file, `${file}${BACKUP_SUFFIX}`)
  writeFileSync(file, lines.join('\n'))
}

/**
 * @param env - the environment, for `CODEX_HOME`.
 * @param home - the user's home directory.
 * @returns the Codex config file this machine uses.
 */
export function codexConfigPath(env: Readonly<Record<string, string | undefined>>, home: string): string {
  const codexHome = env.CODEX_HOME?.trim()
  return codexHome === undefined || codexHome === ''
    ? join(home, '.codex', 'config.toml')
    : join(codexHome, 'config.toml')
}

/**
 * @param env - the environment, for `CLAUDE_CONFIG_DIR`.
 * @param home - the user's home directory.
 * @returns the Claude Code settings file this machine uses.
 */
export function claudeSettingsPath(env: Readonly<Record<string, string | undefined>>, home: string): string {
  const configDir = env.CLAUDE_CONFIG_DIR?.trim()
  return join(configDir === undefined || configDir === '' ? join(home, '.claude') : configDir, 'settings.json')
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** The text a TOML value is, quotes stripped; undefined for an empty value. */
function tomlValue(line: string): string | undefined {
  const at = line.indexOf('=')
  if (at === -1) return undefined
  const raw = line.slice(at + 1).trim()
  const quoted = /^"(.*)"$/.exec(raw) ?? /^'(.*)'$/.exec(raw)
  if (quoted !== null) return quoted[1]
  return raw === '' ? undefined : raw
}

/** Read the keys of one value, or of the top level when `table` is undefined. */
function tomlKeys(lines: readonly string[], table: string | undefined): ReadonlyMap<string, string> {
  const start = table === undefined ? 0 : lines.findIndex((line) => TABLE_HEADER.exec(line)?.[1]?.trim() === table)
  if (start === -1) return new Map()
  const keys = new Map<string, string>()
  for (let index = table === undefined ? 0 : start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (TABLE_HEADER.test(line)) break
    const key = /^\s*([A-Za-z0-9_.-]+)\s*=/.exec(line)?.[1]
    const value = tomlValue(line)
    if (key !== undefined && value !== undefined) keys.set(key, value)
  }
  return keys
}

/**
 * Read the endpoint Codex is pointed at right now.
 * @param file - the `config.toml` it reads.
 * @param env - the environment, for a provider that names its key by variable.
 * @returns the values found; undefined when the file names no endpoint or model.
 */
export function readCodexConfig(
  file: string,
  env: Readonly<Record<string, string | undefined>>,
): ConfigProfile | undefined {
  if (!existsSync(file)) return undefined
  const lines = readFileSync(file, 'utf8').split('\n')
  const top = tomlKeys(lines, undefined)
  const provider = top.get('model_provider') ?? PROVIDER_ID
  const table = tomlKeys(lines, `model_providers.${provider}`)
  const keyVariable = table.get('env_key')
  const apiKey = table.get('experimental_bearer_token') ?? (keyVariable === undefined ? undefined : env[keyVariable])
  const baseUrl = table.get('base_url')
  const model = top.get('model')
  if (baseUrl === undefined && apiKey === undefined && model === undefined) return undefined
  return {
    ...(baseUrl === undefined ? {} : { baseUrl }),
    ...(apiKey === undefined ? {} : { apiKey }),
    ...(model === undefined ? {} : { model }),
  }
}

/**
 * Read the endpoint Claude Code is pointed at right now.
 * @param file - the `settings.json` it reads.
 * @returns the values found; undefined when the file names no endpoint or model.
 */
export function readClaudeConfig(file: string): ConfigProfile | undefined {
  if (!existsSync(file)) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch (_error: unknown) {
    // A settings file the CLI itself would reject has nothing to offer here either.
    return undefined
  }
  const env = isRecord(parsed) && isRecord(parsed.env) ? parsed.env : {}
  const text = (key: string): string | undefined => {
    const value = env[key]
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
  }
  const baseUrl = text('ANTHROPIC_BASE_URL')
  const apiKey = text('ANTHROPIC_AUTH_TOKEN') ?? text('ANTHROPIC_API_KEY')
  const model = text('ANTHROPIC_DEFAULT_SONNET_MODEL') ?? text('ANTHROPIC_MODEL')
  if (baseUrl === undefined && apiKey === undefined && model === undefined) return undefined
  return {
    ...(baseUrl === undefined ? {} : { baseUrl }),
    ...(apiKey === undefined ? {} : { apiKey }),
    ...(model === undefined ? {} : { model }),
  }
}
