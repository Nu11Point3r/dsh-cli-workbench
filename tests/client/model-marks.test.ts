import { describe, expect, it } from 'vitest'
import { modelMarkOf } from '../../src/client/model-marks.ts'

describe('modelMarkOf', () => {
  it.each([
    // [provider, model id, display name, expected mark]
    ['cli-codex', 'gpt-5-codex', 'gpt-5-codex', 'codex'],
    ['cli-codex', 'o4-mini', 'o4-mini', 'codex'],
    ['cli-claude', 'opus', 'Opus', 'claude'],
    ['cli-claude', 'haiku', 'Haiku 5.5', 'claude'],
    ['cli-claude', 'sonnet', 'Sonnet', 'claude'],
    ['cli-claude', 'default', 'Claude Opus 5.5（默认）', 'claude'],
    ['cli-claude', 'deepseek-v4.1-flash', 'DeepSeek-V4.1-Flash', 'deepseek'],
  ])('reads %s %s (%s) as %s', (provider, model, name, mark) => {
    expect(modelMarkOf({ provider, model, name })).toBe(mark)
  })

  // A placeholder must not claim a maker either, so it is a neutral glyph, not a brand.
  it('falls back to a neutral mark for a CLI that is not a model maker', () => {
    expect(modelMarkOf({ provider: 'cli-someone-elses', model: 'space-bunny', name: 'Space-Bunny' })).toBe('unknown')
    expect(modelMarkOf({ provider: 'cli-someone-elses', model: 'big-pickle', name: 'Big Pickle' })).toBe('unknown')
    expect(modelMarkOf({ provider: 'cli-someone-elses', model: 'x1', name: 'X1' })).toBe('unknown')
  })

  it('keeps a provider’s mark when the provider really is the model’s maker', () => {
    expect(modelMarkOf({ provider: 'deepseek-official', model: 'chat', name: 'Chat' })).toBe('deepseek')
    expect(modelMarkOf({ provider: 'cli-claude', model: 'unknown-4', name: 'Unknown 4' })).toBe('claude')
    expect(modelMarkOf({ provider: 'cli-codex', model: 'unknown-4', name: 'Unknown 4' })).toBe('codex')
  })

  it('claims nothing for a provider it knows nothing about', () => {
    expect(modelMarkOf({ provider: 'openrouter', model: 'qwen3.8-max', name: 'Qwen3.8 Max' })).toBeUndefined()
  })

  it('does not mistake words that merely contain the vendor hints', () => {
    expect(modelMarkOf({ provider: 'openrouter', model: 'polk2', name: 'Polk2' })).toBeUndefined()
    expect(modelMarkOf({ provider: 'openrouter', model: 'pro3', name: 'Pro3' })).toBeUndefined()
    expect(modelMarkOf({ provider: 'openrouter', model: 'one-step-guide', name: 'One Step Guide' })).toBeUndefined()
  })
})
