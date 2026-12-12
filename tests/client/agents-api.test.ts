import { describe, expect, it, vi } from 'vitest'
import { createAgentsApi } from '../../src/client/agents-api.ts'
import type { AgentView } from '../../src/client/agents-api.ts'
import { AGENT_ROUTE_PREFIX } from '../../src/constants.ts'

const VIEW: AgentView = {
  id: 'claude',
  name: 'Claude Code',
  adapter: { value: 'claude-agent-acp', fallback: 'claude-agent-acp' },
  cli: { label: 'Claude Code', env: 'CLAUDE_CODE_EXECUTABLE', value: '' },
  package: '@agentclientprotocol/claude-agent-acp',
  install: { state: 'idle' },
}

function responseOf(body: unknown, init: { ok?: boolean; status?: number } = {}): Response {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: () => Promise.resolve(body),
  } as unknown as Response
}

const ok = (agents: readonly AgentView[]): Response => responseOf({ success: true, data: { agents } })

describe('agents api', () => {
  it('reads the agent list', async () => {
    const call = vi.fn(() => Promise.resolve(ok([VIEW])))
    await expect(createAgentsApi(call).read()).resolves.toEqual([VIEW])
    expect(call).toHaveBeenCalledWith(AGENT_ROUTE_PREFIX, { method: 'GET' })
  })

  it('saves the paths with a PUT carrying them', async () => {
    const call = vi.fn(() => Promise.resolve(ok([VIEW])))
    await createAgentsApi(call).save({ claude: { adapter: '/opt/claude-agent-acp' } })
    expect(call).toHaveBeenCalledWith(AGENT_ROUTE_PREFIX, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ paths: { claude: { adapter: '/opt/claude-agent-acp' } } }),
    })
  })

  it('starts an install and reads its state back', async () => {
    const call = vi.fn(() => Promise.resolve(responseOf({ success: true, data: { install: { state: 'running' } } })))
    await expect(createAgentsApi(call).install('claude')).resolves.toEqual({ state: 'running' })
    expect(call).toHaveBeenCalledWith(`${AGENT_ROUTE_PREFIX}/install`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'claude' }),
    })
  })

  it('carries the route’s own reason for a refusal', async () => {
    const call = vi.fn(() => Promise.resolve(responseOf({ success: false, error: '未知的 CLI' })))
    await expect(createAgentsApi(call).read()).rejects.toThrow('未知的 CLI')
  })

  it('reports the HTTP status when the route is not there', async () => {
    const call = vi.fn(() => Promise.resolve(responseOf({}, { ok: false, status: 500 })))
    await expect(createAgentsApi(call).save({})).rejects.toThrow('（HTTP 500）')
  })

  it('refuses a reply it cannot read', async () => {
    const broken = vi.fn(() => Promise.resolve(responseOf({ success: true, data: {} })))
    await expect(createAgentsApi(broken).read()).rejects.toThrow('无法识别')
    const missing = vi.fn(() => Promise.resolve(responseOf({ success: true, data: { agents: [{ id: 5 }] } })))
    await expect(createAgentsApi(missing).read()).resolves.toEqual([])
  })

  it('keeps the CLI the adapter ships', async () => {
    const view: AgentView = {
      ...VIEW,
      cli: { label: 'Claude Code', env: 'CLAUDE_CODE_EXECUTABLE', value: '', detected: '/opt/sdk/claude.exe' },
    }
    const call = vi.fn(() => Promise.resolve(ok([view])))
    const [parsed] = await createAgentsApi(call).read()
    expect(parsed?.cli).toEqual({
      label: 'Claude Code',
      env: 'CLAUDE_CODE_EXECUTABLE',
      value: '',
      detected: '/opt/sdk/claude.exe',
    })
  })

  it('drops fields it does not understand rather than trusting them', async () => {
    const call = vi.fn(() =>
      Promise.resolve(
        ok([
          {
            ...VIEW,
            cli: undefined,
            package: undefined,
            install: { state: 'weird', output: 7 },
          } as unknown as AgentView,
        ]),
      ),
    )
    const [view] = await createAgentsApi(call).read()
    expect(view?.cli).toBeUndefined()
    expect(view?.package).toBeUndefined()
    expect(view?.install).toEqual({ state: 'idle' })
  })
})
