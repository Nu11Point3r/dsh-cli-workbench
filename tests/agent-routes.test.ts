import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentHandler, buildAgentViews } from '../src/agent-routes.ts'
import type { AgentProbe, AgentRoutes, AgentView, ConfiguredAgent } from '../src/agent-routes.ts'
import { AdapterInstaller } from '../src/agent-install.ts'
import type { ReachResult } from '../src/connectivity.ts'
import { AGENT_ROUTE_PREFIX } from '../src/constants.ts'

const VIEW: AgentView = {
  id: 'claude',
  name: 'Claude Code',
  adapter: { value: 'claude-agent-acp', fallback: 'claude-agent-acp' },
  cli: { label: 'Claude Code', env: 'CLAUDE_CODE_EXECUTABLE', value: '' },
  package: '@agentclientprotocol/claude-agent-acp',
  install: { state: 'idle' },
}

const CLAUDE: ConfiguredAgent = {
  id: 'claude',
  config: { id: 'claude', name: 'Claude Code', command: 'claude-agent-acp', args: [], env: {} },
}

interface Captured {
  status: number
  headers: Record<string, string>
  body: string
}

function requestOf(method: string, suffix = '', body?: unknown): IncomingMessage {
  // A string body is sent as it is, so a test can hand the route something JSON cannot parse.
  const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body)
  const stream = Readable.from([Buffer.from(text)])
  const url = `${AGENT_ROUTE_PREFIX}${suffix}`
  return Object.assign(stream, { method, headers: {}, url }) as unknown as IncomingMessage
}

function responseOf(): { res: ServerResponse; captured: Captured } {
  const captured: Captured = { status: 0, headers: {}, body: '' }
  const res = {
    writeHead: (status: number, headers: Record<string, string> = {}) => {
      captured.status = status
      captured.headers = headers
    },
    end: (chunk?: string) => {
      captured.body = chunk ?? ''
    },
  } as unknown as ServerResponse
  return { res, captured }
}

interface Options {
  routes?: Partial<AgentRoutes>
  rejection?: 401 | 403
  warn?: (message: string) => void
}

async function send(
  method: string,
  suffix = '',
  body?: unknown,
  options: Options = {},
): Promise<Captured & { routes: AgentRoutes }> {
  const routes: AgentRoutes = {
    views: vi.fn(() => [VIEW]),
    save: vi.fn(() => ({ ok: true }) as const),
    install: vi.fn(() => ({ ok: true, status: { state: 'running' } }) as const),
    test: vi.fn<(baseUrl: string, apiKey: string | undefined) => Promise<ReachResult>>(() =>
      Promise.resolve({ state: 'ok', message: '已连接，密钥可用' }),
    ),
    ...options.routes,
  }
  const handler = agentHandler(routes, { requestRejection: () => options.rejection }, options.warn ?? (() => undefined))
  const { res, captured } = responseOf()
  await handler(requestOf(method, suffix, body), res)
  return { ...captured, routes }
}

const json = (captured: Captured): Record<string, unknown> => JSON.parse(captured.body) as Record<string, unknown>

