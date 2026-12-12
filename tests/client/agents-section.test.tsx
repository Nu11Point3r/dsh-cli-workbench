// @vitest-environment jsdom
/// <reference lib="dom" />

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentsApi, AgentView } from '../../src/client/agents-api.ts'
import { AGENTS_SECTION_STYLES, AgentsSection } from '../../src/client/agents-section.tsx'

const DETECTED: AgentView = {
  id: 'claude',
  name: 'Claude Code',
  adapter: {
    value: 'claude-agent-acp',
    fallback: 'claude-agent-acp',
    resolved: '/usr/local/bin/claude-agent-acp',
  },
  cli: { label: 'Claude Code', env: 'CLAUDE_CODE_EXECUTABLE', value: '' },
  package: '@agentclientprotocol/claude-agent-acp',
  install: { state: 'idle' },
}

const MISSING: AgentView = {
  ...DETECTED,
  adapter: { value: 'claude-agent-acp', fallback: 'claude-agent-acp' },
}

const CLI_FOUND: AgentView = {
  ...DETECTED,
  cli: {
    label: 'Claude Code',
    env: 'CLAUDE_CODE_EXECUTABLE',
    value: 'C:\\Users\\me\\.local\\bin\\claude.exe',
    resolved: 'C:\\Users\\me\\.local\\bin\\claude.exe',
  },
}

const CODEX: AgentView = {
  id: 'codex',
  name: 'Codex CLI',
  adapter: { value: 'codex-acp', fallback: 'codex-acp', resolved: '/usr/local/bin/codex-acp' },
  cli: { label: 'Codex CLI', env: 'CODEX_PATH', value: '' },
  package: '@agentclientprotocol/codex-acp',
  install: { state: 'idle' },
}

function fakeApi(overrides: Partial<AgentsApi> = {}): AgentsApi {
  return {
    read: () => Promise.resolve([DETECTED]),
    save: () => Promise.resolve([DETECTED]),
    install: () => Promise.resolve({ state: 'running' }),
    test: () => Promise.resolve({ state: 'ok', message: '已连接，密钥可用' }),
    ...overrides,
  }
}

const card = (): HTMLElement => screen.getByRole('listitem')
const adapterInput = (): HTMLInputElement | null => screen.queryByLabelText<HTMLInputElement>('Claude Code 的适配器')
const cliInput = (): HTMLInputElement | null => screen.queryByLabelText<HTMLInputElement>('Claude Code 的 CLI 路径')
const saveButton = (): HTMLElement | null => screen.queryByRole('button', { name: '保存' })
const download = (): HTMLElement | null => screen.queryByRole('button', { name: /下载适配器/ })

afterEach(() => {
  cleanup()
})

