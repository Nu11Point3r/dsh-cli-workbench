/**
 * Host plugin: registers each configured CLI as a model provider and wires the
 * session registry to the harness.
 * @module dsh-cli-workbench
 */

import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import { LlmError } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-subprocess'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { ApprovalOutcome } from '@deepseek-ai/dsh-user-approval'
import { CliBridgeAdapter } from './adapter.ts'
import { AdapterInstaller, runProcess } from './agent-install.ts'
import type { InstallStatus } from './agent-install.ts'
import { buildAgentViews, registerAgentRoutes } from './agent-routes.ts'
import type { AgentProbe, AgentRoutes, ConfiguredAgent } from './agent-routes.ts'
import {
  ADAPTER_PROFILES,
  AgentPathStore,
  activeProfileOf,
  applyPaths,
  bundledCliPath,
  readPaths,
  resolveExecutable,
} from './agent-settings.ts'
import { CliSession } from './cli-session.ts'
import type { PermissionAsk } from './cli-session.ts'
import { createCliTool } from './cli-tool.ts'
import { CLI_TOOL_NAME, cliRoute, isCliRoute } from './constants.ts'
import { ModelCacheFile } from './model-cache.ts'
import { CliModelCatalog } from './model-catalog.ts'
import type { CliModeList, CliModelList } from './model-options.ts'
import { registerModeRoute } from './mode-routes.ts'
import type { ImageRef } from './prompt-images.ts'
import { probeModels } from './model-probe.ts'
import { gitHandler, registerGitRoutes } from './git/git-routes.ts'
import type { GitConnection, GitWebServer } from './git/git-routes.ts'
import { readPtcWrap } from './session/ptc-call.ts'
import { CliAskPolicy } from './session/approval-policy.ts'
import { CliSessionRegistry } from './session-registry.ts'
import type { CliAgentConfig, SessionStart } from './session-registry.ts'
import { openStdioTransport } from './stdio-transport.ts'
import { startOnWindows } from './windows-command.ts'
import {
  applyCodexConfig,
  claudeSettingsPath,
  codexConfigPath,
  readClaudeConfig,
  readCodexConfig,
} from './cli-config.ts'
import { probeGateway } from './connectivity.ts'
import { LoginPath, diskDirs, runShell } from './login-path.ts'
import type { AcpTransport, TransportHandlers } from './transport.ts'

export type { CliAgentConfig } from './session-registry.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    cliBridge: CliBridge
    /** Provided by the harness's boot layer. */
    dshHomePath?: (...segments: string[]) => string
    /**
     * The harness's attachment store (`@deepseek-ai/dsh-attachment`), narrowed to the one
     * call this plugin makes so the package does not have to depend on it.
     */
    attachments?: { readImage(ref: ImageRef, signal?: AbortSignal): Promise<{ data: Uint8Array }> }
    /** The harness's web server and its trust check, narrowed to what the git routes use. */
    webServer: GitWebServer
    connection: GitConnection
  }
}

/**
 * Shown to turns cut off when this plugin stops. Besides shutdown, the harness restarts a
 * plugin whose files changed, which takes every CLI it started down with it.
 */
const PLUGIN_STOPPED_REASON = 'dsh-cli-workbench 插件已停止或重新加载（例如插件更新后），这条回复没有完成，请重新发送。'
const PLUGIN_HOME = 'cli-workbench'
const MODEL_CACHE_FILE = 'models.json'
const MODEL_PROBE_DIR = 'model-probe'
/** The user's ACP adapter and CLI paths, kept apart from the profile's own configuration. */
const AGENT_SETTINGS_FILE = 'agents.json'

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** Plugin configuration. */
export interface Config {
  agents: CliAgentConfig[]
  /** Signal-escalation grace when stopping a CLI, in milliseconds. */
  disposeGraceMs: number
  /** Time after stdin EOF for a CLI to exit by itself, in milliseconds. */
  disposeEofGraceMs: number
  /** Time a cancelled CLI may take to end its turn before it is abandoned, in milliseconds. */
  cancelGraceMs: number
  /** Time a CLI may take to start and accept a session; nothing is downloaded, so this guards a stall. */
  startTimeoutMs: number
  /** Stateless, non-CLI provider for auto-review requests; empty leaves auto-review off. */
  reviewProvider: string
  /** Model on that provider; empty picks its first listed model. */
  reviewModel: string
}

