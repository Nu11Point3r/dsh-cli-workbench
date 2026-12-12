/**
 * The settings page's CLI paths route, under `/dsh-cli-workbench/agents`: it shows which ACP
 * adapter and which CLI each agent will run, stores the user's edits, and starts an install of
 * a known adapter into the plugin's own directory. Like the other plugin routes, every request
 * first asks the harness's `connection` for a rejection.
 * @module dsh-cli-workbench/agent-routes
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { AGENT_ROUTE_PREFIX } from './constants.ts'
import { ADAPTER_PROFILES } from './agent-settings.ts'
import type { AgentPathsById, AdapterProfile } from './agent-settings.ts'
import type { ConfigProfile } from './cli-config.ts'
import type { ReachResult } from './connectivity.ts'
import type { AdapterInstaller, InstallStatus } from './agent-install.ts'
import type { CliAgentConfig } from './session-registry.ts'
import { BodyTooLarge, readJson, sendJson } from './http-json.ts'

/** What one configured CLI and the id that names it. */
export interface ConfiguredAgent {
  readonly id: string
  readonly config: CliAgentConfig
}

/** How the bridge finds paths to show the page. */
export interface AgentProbe {
  /** A command's file, or undefined when the system cannot find it. */
  readonly resolve: (command: string) => string | undefined
  /** The config file an agent keeps its endpoint in, when it keeps one. */
  readonly configFile?: (id: string) => string | undefined
  /** What the CLI’s own config file says, for a CLI the settings page has never stored. */
  readonly detected?: (id: string) => ConfigProfile | undefined
  /** The CLI an adapter ships, when the adapter ships one this plugin knows. */
  readonly bundled: (adapter: string, profile: AdapterProfile) => string | undefined
}

/** One saved endpoint, as the settings page lists it. */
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

/** What the settings page draws for one agent. */
export interface AgentView {
  readonly id: string
  readonly name: string
  /** The ACP adapter a new process would run, and the configured default behind it. */
  readonly adapter: {
    readonly value: string
    readonly fallback: string
    /** Set when the system can find that command. */
    readonly resolved?: string
  }
  /** The underlying CLI, for an adapter whose variable is known. */
  readonly cli?: {
    readonly label: string
    readonly env: string
    readonly value: string
    /** Where a value the user set was found. */
    readonly resolved?: string
    /** Where the adapter's own CLI lives, when nothing was set and it ships one. */
    readonly detected?: string
  }
  /** npm package of the adapter, when it can be installed from here. */
  readonly package?: string
  /** The saved endpoints, and which one a start uses. */
  readonly profiles?: readonly AgentProfileView[]
  readonly activeProfile?: string
  readonly sourceEnv?: SourceEnvView
  /** `env` when a start passes the profile in its environment, `codex` when it edits a file. */
  readonly config?: 'env' | 'codex'
  /** The file a `codex` profile is written into. */
  readonly configFile?: string
  readonly install: InstallStatus
}

/** The parts of the harness's `webServer` service this module uses. */
export interface AgentWebServer {
  register(route: {
    kind: 'prefix'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>
  }): () => void
}

/** The parts of the harness's `connection` service this module uses. */
export interface AgentConnection {
  requestRejection(request: { readonly headers: IncomingMessage['headers'] }): 401 | 403 | undefined
}

/** What the route reads from the bridge. */
export interface AgentRoutes {
  /** Every configured agent as the settings page sees it. */
  views(): readonly AgentView[]
  /** Store the paths the page posted, or say why they were refused. */
  save(paths: unknown): { readonly ok: true } | { readonly ok: false; readonly error: string }
  /** Start installing one agent's adapter, or say why that cannot happen. */
  install(
    id: unknown,
  ): { readonly ok: true; readonly status: InstallStatus } | { readonly ok: false; readonly error: string }
  /** Ask a gateway whether it answers; never rejects. */
  test(baseUrl: string, apiKey: string | undefined): Promise<ReachResult>
}

