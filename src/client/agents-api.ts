/**
 * The browser side of the settings page's CLI paths tab: what each agent would start with, the
 * user's edits to those paths, and an install of a known adapter. This is configuration, not a
 * session's state, so every call goes to the plugin's agents route and the answer is read back.
 * @module dsh-cli-workbench/client/agents-api
 */

import { AGENT_ROUTE_PREFIX } from '../constants.ts'

/** Where one install has got to. */
interface AgentInstallStatus {
  readonly state: 'idle' | 'running' | 'done' | 'error'
  readonly adapter?: string
  readonly output?: string
  readonly error?: string
}

/** The ACP adapter a new process would run. */
interface AgentAdapterView {
  readonly value: string
  /** The command the profile configures, which an empty field falls back to. */
  readonly fallback: string
  /** Set when the system can find that command. */
  readonly resolved?: string
}

/** The CLI an adapter is pointed at, for adapters whose variable is known. */
interface AgentCliView {
  readonly label: string
  readonly env: string
  readonly value: string
  /** Where a value the user set was found. */
  readonly resolved?: string
  /** Where the adapter's own CLI lives, when nothing was set and it ships one. */
  readonly detected?: string
}

/** One saved endpoint, as the route describes it. */
interface AgentProfileView {
  readonly id: string
  readonly name: string
  readonly baseUrl: string
  readonly apiKey: string
  /** Empty for a CLI that takes its model from its own config file. */
  readonly model: string
}

/** The variables a start writes the active endpoint into. */
interface SourceEnvView {
  readonly baseUrl: string
  readonly apiKey: string
  readonly model?: string
}

/** One agent, as the route describes it. */
export interface AgentView {
  readonly id: string
  readonly name: string
  readonly adapter: AgentAdapterView
  readonly cli?: AgentCliView
  /** Saved endpoints, and which one a start uses. */
  readonly profiles?: readonly AgentProfileView[]
  readonly activeProfile?: string
  readonly sourceEnv?: SourceEnvView
  /** env when a start passes the profile in its environment, codex when it edits a file. */
  readonly config?: 'env' | 'codex'
  /** The file a codex profile is written into. */
  readonly configFile?: string
  /** npm package of the adapter, when this page can install it. */
  readonly package?: string
  readonly install: AgentInstallStatus
}

/** One saved endpoint, as it is sent back. */
export interface AgentProfilePaths {
  readonly id: string
  readonly name: string
  readonly baseUrl?: string
  readonly apiKey?: string
  readonly model?: string
}

/** One agent's stored changes. */
interface AgentPaths {
  readonly adapter?: string
  readonly cli?: string
  readonly profiles?: readonly AgentProfilePaths[]
  readonly activeProfile?: string
}

/** Those changes, by agent id. */
export type AgentPathsById = Readonly<Record<string, AgentPaths>>

/** Posts JSON to a plugin route; `window.fetch` needs its receiver, so callers wrap it. */
export type Call = (input: string, init: RequestInit) => Promise<Response>

/** What one connectivity probe reported. */
export interface ConnectivityResult {
  readonly state: 'ok' | 'auth' | 'reachable' | 'unreachable'
  readonly message: string
  readonly status?: number
}

/** What the settings page calls. */
export interface AgentsApi {
  read(): Promise<readonly AgentView[]>
  save(paths: AgentPathsById): Promise<readonly AgentView[]>
  install(id: string): Promise<AgentInstallStatus>
  /** Ask a gateway whether it answers; the route reports its own failures as a result. */
  test(baseUrl: string, apiKey?: string): Promise<ConnectivityResult>
}

const UNKNOWN_ERROR = '读取 CLI 路径设置失败'
const SAVE_ERROR = '保存 CLI 路径设置失败'
const INSTALL_ERROR = '下载适配器失败'
const TEST_ERROR = '测试连接失败'
const BAD_REPLY = 'CLI 路径接口返回了无法识别的结果'

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isText = (value: unknown): value is string => typeof value === 'string'

function statusOf(value: unknown): AgentInstallStatus {
  if (!isObject(value)) return { state: 'idle' }
  const state = value.state
  if (state !== 'idle' && state !== 'running' && state !== 'done' && state !== 'error') return { state: 'idle' }
  return {
    state,
    ...(isText(value.adapter) ? { adapter: value.adapter } : {}),
    ...(isText(value.output) ? { output: value.output } : {}),
    ...(isText(value.error) ? { error: value.error } : {}),
  }
}

function adapterOf(value: unknown): AgentAdapterView | undefined {
  if (!isObject(value) || !isText(value.value) || !isText(value.fallback)) return undefined
  return {
    value: value.value,
    fallback: value.fallback,
    ...(isText(value.resolved) ? { resolved: value.resolved } : {}),
  }
}

function cliOf(value: unknown): AgentCliView | undefined {
  if (!isObject(value) || !isText(value.label) || !isText(value.env) || !isText(value.value)) return undefined
  return {
    label: value.label,
    env: value.env,
    value: value.value,
    ...(isText(value.resolved) ? { resolved: value.resolved } : {}),
    ...(isText(value.detected) ? { detected: value.detected } : {}),
  }
}

