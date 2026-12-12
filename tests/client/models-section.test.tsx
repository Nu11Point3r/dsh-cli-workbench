// @vitest-environment jsdom
/// <reference lib="dom" />

import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentPathsById, AgentsApi, AgentView, ConnectivityResult } from '../../src/client/agents-api.ts'
import { MODELS_SECTION_STYLES, ModelsSection } from '../../src/client/models-section.tsx'

const BASE: AgentView = {
  id: 'claude',
  name: 'Claude Code',
  adapter: { value: 'claude-agent-acp', fallback: 'claude-agent-acp', resolved: '/usr/local/bin/claude-agent-acp' },
  sourceEnv: { baseUrl: 'ANTHROPIC_BASE_URL', apiKey: 'ANTHROPIC_AUTH_TOKEN', model: 'ANTHROPIC_MODEL' },
  profiles: [],
  activeProfile: '',
  install: { state: 'idle' },
}

const TWO: AgentView = {
  ...BASE,
  profiles: [
    { id: 'p1', name: '公司网关', baseUrl: 'https://example.test', apiKey: 'sk-1', model: 'm-1' },
    { id: 'p2', name: '官方', baseUrl: '', apiKey: '', model: '' },
  ],
  activeProfile: 'p1',
}

type SaveFn = (paths: AgentPathsById) => Promise<readonly AgentView[]>

function fakeApi(
  view: AgentView,
  save: SaveFn = () => Promise.resolve([view]),
  test: (baseUrl: string, apiKey?: string) => Promise<ConnectivityResult> = () =>
    Promise.resolve({ state: 'ok', message: '已连接，密钥可用' }),
): AgentsApi {
  return {
    read: () => Promise.resolve([view]),
    save,
    install: () => Promise.resolve({ state: 'idle' }),
    test,
  }
}

const card = (): HTMLElement => screen.getByRole('listitem', { name: 'Claude Code' })
const radios = (): HTMLElement[] => screen.getAllByRole('radio')

afterEach(() => {
  cleanup()
})