const INSTALL_SUFFIX = '/install'
const TEST_SUFFIX = '/test'
/** A gateway address is a URL; a key is longer, and either may be absent. */
const MAX_URL_CHARS = 2048
const MAX_KEY_CHARS = 8192
/** The id and name a profile read out of the CLI's own file gets. */
const IMPORTED_ID = 'detected'
const IMPORTED_NAME = '当前配置'
const MAX_ID_CHARS = 64

/** The endpoints a start would use: what the user saved, or what the CLI's file says. */
function profilesOfViews(
  paths: AgentPathsById,
  id: string,
  probe: AgentProbe,
): { readonly list: readonly AgentProfileView[]; readonly active: string } {
  const stored = paths[id]?.profiles ?? []
  const imported = stored.length === 0 ? probe.detected?.(id) : undefined
  const list = (
    stored.length > 0 ? stored : imported === undefined ? [] : [{ id: IMPORTED_ID, name: IMPORTED_NAME, ...imported }]
  ).map((entry) => ({
    id: entry.id,
    name: entry.name,
    baseUrl: entry.baseUrl ?? '',
    apiKey: entry.apiKey ?? '',
    model: entry.model ?? '',
  }))
  return { list, active: paths[id]?.activeProfile ?? list[0]?.id ?? '' }
}

/**
 * Build what the settings page shows for one agent.
 * @param agent - the configured CLI.
 * @param paths - its stored overrides, if any.
 * @param install - the install state to show.
 * @param probe - finds the adapter command, the CLI it ships, and the CLI's own config values.
 * @returns the view.
 */
function viewOf(agent: ConfiguredAgent, paths: AgentPathsById, install: InstallStatus, probe: AgentProbe): AgentView {
  const profile: AdapterProfile | undefined = ADAPTER_PROFILES[agent.id]
  const adapter = paths[agent.id]?.adapter?.trim() ?? ''
  const value = adapter === '' ? agent.config.command : adapter
  const cli = paths[agent.id]?.cli?.trim() ?? ''
  const bundled = cli === '' && profile !== undefined ? probe.bundled(value, profile) : undefined
  const endpoints = profilesOfViews(paths, agent.id, probe)
  const configFile = probe.configFile?.(agent.id)
  const base: AgentView = {
    id: agent.id,
    name: agent.config.name,
    adapter: { value, fallback: agent.config.command, ...resolvedOf(probe.resolve(value)) },
    install,
  }
  if (profile === undefined) return base
  return {
    ...base,
    cli: {
      label: profile.cliLabel,
      env: profile.cliEnv,
      value: cli,
      ...resolvedOf(cli === '' ? undefined : probe.resolve(cli)),
      ...(bundled === undefined ? {} : { detected: bundled }),
    },
    package: profile.package,
    profiles: endpoints.list,
    activeProfile: endpoints.active,
    sourceEnv: {
      baseUrl: profile.sourceEnv.baseUrl,
      apiKey: profile.sourceEnv.apiKey,
      ...(profile.sourceEnv.model === undefined ? {} : { model: profile.sourceEnv.model }),
    },
    config: profile.config,
    ...(configFile === undefined ? {} : { configFile }),
  }
}

function resolvedOf(resolved: string | undefined): { readonly resolved?: string } {
  return resolved === undefined ? {} : { resolved }
}

/**
 * @param agents - the configured CLIs, in menu order.
 * @param paths - the stored overrides.
 * @param installer - the install jobs, for their state.
 * @param probe - finds the paths to show.
 * @returns one view per agent.
 */
export function buildAgentViews(
  agents: readonly ConfiguredAgent[],
  paths: AgentPathsById,
  installer: AdapterInstaller,
  probe: AgentProbe,
): readonly AgentView[] {
  return agents.map((agent) => viewOf(agent, paths, installer.status(agent.id), probe))
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Read the `id` an install request names. */
function idOf(body: unknown): string | undefined {
  if (!isObject(body) || typeof body.id !== 'string') return undefined
  const id = body.id.trim()
  return id.length === 0 || id.length > MAX_ID_CHARS ? undefined : id
}

/** Answer an install request: 400 when the page names something that cannot be installed. */
async function answerInstall(routes: AgentRoutes, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { success: false, error: '只支持 POST' }, { allow: 'POST' })
    return
  }
  const id = idOf(await readJson(req))
  if (id === undefined) {
    sendJson(res, 400, { success: false, error: '请求缺少 CLI' })
    return
  }
  const result = routes.install(id)
  if (!result.ok) {
    sendJson(res, 400, { success: false, error: result.error })
    return
  }
  sendJson(res, 200, { success: true, data: { install: result.status } })
}