function profileOf(value: unknown): AgentProfileView | undefined {
  if (!isObject(value) || !isText(value.id) || !isText(value.name)) return undefined
  return {
    id: value.id,
    name: value.name,
    baseUrl: isText(value.baseUrl) ? value.baseUrl : '',
    apiKey: isText(value.apiKey) ? value.apiKey : '',
    model: isText(value.model) ? value.model : '',
  }
}

function sourceEnvOf(value: unknown): SourceEnvView | undefined {
  if (!isObject(value) || !isText(value.baseUrl) || !isText(value.apiKey)) return undefined
  return {
    baseUrl: value.baseUrl,
    apiKey: value.apiKey,
    ...(isText(value.model) ? { model: value.model } : {}),
  }
}

function viewOf(value: unknown): AgentView | undefined {
  if (!isObject(value) || !isText(value.id) || !isText(value.name)) return undefined
  const adapter = adapterOf(value.adapter)
  if (adapter === undefined) return undefined
  const cli = cliOf(value.cli)
  const sourceEnv = sourceEnvOf(value.sourceEnv)
  const profiles = Array.isArray(value.profiles)
    ? value.profiles.flatMap((entry: unknown) => {
        const profile = profileOf(entry)
        return profile === undefined ? [] : [profile]
      })
    : undefined
  return {
    id: value.id,
    name: value.name,
    adapter,
    ...(cli === undefined ? {} : { cli }),
    ...(profiles === undefined ? {} : { profiles }),
    ...(isText(value.activeProfile) ? { activeProfile: value.activeProfile } : {}),
    ...(sourceEnv === undefined ? {} : { sourceEnv }),
    ...(value.config === 'env' || value.config === 'codex' ? { config: value.config } : {}),
    ...(isText(value.configFile) ? { configFile: value.configFile } : {}),
    ...(isText(value.package) ? { package: value.package } : {}),
    install: statusOf(value.install),
  }
}

function connectivityOf(value: unknown): ConnectivityResult {
  if (!isObject(value) || !isText(value.message)) throw new Error(BAD_REPLY)
  const state = value.state
  if (state !== 'ok' && state !== 'auth' && state !== 'reachable' && state !== 'unreachable') throw new Error(BAD_REPLY)
  return {
    state,
    message: value.message,
    ...(typeof value.status === 'number' ? { status: value.status } : {}),
  }
}

/** Read a route answer that carries the agent list. */
function viewsOf(body: unknown, fallbackError: string): readonly AgentView[] {
  if (!isObject(body)) throw new Error(BAD_REPLY)
  if (body.success !== true) throw new Error(isText(body.error) ? body.error : fallbackError)
  const data = isObject(body.data) ? body.data : {}
  if (!Array.isArray(data.agents)) throw new Error(BAD_REPLY)
  return data.agents.flatMap((entry: unknown) => {
    const view = viewOf(entry)
    return view === undefined ? [] : [view]
  })
}

/**
 * @param call - the fetch to use, already bound to `window`.
 * @returns the settings page's three calls.
 */
/** Send one request to the plugin's route and read its JSON answer. */
async function requestJson(call: Call, input: string, init: RequestInit, error: string): Promise<unknown> {
  const response = await call(input, init)
  if (!response.ok) throw new Error(`${error}（HTTP ${response.status}）`)
  return response.json()
}

/** Ask the route whether one gateway answers. */
async function testGateway(call: Call, baseUrl: string, apiKey: string | undefined): Promise<ConnectivityResult> {
  const body = await requestJson(
    call,
    `${AGENT_ROUTE_PREFIX}/test`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ baseUrl, ...(apiKey === undefined || apiKey === '' ? {} : { apiKey }) }),
    },
    TEST_ERROR,
  )
  if (!isObject(body)) throw new Error(BAD_REPLY)
  if (body.success !== true) throw new Error(isText(body.error) ? body.error : TEST_ERROR)
  const data = isObject(body.data) ? body.data : {}
  return connectivityOf(data.result)
}

/** Start one adapter install and read its state back. */
async function installAdapter(call: Call, id: string): Promise<AgentInstallStatus> {
  const body = await requestJson(
    call,
    `${AGENT_ROUTE_PREFIX}/install`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id }),
    },
    INSTALL_ERROR,
  )
  if (!isObject(body)) throw new Error(BAD_REPLY)
  if (body.success !== true) throw new Error(isText(body.error) ? body.error : INSTALL_ERROR)
  const data = isObject(body.data) ? body.data : {}
  return statusOf(data.install)
}

/**
 * @param call - the fetch to use, already bound to `window`.
 * @returns the settings page's four calls.
 */
export function createAgentsApi(call: Call): AgentsApi {
  const request = (input: string, init: RequestInit, error: string): Promise<unknown> =>
    requestJson(call, input, init, error)
  return {
    read: async () => viewsOf(await request(AGENT_ROUTE_PREFIX, { method: 'GET' }, UNKNOWN_ERROR), UNKNOWN_ERROR),
    save: async (paths) =>
      viewsOf(
        await request(
          AGENT_ROUTE_PREFIX,
          {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ paths }),
          },
          SAVE_ERROR,
        ),
        SAVE_ERROR,
      ),
    test: (baseUrl, apiKey) => testGateway(call, baseUrl, apiKey),
    install: (id) => installAdapter(call, id),
  }
}