const REVIEW_ROUTE_UNSET =
  '「EXP 自动审查」需要一个独立的审查模型，插件不会替你挑选：请在插件配置里设置 reviewProvider（以及可选的 reviewModel），或用 /permission 改用其它访问模式。'
const REVIEW_ROUTE_IS_CLI = '「EXP 自动审查」的 reviewProvider 不能是 CLI，请设置为 DeepSeek 等非 CLI 的模型提供方。'
const REVIEW_MODEL_MISSING =
  '「EXP 自动审查」读不到 reviewProvider 的模型列表，无法确定审查模型：请在插件配置里设置 reviewModel，或检查该提供方的配置。'

/** A stateless provider/model pair that can serve auxiliary requests. */
interface ReviewRoute {
  readonly provider: string
  readonly model: string
}

/** Service behind `ctx.cliBridge`. */
export default class CliBridge extends Service {
  static inject = ['llm', 'agents', 'subprocess', 'tools']

  static Config: z<Config> = z.object({
    agents: z
      .array(
        z.object({
          id: z.string().required(),
          name: z.string().required(),
          command: z.string().required(),
          args: z.array(z.string()).default([]),
          env: z.dict(z.string()).default({}),
        }),
      )
      .default([]),
    disposeGraceMs: z.number().min(1).default(3_000),
    disposeEofGraceMs: z.number().min(1).default(6_000),
    cancelGraceMs: z.number().min(1).default(10_000),
    startTimeoutMs: z.number().min(1).default(120_000),
    reviewProvider: z.string().default(''),
    reviewModel: z.string().default(''),
  })

  private readonly registry: CliSessionRegistry
  private readonly catalog: CliModelCatalog
  /** Ends any model probe still running when this plugin goes away. */
  private readonly probes = new AbortController()
  private readonly askPolicy = new CliAskPolicy((message) => this.ctx.logger.warn(message))
  private readonly loginPath: LoginPath
  /** The user's ACP adapter and CLI paths, by agent id. */
  private readonly agentPaths: AgentPathStore
  private readonly installer: AdapterInstaller
  private readonly baseAgents: ReadonlyMap<string, CliAgentConfig>

  constructor(
    ctx: Context,
    private readonly config: Config,
  ) {
    super(ctx, 'cliBridge')
    this.baseAgents = new Map(config.agents.map((agent) => [cliRoute(agent.id), agent]))
    this.agentPaths = new AgentPathStore(this.homePath(PLUGIN_HOME, AGENT_SETTINGS_FILE))
    this.agentPaths.load()
    this.installer = new AdapterInstaller({
      home: this.homePath(PLUGIN_HOME),
      run: runProcess,
      env: process.env,
      platform: process.platform,
      installed: (id, adapter) => this.agentPaths.set(id, { ...this.agentPaths.get(id), adapter }),
    })
    this.loginPath = new LoginPath({
      platform: process.platform,
      env: process.env,
      home: homedir(),
      dirs: diskDirs,
      run: runShell,
      warn: (message) => ctx.logger.warn(message),
    })
    // Started first so the answer is likely in before the first CLI starts; until then the fallback holds.
    void this.loginPath.load(this.probes.signal)
    this.registry = new CliSessionRegistry(config.agents, {
      getAgent: (sessionId) => ctx.agents.get(sessionId as SessionId),
      composedPreset: (agent) => ctx.get('agentPresets')?.composedPreset(agent.ctx),
      // Read per step: the runtime is another plugin's service and may be reloaded.
      ptcWrap: () => readPtcWrap(ctx.get('ptcRuntime')),
      ask: (agent, request, signal) => this.ask(agent, request, signal),
      warn: (message) => ctx.logger.warn(message),
      onCliSelected: (provider) => this.catalog.ensureListed(provider),
      createSession: (agent, sessionId, cwd, start) => this.createSession(agent, sessionId, cwd, start),
      resolveAgent: (provider) => this.effectiveAgent(provider),
    })
    const modelCache = new ModelCacheFile(this.homePath(PLUGIN_HOME, MODEL_CACHE_FILE))
    this.catalog = new CliModelCatalog({
      labelFor: (provider) => this.registry.labelFor(provider),
      probe: (provider) => this.probeProvider(provider),
      onUpdated: (provider) => {
        ctx.emit('llm/models-updated', provider)
      },
      warn: (message) => ctx.logger.warn(message),
      save: (lists) => modelCache.save(lists),
    })
    this.restoreModels(modelCache)
    this.registerRoutes()
    this.followSessions()
    this.serveWebRoutes()
  }

