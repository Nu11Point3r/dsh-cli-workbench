import { describe, expect, it } from 'vitest'
import { startHint } from '../../src/session/start-hint.ts'

describe('startHint', () => {
  it('asks the user to install and log in for an ordinary startup failure', () => {
    expect(startHint('spawn claude-agent-acp ENOENT')).toBe('请确认它已安装并完成登录。')
    expect(startHint('Error: not logged in')).toBe('请确认它已安装并完成登录。')
  })

  // Trimmed from a real report: an npm install of Codex without its platform binary.
  it('asks for a reinstall when files are missing from an installed CLI', () => {
    const message = [
      'Codex process has exited with code 1: .../node_modules/@openai/codex/bin/codex.js:107',
      'throw new Error( ^ Error: Missing optional dependency @openai/codex-darwin-arm64.',
      'Reinstall Codex: npm install -g @openai/codex@latest',
    ].join(' ')
    expect(startHint(message)).toContain('安装不完整')
  })

  it('treats a module the install never got as an incomplete install too', () => {
    expect(startHint("Error: Cannot find module 'x' imported from /opt/cli/index.js")).toContain('安装不完整')
    expect(startHint('Error [ERR_MODULE_NOT_FOUND]: Cannot find package')).toContain('安装不完整')
  })
})