const scratchDirs: string[] = []
afterEach(() => {
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function idleInstaller(): AdapterInstaller {
  const home = mkdtempSync(join(tmpdir(), 'cli-workbench-views-'))
  scratchDirs.push(home)
  return new AdapterInstaller({
    home,
    run: () => Promise.resolve({ code: 0, output: '' }),
    env: {},
    platform: 'win32',
    installed: () => undefined,
  })
}

const resolveKnown = (command: string): string | undefined =>
  command === 'claude-agent-acp' ? '/usr/local/bin/claude-agent-acp' : undefined

const noBundle: AgentProbe = { resolve: resolveKnown, bundled: () => undefined }

describe('buildAgentViews', () => {
  it('shows the configured command and what an empty CLI field means', () => {
    const [view] = buildAgentViews([CLAUDE], {}, idleInstaller(), noBundle)
    expect(view).toMatchObject({
      id: 'claude',
      name: 'Claude Code',
      adapter: { value: 'claude-agent-acp', fallback: 'claude-agent-acp', resolved: '/usr/local/bin/claude-agent-acp' },
      cli: { label: 'Claude Code', env: 'CLAUDE_CODE_EXECUTABLE', value: '' },
      package: '@agentclientprotocol/claude-agent-acp',
      profiles: [],
      activeProfile: '',
      sourceEnv: { baseUrl: 'ANTHROPIC_BASE_URL', apiKey: 'ANTHROPIC_AUTH_TOKEN', model: 'ANTHROPIC_MODEL' },
      install: { state: 'idle' },
    })
  })

  it('shows the saved profiles and which one a start uses', () => {
    const [view] = buildAgentViews(
      [CLAUDE],
      {
        claude: {
          profiles: [{ id: 'p1', name: '公司网关', baseUrl: 'https://example.test', apiKey: 'sk-1' }],
          activeProfile: 'p1',
        },
      },
      idleInstaller(),
      noBundle,
    )
    expect(view?.profiles).toEqual([
      { id: 'p1', name: '公司网关', baseUrl: 'https://example.test', apiKey: 'sk-1', model: '' },
    ])
    expect(view?.activeProfile).toBe('p1')
  })

  it('starts a CLI with nothing saved from what its own config file says', () => {
    const [view] = buildAgentViews([CLAUDE], {}, idleInstaller(), {
      ...noBundle,
      detected: () => ({ baseUrl: 'https://from-file.test', apiKey: 'sk-file', model: 'm-file' }),
      configFile: () => 'C:/Users/me/.codex/config.toml',
    })
    expect(view?.profiles).toEqual([
      { id: 'detected', name: '当前配置', baseUrl: 'https://from-file.test', apiKey: 'sk-file', model: 'm-file' },
    ])
    expect(view?.activeProfile).toBe('detected')
    expect(view?.configFile).toBe('C:/Users/me/.codex/config.toml')
  })

  it('prefers what the user saved over the CLI’s own file', () => {
    const [view] = buildAgentViews(
      [CLAUDE],
      { claude: { profiles: [{ id: 'p1', name: '我的', baseUrl: 'https://mine.test' }], activeProfile: 'p1' } },
      idleInstaller(),
      { ...noBundle, detected: () => ({ baseUrl: 'https://from-file.test' }) },
    )
    expect(view?.profiles?.map((profile) => profile.name)).toEqual(['我的'])
  })

  it('shows the CLI the adapter ships when none was chosen', () => {
    const [view] = buildAgentViews([CLAUDE], {}, idleInstaller(), {
      resolve: resolveKnown,
      bundled: () => '/opt/claude-agent-acp/node_modules/@anthropic-ai/claude-agent-sdk/claude.exe',
    })
    expect(view?.cli).toMatchObject({
      value: '',
      detected: '/opt/claude-agent-acp/node_modules/@anthropic-ai/claude-agent-sdk/claude.exe',
    })
    expect(view?.cli?.resolved).toBeUndefined()
  })

  it('ignores the shipped CLI once the user points the adapter at one', () => {
    const [view] = buildAgentViews([CLAUDE], { claude: { cli: '/opt/claude.exe' } }, idleInstaller(), {
      resolve: (command) => (command.startsWith('/opt/') ? command : undefined),
      bundled: () => '/bundled/claude',
    })
    expect(view?.cli).toEqual({
      label: 'Claude Code',
      env: 'CLAUDE_CODE_EXECUTABLE',
      value: '/opt/claude.exe',
      resolved: '/opt/claude.exe',
    })
  })

  it('shows the chosen adapter and CLI, with where each one resolves', () => {
    const [view] = buildAgentViews(
      [CLAUDE],
      { claude: { adapter: '/opt/claude-agent-acp', cli: '/opt/claude.exe' } },
      idleInstaller(),
      {
        resolve: (command) => (command.startsWith('/opt/') ? command : undefined),
        bundled: () => undefined,
      },
    )
    expect(view?.adapter).toEqual({
      value: '/opt/claude-agent-acp',
      fallback: 'claude-agent-acp',
      resolved: '/opt/claude-agent-acp',
    })
    expect(view?.cli).toEqual({
      label: 'Claude Code',
      env: 'CLAUDE_CODE_EXECUTABLE',
      value: '/opt/claude.exe',
      resolved: '/opt/claude.exe',
    })
  })

  it('leaves out what the system cannot find, and what an unknown agent has no fields for', () => {
    const [claude] = buildAgentViews([CLAUDE], {}, idleInstaller(), {
      resolve: () => undefined,
      bundled: () => undefined,
    })
    expect(claude?.adapter.resolved).toBeUndefined()
    expect(claude?.cli?.resolved).toBeUndefined()
    expect(claude?.cli?.detected).toBeUndefined()
    const custom: ConfiguredAgent = {
      id: 'my-cli',
      config: { id: 'my-cli', name: 'My CLI', command: 'my-cli', args: ['acp'], env: {} },
    }
    const [view] = buildAgentViews([custom], {}, idleInstaller(), {
      resolve: () => undefined,
      bundled: () => undefined,
    })
    expect(view?.cli).toBeUndefined()
    expect(view?.package).toBeUndefined()
  })
})

describe('agents route', () => {
  it('refuses a request the connection rejects', async () => {
    const result = await send('GET', '', undefined, { rejection: 403 })
    expect(result.status).toBe(403)
    expect(json(result)).toEqual({ success: false, error: '未授权' })
    expect(result.routes.views).not.toHaveBeenCalled()
  })

  it('lists what each agent would start with', async () => {
    const result = await send('GET')
    expect(result.status).toBe(200)
    expect(json(result)).toEqual({ success: true, data: { agents: [VIEW] } })
  })

  it('stores the posted paths and answers with the list', async () => {
    const result = await send('PUT', '', { paths: { claude: { adapter: '/opt/claude-agent-acp' } } })
    expect(result.status).toBe(200)
    expect(result.routes.save).toHaveBeenCalledWith({ claude: { adapter: '/opt/claude-agent-acp' } })
    expect(json(result)).toMatchObject({ success: true })
  })

  it('passes a refusal back with its reason', async () => {
    const result = await send(
      'PUT',
      '',
      { paths: { nope: {} } },
      {
        routes: { save: () => ({ ok: false, error: '未知的 CLI：nope' }) as const },
      },
    )
    expect(result.status).toBe(400)
    expect(json(result)).toEqual({ success: false, error: '未知的 CLI：nope' })
  })

  it('starts an install for the named CLI', async () => {
    const result = await send('POST', '/install', { id: 'claude' })
    expect(result.status).toBe(200)
    expect(result.routes.install).toHaveBeenCalledWith('claude')
    expect(json(result)).toEqual({ success: true, data: { install: { state: 'running' } } })
  })

  it('refuses an install the bridge cannot do', async () => {
    const result = await send(
      'POST',
      '/install',
      { id: 'claude' },
      {
        routes: { install: () => ({ ok: false, error: '这个 CLI 没有可下载的适配器' }) as const },
      },
    )
    expect(result.status).toBe(400)
    expect(json(result)).toEqual({ success: false, error: '这个 CLI 没有可下载的适配器' })
  })

  it('tests one gateway and reports what the probe found', async () => {
    const result = await send('POST', '/test', { baseUrl: 'https://gateway.test', apiKey: 'sk-1' })
    expect(result.status).toBe(200)
    expect(result.routes.test).toHaveBeenCalledWith('https://gateway.test', 'sk-1')
    expect(json(result)).toEqual({
      success: true,
      data: { result: { state: 'ok', message: '已连接，密钥可用' } },
    })
  })

  it('refuses a test request without an address', async () => {
    const result = await send('POST', '/test', {})
    expect(result.status).toBe(400)
    expect(result.routes.test).not.toHaveBeenCalled()
  })

  it('only takes POST on the test path', async () => {
    const result = await send('GET', '/test')
    expect(result.status).toBe(405)
    expect(result.headers.allow).toBe('POST')
  })

  it('refuses an install request without an id', async () => {
    const result = await send('POST', '/install', {})
    expect(result.status).toBe(400)
    expect(result.routes.install).not.toHaveBeenCalled()
  })

  it('only takes POST on the install path', async () => {
    const result = await send('GET', '/install')
    expect(result.status).toBe(405)
    expect(result.headers.allow).toBe('POST')
  })

  it('refuses any other method', async () => {
    const result = await send('DELETE')
    expect(result.status).toBe(405)
    expect(result.headers.allow).toBe('GET, PUT, POST')
  })

  it('refuses a body that is not JSON, without failing the route', async () => {
    const warn = vi.fn()
    const result = await send('PUT', '', 'not json', { warn })
    expect(result.status).toBe(400)
    expect(json(result)).toEqual({ success: false, error: '请求格式不正确' })
    expect(warn).toHaveBeenCalled()
  })
})