  /** Read in the background: the menu works without it, and fills in once it arrives. */
  private restoreModels(modelCache: ModelCacheFile): void {
    const { ctx, catalog, probes } = this
    modelCache
      .read()
      .then((lists) => {
        if (!probes.signal.aborted) catalog.restore(lists)
      })
      .catch((error: unknown) => {
        ctx.logger.warn(`cli-workbench: could not read saved model lists: ${String(error)}`)
      })
  }

  /** The harness's home, or `~/.dsh` when it does not say. */
  private homePath(...segments: string[]): string {
    const resolveHome = this.ctx.get('dshHomePath') ?? ((...parts: string[]) => join(homedir(), '.dsh', ...parts))
    return resolveHome(...segments)
  }

  /**
   * The agent a new CLI process starts with: the profile's configuration plus whatever path
   * the user chose on the settings page. Read per start, so a saved change applies to the next
   * session and never to a process already running.
   */
  private effectiveAgent(provider: string): CliAgentConfig | undefined {
    const base = this.baseAgents.get(provider)
    return base === undefined ? undefined : applyPaths(base, this.agentPaths.get(base.id), ADAPTER_PROFILES[base.id])
  }

  private configuredAgents(): readonly ConfiguredAgent[] {
    return this.config.agents.map((config) => ({ id: config.id, config }))
  }

  /** The settings page's route: what a start would run, the user's edits, and installs. */
  private agentRoutes(): AgentRoutes {
    const probe: AgentProbe = {
      resolve: (command) => resolveExecutable(command, process.env, process.platform),
      configFile: () => codexConfigPath(process.env, homedir()),
      detected: (id) =>
        id === 'claude'
          ? readClaudeConfig(claudeSettingsPath(process.env, homedir()))
          : readCodexConfig(codexConfigPath(process.env, homedir()), process.env),
      bundled: (adapter, profile) =>
        bundledCliPath(adapter, profile, { platform: process.platform, arch: process.arch, env: process.env }),
    }
    return {
      views: () => buildAgentViews(this.configuredAgents(), this.agentPaths.all(), this.installer, probe),
      save: (paths) => {
        const parsed = readPaths(
          paths,
          this.config.agents.map((agent) => agent.id),
        )
        if (!parsed.ok) return parsed
        try {
          this.agentPaths.save(parsed.paths)
          this.applyCliConfigs()
          return { ok: true }
        } catch (error: unknown) {
          return { ok: false, error: `无法保存：${errorText(error)}` }
        }
      },
      install: (id) => this.installAdapter(id),
      test: (baseUrl, apiKey) => probeGateway(baseUrl, apiKey, { fetch: (url, init) => fetch(url, init) }),
    }
  }