/** Read the address and key a test request names. */
function targetOf(body: unknown): { readonly baseUrl: string; readonly apiKey?: string } | undefined {
  if (!isObject(body) || typeof body.baseUrl !== 'string') return undefined
  const baseUrl = body.baseUrl.trim()
  if (baseUrl.length === 0 || baseUrl.length > MAX_URL_CHARS) return undefined
  if (body.apiKey !== undefined && typeof body.apiKey !== 'string') return undefined
  const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : ''
  if (apiKey.length > MAX_KEY_CHARS) return undefined
  return { baseUrl, ...(apiKey === '' ? {} : { apiKey }) }
}

/** Answer a connectivity test: the probe reports its own failures as a result. */
async function answerTest(routes: AgentRoutes, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { success: false, error: '只支持 POST' }, { allow: 'POST' })
    return
  }
  const target = targetOf(await readJson(req))
  if (target === undefined) {
    sendJson(res, 400, { success: false, error: '请求缺少网关地址' })
    return
  }
  sendJson(res, 200, { success: true, data: { result: await routes.test(target.baseUrl, target.apiKey) } })
}

/** Answer a save request with the list as it now reads. */
async function answerSave(routes: AgentRoutes, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readJson(req)
  const result = routes.save(isObject(body) ? body.paths : undefined)
  if (!result.ok) {
    sendJson(res, 400, { success: false, error: result.error })
    return
  }
  sendJson(res, 200, { success: true, data: { agents: routes.views() } })
}

/**
 * Build the handler behind the agents route.
 * @param routes - what the bridge stores and installs.
 * @param connection - the harness's trust check.
 * @param warn - logs failures that are not the user's doing.
 * @returns the request handler.
 */
export function agentHandler(
  routes: AgentRoutes,
  connection: AgentConnection,
  warn: (message: string) => void,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    const rejection = connection.requestRejection(req)
    if (rejection !== undefined) {
      sendJson(res, rejection, { success: false, error: '未授权' })
      return
    }
    const suffix = (req.url ?? '').split('?')[0]?.slice(AGENT_ROUTE_PREFIX.length) ?? ''
    try {
      if (suffix === INSTALL_SUFFIX) {
        await answerInstall(routes, req, res)
        return
      }
      if (suffix === TEST_SUFFIX) {
        await answerTest(routes, req, res)
        return
      }
      if (req.method === 'GET') {
        sendJson(res, 200, { success: true, data: { agents: routes.views() } })
        return
      }
      if (req.method === 'PUT') {
        await answerSave(routes, req, res)
        return
      }
      sendJson(res, 405, { success: false, error: '不支持这个请求方法' }, { allow: 'GET, PUT, POST' })
    } catch (error: unknown) {
      const tooLarge = error instanceof BodyTooLarge
      if (!tooLarge) warn(`cli-workbench: agent settings request failed: ${messageOf(error)}`)
      sendJson(res, tooLarge ? 413 : 400, { success: false, error: tooLarge ? '请求内容过大' : '请求格式不正确' })
    }
  }
}

/**
 * Serve the agents route on the harness's web server.
 * @param server - the harness's web server.
 * @param routes - what the bridge stores and installs.
 * @param connection - the harness's trust check.
 * @param warn - logs failures that are not the user's doing.
 * @returns a disposer that unregisters the route.
 */
export function registerAgentRoutes(
  server: AgentWebServer,
  routes: AgentRoutes,
  connection: AgentConnection,
  warn: (message: string) => void,
): () => void {
  return server.register({ kind: 'prefix', path: AGENT_ROUTE_PREFIX, handler: agentHandler(routes, connection, warn) })
}
