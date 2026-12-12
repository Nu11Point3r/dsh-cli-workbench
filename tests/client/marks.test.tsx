// @vitest-environment jsdom
/// <reference lib="dom" />

import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MarkGlyph, ProviderMark } from '../../src/client/marks.tsx'

afterEach(() => {
  cleanup()
})

function markOn(provider: string, size = 14): SVGSVGElement | null {
  return render(<ProviderMark provider={provider} size={size} />).container.querySelector('svg')
}

describe('ProviderMark', () => {
  it.each([
    // [provider route, mark id, how it is painted]
    ['cli-claude', 'claude', '#D97757'],
    ['deepseek-official', 'deepseek', '#4D6BFE'],
    ['cli-codex', 'codex', 'currentColor'],
    ['cli-someone-elses', 'cli', 'currentColor'],
  ])('draws %s as the %s mark', (provider, mark, paint) => {
    const svg = markOn(provider)
    expect(svg?.getAttribute('data-cli-mark')).toBe(mark)
    expect(svg?.getAttribute('aria-hidden')).toBe('true')
    expect(svg?.querySelectorAll('path').length).toBeGreaterThan(0)
    expect(svg?.outerHTML).toContain(paint)
  })

  it('draws at the requested size', () => {
    const svg = markOn('cli-codex', 20)
    expect(svg?.getAttribute('width')).toBe('20')
    expect(svg?.getAttribute('height')).toBe('20')
  })

  it('draws nothing for a provider nothing is known about', () => {
    expect(markOn('openrouter')).toBeNull()
  })
})

describe('MarkGlyph', () => {
  it('draws a mark by its id', () => {
    const svg = render(<MarkGlyph id="codex" size={14} />).container.querySelector('svg')
    expect(svg?.getAttribute('data-cli-mark')).toBe('codex')
  })

  // A model whose maker cannot be read gets a neutral glyph, never a brand.
  it('draws the neutral glyph for a model it cannot identify', () => {
    const svg = render(<MarkGlyph id="unknown" size={14} />).container.querySelector('svg')
    expect(svg?.getAttribute('data-cli-mark')).toBe('unknown')
    expect(svg?.querySelectorAll('path').length).toBeGreaterThan(0)
    expect(svg?.outerHTML).toContain('currentColor')
  })
})