describe('AgentsSection', () => {
  it('shows a found adapter as a path, with no input and no save button', async () => {
    render(<AgentsSection api={fakeApi()} />)
    await screen.findByRole('listitem')
    expect(screen.getByText('/usr/local/bin/claude-agent-acp')).toBeDefined()
    expect(adapterInput()).toBeNull()
    expect(saveButton()).toBeNull()
    expect(download()).toBeNull()
    expect(screen.getByText('已就绪')).toBeDefined()
    // The CLI was never chosen, so its field asks for one.
    expect(cliInput()?.value).toBe('')
    expect(AGENTS_SECTION_STYLES).toContain('.dsh-cli-workbench-agents-card')
  })

  it('offers the input and the download only while the adapter cannot be found', async () => {
    render(<AgentsSection api={fakeApi({ read: () => Promise.resolve([MISSING]) })} />)
    await screen.findByRole('listitem')
    expect(adapterInput()?.placeholder).toBe('claude-agent-acp')
    expect(screen.getByText('未找到适配器')).toBeDefined()
    expect(download()).not.toBeNull()
    // Nothing typed yet, so nothing to save.
    expect(saveButton()).toBeNull()
  })

  it('shows its own save button once a path is edited, and saves just that field', async () => {
    const save = vi.fn(() => Promise.resolve([MISSING]))
    render(<AgentsSection api={fakeApi({ read: () => Promise.resolve([MISSING]), save })} />)
    await screen.findByRole('listitem')
    await userEvent.type(adapterInput() ?? document.body, '/opt/claude-agent-acp')
    expect(saveButton()).not.toBeNull()
    await userEvent.click(saveButton() ?? document.body)
    expect(save).toHaveBeenCalledWith({ claude: { adapter: '/opt/claude-agent-acp' } })
    expect(await screen.findByText('已保存，新建会话生效。')).toBeDefined()
  })

  it('puts the field back when the edit is cancelled', async () => {
    const save = vi.fn(() => Promise.resolve([MISSING]))
    render(<AgentsSection api={fakeApi({ read: () => Promise.resolve([MISSING]), save })} />)
    await screen.findByRole('listitem')
    await userEvent.type(adapterInput() ?? document.body, '/opt/typed')
    await userEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(adapterInput()?.value).toBe('')
    expect(saveButton()).toBeNull()
    expect(save).not.toHaveBeenCalled()
  })

  it('lets the user replace a path that was found', async () => {
    const save = vi.fn(() => Promise.resolve([DETECTED]))
    render(<AgentsSection api={fakeApi({ save })} />)
    await screen.findByRole('listitem')
    await userEvent.click(within(card()).getAllByRole('button', { name: '更改' })[0] ?? document.body)
    expect(adapterInput()).not.toBeNull()
    await userEvent.type(adapterInput() ?? document.body, '/opt/claude-agent-acp')
    await userEvent.click(saveButton() ?? document.body)
    expect(save).toHaveBeenCalledWith({ claude: { adapter: '/opt/claude-agent-acp' } })
    // A saved path is read-only again.
    expect(adapterInput()).toBeNull()
  })

  it('shows the CLI the adapter ships, and saves a replacement for it', async () => {
    const bundled: AgentView = {
      ...DETECTED,
      cli: { label: 'Claude Code', env: 'CLAUDE_CODE_EXECUTABLE', value: '', detected: '/opt/sdk/claude.exe' },
    }
    const save = vi.fn(() => Promise.resolve([bundled]))
    render(<AgentsSection api={fakeApi({ read: () => Promise.resolve([bundled]), save })} />)
    await screen.findByRole('listitem')
    expect(screen.getByText('/opt/sdk/claude.exe')).toBeDefined()
    expect(screen.getByText('适配器自带')).toBeDefined()
    expect(cliInput()).toBeNull()
    const changes = within(card()).getAllByRole('button', { name: '更改' })
    expect(changes).toHaveLength(2)
    const cliChange = changes[1]
    if (cliChange === undefined) throw new Error('缺少 CLI 路径的「更改」按钮')
    await userEvent.click(cliChange)
    await userEvent.type(cliInput() ?? document.body, 'C:\\Users\\me\\claude.exe')
    await userEvent.click(saveButton() ?? document.body)
    expect(save).toHaveBeenCalledWith({ claude: { cli: 'C:\\Users\\me\\claude.exe' } })
  })

  it('shows only the path of a CLI that was found', async () => {
    render(<AgentsSection api={fakeApi({ read: () => Promise.resolve([CLI_FOUND]) })} />)
    await screen.findByRole('listitem')
    expect(screen.getByText('C:\\Users\\me\\.local\\bin\\claude.exe')).toBeDefined()
    expect(cliInput()).toBeNull()
    expect(adapterInput()).toBeNull()
  })

  it('saves one row without writing over an edit still open in another', async () => {
    const save = vi.fn(() => Promise.resolve([DETECTED, CODEX]))
    render(<AgentsSection api={fakeApi({ read: () => Promise.resolve([DETECTED, CODEX]), save })} />)
    const cards = await screen.findAllByRole('listitem')
    await userEvent.click(
      within(cards[0] ?? document.body).getAllByRole('button', { name: '更改' })[0] ?? document.body,
    )
    await userEvent.type(adapterInput() ?? document.body, '/opt/claude')
    await userEvent.type(screen.getByLabelText('Codex CLI 的 CLI 路径'), 'D:\\codex.cmd')
    expect(screen.getAllByRole('button', { name: '保存' })).toHaveLength(2)
    await userEvent.click(screen.getAllByRole('button', { name: '保存' })[0] ?? document.body)
    // Only the row that was saved is sent; the other row's draft is not stored with it.
    expect(save).toHaveBeenCalledWith({ claude: { adapter: '/opt/claude' } })
    const codexInput = screen.getByLabelText<HTMLInputElement>('Codex CLI 的 CLI 路径')
    expect(codexInput.value).toBe('D:\\codex.cmd')
    expect(screen.getAllByRole('button', { name: '保存' })).toHaveLength(1)
  })

  it('resets every path back to the configured default', async () => {
    const save = vi.fn(() => Promise.resolve([DETECTED]))
    render(<AgentsSection api={fakeApi({ save })} />)
    await screen.findByRole('listitem')
    await userEvent.click(screen.getByRole('button', { name: '恢复默认' }))
    expect(save).toHaveBeenCalledWith({})
    expect(await screen.findByText('已恢复默认路径。')).toBeDefined()
  })

  it('downloads an adapter, then shows its path instead of the button', async () => {
    vi.useFakeTimers()
    try {
      const installed = '/home/me/.dsh/cli-workbench/adapters/claude/node_modules/.bin/claude-agent-acp'
      const done: AgentView = {
        ...DETECTED,
        adapter: { value: installed, fallback: DETECTED.adapter.fallback, resolved: installed },
        install: { state: 'done', adapter: installed },
      }
      let reads = 0
      const read = vi.fn(() => {
        reads += 1
        return Promise.resolve(reads === 1 ? [MISSING] : [done])
      })
      const install = vi.fn(() => Promise.resolve({ state: 'running' as const }))
      render(<AgentsSection api={fakeApi({ read, install })} />)
      await act(async () => {
        await Promise.resolve()
      })
      fireEvent.click(screen.getByRole('button', { name: /下载适配器/ }))
      await act(async () => {
        await Promise.resolve()
      })
      expect(install).toHaveBeenCalledWith('claude')
      expect(screen.getByText(/正在下载/)).toBeDefined()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_300)
      })
      expect(screen.getByText(installed)).toBeDefined()
      expect(download()).toBeNull()
      expect(adapterInput()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows why the list could not be read', async () => {
    render(<AgentsSection api={fakeApi({ read: () => Promise.reject(new Error('接口挂了')) })} />)
    expect(await screen.findByText('接口挂了')).toBeDefined()
  })

  it('shows a failed save without losing the typed path', async () => {
    const save = vi.fn(() => Promise.reject(new Error('没有权限')))
    render(<AgentsSection api={fakeApi({ read: () => Promise.resolve([MISSING]), save })} />)
    await screen.findByRole('listitem')
    await userEvent.type(adapterInput() ?? document.body, '/opt/adapter')
    await userEvent.click(saveButton() ?? document.body)
    expect(await screen.findByText('没有权限')).toBeDefined()
    expect(adapterInput()?.value).toBe('/opt/adapter')
    expect(saveButton()).not.toBeNull()
  })
})
