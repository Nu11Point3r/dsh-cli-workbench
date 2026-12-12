// @vitest-environment jsdom
/// <reference lib="dom" />

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PLUGIN_VERSION, SETTINGS_ABOUT_STYLES, SettingsAbout } from '../../src/client/settings-about.tsx'

afterEach(() => {
  cleanup()
})

/** The repository's web page, from package.json's `repository.url` (`git+https://….git`). */
function packageRepositoryPage(): string {
  // Vitest runs from the repository root; under jsdom import.meta.url is not a file: URL.
  const manifest: unknown = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8'))
  const repository: unknown =
    typeof manifest === 'object' && manifest !== null && 'repository' in manifest ? manifest.repository : undefined
  const url: unknown =
    typeof repository === 'object' && repository !== null && 'url' in repository ? repository.url : undefined
  if (typeof url !== 'string') throw new Error('package.json: repository.url must be a string')
  return url.replace(/^git\+/, '').replace(/\.git$/, '')
}

describe('SettingsAbout', () => {
  it('shows the version, outside the build as a development build', () => {
    // Only the client build defines the version; tests run the source directly.
    expect(PLUGIN_VERSION).toBe('开发版')
    const { container } = render(<SettingsAbout />)
    expect(screen.getByText('开发版').parentElement?.textContent).toBe('版本开发版')
    expect(container.querySelectorAll('.dsh-cli-workbench-about-pill')).toHaveLength(2)
    expect(SETTINGS_ABOUT_STYLES).toContain('.dsh-cli-workbench-about')
  })

  // The pill is this plugin's own repository, the one package.json publishes to npm.
  it("links to this plugin's repository in a new window", () => {
    render(<SettingsAbout />)
    const link = screen.getByRole('link', { name: 'GitHub' })
    expect(packageRepositoryPage()).toBe('https://github.com/Nu11Point3r/dsh-cli-workbench')
    expect(link.getAttribute('href')).toBe(packageRepositoryPage())
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noreferrer')
  })

  it('turns the version pill into a link to a newer release', async () => {
    const url = 'https://github.com/Nu11Point3r/dsh-cli-workbench/releases/tag/v1.0.2'
    const { container } = render(<SettingsAbout checkUpdate={() => Promise.resolve({ version: '1.0.2', url })} />)
    const link = await screen.findByRole('link', { name: '有新版本 v1.0.2，查看更新说明' })
    expect(link.getAttribute('href')).toBe(url)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noreferrer')
    expect(link.getAttribute('title')).toBeNull()
    expect(link.textContent).toBe('版本开发版↑ v1.0.2')
    expect(container.querySelectorAll('.dsh-cli-workbench-about-pill')).toHaveLength(2)
  })

  it('keeps the plain version pill when there is no newer release', async () => {
    const checkUpdate = vi.fn(() => Promise.resolve(undefined))
    render(<SettingsAbout checkUpdate={checkUpdate} />)
    await waitFor(() => {
      expect(checkUpdate).toHaveBeenCalled()
    })
    expect(screen.queryByRole('link', { name: /有新版本/ })).toBeNull()
    expect(screen.getByText('开发版').parentElement?.tagName).toBe('SPAN')
  })

  it('ignores an answer that arrives after the page closed', async () => {
    let resolve: (value: undefined) => void = () => undefined
    const pending = new Promise<undefined>((done) => {
      resolve = done
    })
    const { unmount } = render(<SettingsAbout checkUpdate={() => pending} />)
    unmount()
    resolve(undefined)
    await expect(pending).resolves.toBeUndefined()
  })
})
