import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const AGENT = /^ {10}- id: (\S+)\n {12}name: (.+)$/gm

describe('the default CLIs', () => {
  it('are Claude Code and Codex CLI, in that order', () => {
    const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
    expect([...patch.matchAll(AGENT)].map(([, id, name]) => [id, name])).toEqual([
      ['claude', 'Claude Code'],
      ['codex', 'Codex CLI'],
    ])
  })
})