describe('ModelsSection', () => {
  it('says there is nothing saved yet, and offers a new configuration', async () => {
    render(<ModelsSection api={fakeApi(BASE)} />)
    expect(await screen.findByText('还没有保存的配置；新建一个，就能用你自己的网关。')).toBeDefined()
    expect(screen.getByRole('button', { name: '新建配置' })).toBeDefined()
    expect(MODELS_SECTION_STYLES).toContain('.dsh-cli-workbench-models-card')
  })

  it('lists each saved configuration, one of them in use', async () => {
    render(<ModelsSection api={fakeApi(TWO)} />)
    await screen.findByRole('listitem', { name: 'Claude Code' })
    expect(within(card()).getByText('公司网关')).toBeDefined()
    expect(within(card()).getByText(/https:\/\/example\.test · m-1 · 密钥已设置/)).toBeDefined()
    expect(within(card()).getByText('使用中')).toBeDefined()
    expect(radios().map((radio) => radio.getAttribute('aria-checked'))).toEqual([null, null])
    expect((radios()[0] as HTMLInputElement).checked).toBe(true)
  })

  it('switches to another configuration', async () => {
    const save = vi.fn<SaveFn>(() => Promise.resolve([TWO]))
    render(<ModelsSection api={fakeApi(TWO, save)} />)
    await screen.findByRole('listitem', { name: 'Claude Code' })
    await userEvent.click(radios()[1] ?? document.body)
    await waitFor(() => {
      expect(save).toHaveBeenCalledWith({
        claude: {
          profiles: [(TWO.profiles ?? [])[0], { id: 'p2', name: '官方' }],
          activeProfile: 'p2',
        },
      })
    })
  })

  it('adds a configuration through the editor', async () => {
    const save = vi.fn<SaveFn>(() => Promise.resolve([TWO]))
    render(<ModelsSection api={fakeApi(BASE, save)} />)
    await screen.findByRole('listitem', { name: 'Claude Code' })
    await userEvent.click(screen.getByRole('button', { name: '新建配置' }))
    await userEvent.type(screen.getByLabelText('配置名'), '本地网关')
    await userEvent.type(screen.getByLabelText('网关地址'), 'https://local.test')
    await userEvent.type(screen.getByLabelText('API Key'), 'sk-2')
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => {
      expect(save).toHaveBeenCalled()
    })
    const payload = save.mock.calls[0]?.[0] as { claude?: { profiles?: { name: string; baseUrl?: string }[] } }
    expect(payload.claude?.profiles).toHaveLength(1)
    expect(payload.claude?.profiles?.[0]).toMatchObject({ name: '本地网关', baseUrl: 'https://local.test' })
  })

  it('tests one configuration against its gateway', async () => {
    const test = vi.fn<(baseUrl: string, apiKey?: string) => Promise<ConnectivityResult>>(() =>
      Promise.resolve({ state: 'ok', message: '已连接，密钥可用' }),
    )
    render(<ModelsSection api={fakeApi(TWO, undefined, test)} />)
    await screen.findByRole('listitem', { name: 'Claude Code' })
    await userEvent.click(screen.getAllByRole('button', { name: '测试' })[0] ?? document.body)
    await waitFor(() => {
      expect(test).toHaveBeenCalledWith('https://example.test', 'sk-1')
    })
    expect(await screen.findByText('已连接，密钥可用')).toBeDefined()
  })

  it('edits a configuration in place', async () => {
    const save = vi.fn<SaveFn>(() => Promise.resolve([TWO]))
    render(<ModelsSection api={fakeApi(TWO, save)} />)
    await screen.findByRole('listitem', { name: 'Claude Code' })
    await userEvent.click(screen.getAllByRole('button', { name: '编辑' })[0] ?? document.body)
    const name = screen.getByLabelText<HTMLInputElement>('配置名')
    expect(name.value).toBe('公司网关')
    await userEvent.clear(name)
    await userEvent.type(name, '公司网关 2')
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => {
      expect(save).toHaveBeenCalled()
    })
    const payload = save.mock.calls[0]?.[0] as { claude?: { profiles?: { name: string }[] } }
    expect(payload.claude?.profiles?.[0]?.name).toBe('公司网关 2')
  })

  it('deletes a configuration and moves the active one to what is left', async () => {
    const save = vi.fn<SaveFn>(() => Promise.resolve([TWO]))
    render(<ModelsSection api={fakeApi(TWO, save)} />)
    await screen.findByRole('listitem', { name: 'Claude Code' })
    await userEvent.click(screen.getAllByRole('button', { name: '删除' })[0] ?? document.body)
    await waitFor(() => {
      expect(save).toHaveBeenCalled()
    })
    const payload = save.mock.calls[0]?.[0] as { claude?: { profiles?: { id: string }[]; activeProfile?: string } }
    expect(payload.claude?.profiles?.map((profile) => profile.id)).toEqual(['p2'])
    expect(payload.claude?.activeProfile).toBe('p2')
  })

  it('leaves the model out for a CLI that takes one from its own config', async () => {
    const codex: AgentView = {
      ...BASE,
      id: 'codex',
      name: 'Codex CLI',
      config: 'codex',
      configFile: '~/.codex/config.toml',
      sourceEnv: { baseUrl: 'OPENAI_BASE_URL', apiKey: 'OPENAI_API_KEY' },
    }
    render(<ModelsSection api={fakeApi(codex)} />)
    await screen.findByRole('listitem', { name: 'Codex CLI' })
    await userEvent.click(screen.getByRole('button', { name: '新建配置' }))
    expect(screen.getByLabelText('网关地址')).toBeDefined()
    expect(screen.getByLabelText('模型')).toBeDefined()
    expect(screen.getByText(/改写 ~\/\.codex\/config\.toml/)).toBeDefined()
  })
})