  /** Write every saved Codex endpoint into the file Codex reads, so a switch reaches it. */
  private applyCliConfigs(): void {
    const file = codexConfigPath(process.env, homedir())
    for (const [id, paths] of Object.entries(this.agentPaths.all())) {
      const profile = activeProfileOf(paths)
      if (ADAPTER_PROFILES[id]?.config !== 'codex' || profile === undefined) continue
      applyCodexConfig(file, {
        ...(profile.baseUrl === undefined ? {} : { baseUrl: profile.baseUrl }),
        ...(profile.apiKey === undefined ? {} : { apiKey: profile.apiKey }),
        ...(profile.model === undefined ? {} : { model: profile.model }),
      })
    }
  }

  private installAdapter(
    id: unknown,
  ): { readonly ok: true; readonly status: InstallStatus } | { readonly ok: false; readonly error: string } {
    const agentId = typeof id === 'string' ? id.trim() : ''
    if (!this.config.agents.some((agent) => agent.id === agentId)) return { ok: false, error: '未知的 CLI' }
    const profile = ADAPTER_PROFILES[agentId]
    if (profile === undefined) return { ok: false, error: '这个 CLI 没有可下载的适配器，请在设置里填它的路径。' }
    return { ok: true, status: this.installer.start(agentId, profile) }
  }

  /**
   * The 变更 panel's git routes and the composer's mode route. Taken as optional
   * dependencies: a harness without a web server (a headless run) still gets the CLIs,
   * just not the panel's backend.
   */
  private serveWebRoutes(): void {
    this.ctx.inject(['webServer', 'connection'], (child) => {
      const handler = gitHandler(
        (spec) => child.subprocess.spawn(spec),
        child.connection,
        (message) => child.logger.warn(message),
      )
      child.effect(() => registerGitRoutes(child.webServer, handler), 'cli-workbench: git routes')
      child.effect(
        () =>
          registerModeRoute(
            child.webServer,
            {
              modeState: (sessionId, provider) => this.modeState(sessionId, provider),
              switchMode: (sessionId, provider, mode) => this.switchMode(sessionId, provider, mode),
            },
            child.connection,
            (message) => child.logger.warn(message),
          ),
        'cli-workbench: mode route',
      )
      child.effect(
        () =>
          registerAgentRoutes(child.webServer, this.agentRoutes(), child.connection, (message) =>
            child.logger.warn(message),
          ),
        'cli-workbench: agents route',
      )
    })
  }

  /**
   * The native modes to show for a session. A live CLI's own report wins; before it starts,
   * the catalog's last answer for that route fills in.
   */
  private modeState(sessionId: string, provider: string): { modes?: CliModeList; pending?: string } {
    const { modes, pending } = this.registry.modeStateFor(sessionId, provider)
    const known = modes ?? this.catalog.modesFor(provider)
    return { ...(known === undefined ? {} : { modes: known }), ...(pending === undefined ? {} : { pending }) }
  }

  /**
   * Switch a session's CLI mode. A pick made before the CLI starts is only stored, so it is
   * checked here against what that CLI reported; an id it never offered would otherwise wait
   * for the first message and fail there.
   */
  private async switchMode(sessionId: string, provider: string, mode: string): Promise<CliModeList | undefined> {
    if (this.registry.isCliRoute(provider)) {
      const { modes } = this.modeState(sessionId, provider)
      if (modes === undefined) throw new LlmError('还没有读到这个 CLI 的模式列表，请稍后再试。', 'CLI_MODE_FAILED')
      if (!modes.options.some((option) => option.value === mode)) {
        throw new LlmError(`这个 CLI 没有报告模式 ${mode}。`, 'CLI_MODE_FAILED')
      }
    }
    return this.registry.switchMode(sessionId, provider, mode)
  }

  private registerRoutes(): void {
    const { ctx, registry, catalog } = this
    if (registry.providers.length > 0) {
      ctx.llm.registerAdapter(
        [...registry.providers],
        new CliBridgeAdapter({
          labelFor: (provider) => registry.labelFor(provider),
          resolveSession: (provider, sessionId) => registry.resolveSession(provider, sessionId),
          ptcWrapFor: (provider, sessionId) => registry.ptcWrapFor(provider, sessionId),
          currentTurnMessageIds: (sessionId) => registry.currentTurnMessageIds(sessionId),
          modelsFor: (provider) => catalog.listModels(provider),
          modelName: (provider, model) => catalog.modelName(provider, model),
          reasoningFor: (provider, model) => catalog.reasoning(provider, model),
          auxiliaryStream: (options) => this.auxiliaryStream(options),
        }),
      )
    }
    // Admitted only for steps a CLI runs, so no other model ever sees this tool, and a
    // CLI works from any mode without its calls needing a preset of their own.
    ctx.tools.register(createCliTool({ waitForTool: (exec) => registry.waitForTool(exec) }), {
      when: ({ modelSelection }) => registry.isCliRoute(modelSelection.provider),
    })
  }

  private async firstModel(provider: string): Promise<string | undefined> {
    try {
      const models = await this.ctx.llm.listModels(provider)
      return models[0]?.id
    } catch (error: unknown) {
      this.ctx.logger.warn(`cli-workbench: could not list models for ${provider}: ${String(error)}`)
      return undefined
    }
  }

  /**
   * The reviewer's route, only ever the one the user configured. The review carries the
   * conversation, so picking a provider on the user's behalf would send their code, and the
   * bill, somewhere they never chose. A CLI route would hand the review back to this adapter.
   */
  private async reviewRoute(): Promise<ReviewRoute> {
    const { reviewProvider, reviewModel } = this.config
    if (reviewProvider === '') throw new LlmError(REVIEW_ROUTE_UNSET, 'UNSUPPORTED_OPTION')
    if (isCliRoute(reviewProvider)) throw new LlmError(REVIEW_ROUTE_IS_CLI, 'UNSUPPORTED_OPTION')
    const model = reviewModel === '' ? await this.firstModel(reviewProvider) : reviewModel
    if (model === undefined) throw new LlmError(REVIEW_MODEL_MISSING, 'UNSUPPORTED_OPTION')
    return { provider: reviewProvider, model }
  }

  /**
   * Reviewer calls arrive stamped with the main agent's CLI route. Re-route them
   * to a stateless provider, keeping the frozen request intact, so the review
   * policy and history never become a `session/prompt` in the user's CLI turn. The
   * reasoning level stays behind: it was chosen for the CLI's model, and the harness
   * refuses a level the reviewer's model does not offer.
   */
  private async *auxiliaryStream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
    const route = await this.reviewRoute()
    const { reasoningEffort: _cliEffort, ...request } = options
    yield* this.ctx.llm.stream({ ...request, provider: route.provider, model: route.model })
  }

  private followSessions(): void {
    const { ctx, registry, probes } = this
    ctx.on('agent/created', ({ agent }) => {
      registry.routeAgent(agent)
      return undefined
    })
    // The Web client creates a session under the default preset and switches it
    // afterwards, so `agent/created` alone would miss the preset the user chose.
    // This event fires while the session is still publishing the preset change,
    // which rejects a nested append; the microtask runs just after, and still
    // before the first turn because the switch has not returned to its caller.
    ctx.on('agent-preset/selected', (sessionId) => {
      queueMicrotask(() => {
        const agent = ctx.agents.get(sessionId)
        if (agent === undefined) return
        try {
          registry.routeAgent(agent)
        } catch (error: unknown) {
          ctx.logger.warn(`cli-workbench: could not select the CLI for ${sessionId}: ${String(error)}`)
        }
      })
    })
    ctx.on('session/event', (session, event) => registry.observeEvent(session.id, event))
    ctx.on('agent/disposed', ({ agent }) => registry.disposeSession(agent.id))
    ctx.effect(
      () => () => {
        probes.abort()
        registry.disposeAll(PLUGIN_STOPPED_REASON)
      },
      'cliBridge.sessions()',
    )
  }

  /**
   * Answer one CLI permission request. The CLI decided to ask; the harness's own access
   * mode must not answer it on the user's behalf, so a "never ask" stance is lifted while
   * the question is open (see session/approval-policy.ts).
   */
  private ask(agent: Agent, { reason, callId }: PermissionAsk, signal: AbortSignal): Promise<ApprovalOutcome> {
    const approval = this.ctx.get('approval')
    if (approval === undefined) return Promise.resolve('unavailable')
    return this.askPolicy.asking(approval, agent, () =>
      approval.request({
        agent,
        toolName: CLI_TOOL_NAME,
        reason,
        signal,
        ...(callId === undefined ? {} : { callId: callId as ToolRunContext['callId'] }),
      }),
    )
  }

  private openTransport(agent: CliAgentConfig, cwd: string, handlers: TransportHandlers): AcpTransport {
    const command = { argv: [agent.command, ...agent.args], env: this.loginPath.apply(agent.env) }
    const { argv, env } = startOnWindows(command, process.platform, process.env)
    return openStdioTransport(
      {
        argv,
        cwd,
        env,
        graceMs: this.config.disposeGraceMs,
        eofGraceMs: this.config.disposeEofGraceMs,
        spawn: (spec) => this.ctx.subprocess.spawn(spec),
      },
      handlers,
    )
  }

  /**
   * The temporary session goes in a directory of its own, away from the user's projects.
   * Some CLIs keep a folder per working directory even for a deleted session, so this one
   * never changes: a new directory on every start would add a folder each time. It is under
   * the harness's home rather than the system temp directory, where on a shared machine
   * another user could plant a project config at a predictable path for a CLI to load.
   */
  private async probeProvider(provider: string): Promise<CliModelList | undefined> {
    const agent = this.registry.configFor(provider)
    if (agent === undefined) return undefined
    const { signal } = this.probes
    const cwd = this.homePath(PLUGIN_HOME, MODEL_PROBE_DIR)
    await mkdir(cwd, { recursive: true })
    try {
      return await probeModels(
        (handlers) => this.openTransport(agent, cwd, handlers),
        cwd,
        this.config.startTimeoutMs,
        signal,
      )
    } catch (error: unknown) {
      if (signal.aborted) return undefined
      throw error
    }
  }

  /** Looked up on each read: the attachment service can come and go while the plugin runs. */
  private async readImage(ref: ImageRef, signal?: AbortSignal): Promise<Uint8Array> {
    const attachments = this.ctx.get('attachments')
    if (attachments === undefined) throw new Error('attachment service is not available')
    const { data } = await attachments.readImage(ref, signal)
    return data
  }

  private createSession(agent: CliAgentConfig, sessionId: string, cwd: string, start: SessionStart): CliSession {
    const provider = cliRoute(agent.id)
    return new CliSession({
      dshSessionId: sessionId,
      provider,
      cwd,
      label: agent.name,
      sentMessageIds: start.sentMessageIds,
      after: start.after,
      cancelGraceMs: this.config.cancelGraceMs,
      startTimeoutMs: this.config.startTimeoutMs,
      knownModels: () => this.catalog.known(provider),
      ...(start.initialMode === undefined ? {} : { initialMode: start.initialMode }),
      ...(start.onModeRefused === undefined ? {} : { onModeRefused: start.onModeRefused }),
      onEfforts: (model, effort) => this.catalog.learnEfforts(provider, model, effort),
      onModes: (modes) => this.catalog.learnModes(provider, modes),
      readImage: (ref, signal) => this.readImage(ref, signal),
      onError: (error) => this.ctx.logger.warn(`cli-workbench: ${agent.name}: ${String(error)}`),
      openTransport: (handlers) => this.openTransport(agent, cwd, handlers),
    })
  }
}
