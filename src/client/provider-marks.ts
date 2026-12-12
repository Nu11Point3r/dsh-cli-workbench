/**
 * Which mark each provider shows, and which provider a session-list row is on.
 * @module dsh-cli-workbench/client/provider-marks
 */

import { CLI_ROUTE_PREFIX, cliRoute } from '../constants.ts'

/**
 * A mark the client can draw. Some name a CLI, some name a model vendor. A model whose maker
 * cannot be read falls back to a neutral mark (`unknown`), and `cli` is the generic CLI
 * one for a CLI with no mark of its own.
 */
export type ProviderMarkId = 'codex' | 'claude' | 'deepseek' | 'unknown' | 'cli'

/** The fields of a session-list row this plugin reads. */
export interface SessionRowValues {
  /** Read by the startup script control, which keeps one list per working directory. */
  readonly cwd?: string | undefined
  readonly projectionValues?: { readonly modelSelection?: unknown } | undefined
}

const OWN_MARKS: ReadonlyMap<string, ProviderMarkId> = new Map<string, ProviderMarkId>([
  [cliRoute('codex'), 'codex'],
  [cliRoute('claude'), 'claude'],
])

/** @returns the CLI routes that have a mark of their own, so a test can check them against the bundled CLIs. */
export function ownMarkRoutes(): readonly string[] {
  return [...OWN_MARKS.keys()]
}

/**
 * Pick a provider's mark.
 * @param provider - a provider route.
 * @returns its mark, or undefined for a provider nothing is known about, since claiming
 * a brand for it would mislabel it. The official DeepSeek route is `deepseek-official`,
 * and people add their own routes to it.
 */
export function markOf(provider: string): ProviderMarkId | undefined {
  const own = OWN_MARKS.get(provider)
  if (own !== undefined) return own
  if (provider.startsWith(CLI_ROUTE_PREFIX)) return 'cli'
  return /deepseek/i.test(provider) ? 'deepseek' : undefined
}

/**
 * The route whose mark stands for everything the harness runs itself: the switcher lists all of
 * those providers as its single `DeepSeek` entry (see choices.ts), so that entry's mark is theirs.
 */
const HARNESS_ROUTE = 'deepseek-official'

function providerIn(selection: unknown): string | undefined {
  const provider = (selection as { provider?: unknown } | null | undefined)?.provider
  return typeof provider === 'string' ? provider : undefined
}

/**
 * Read which provider a session is on. A cold row's cached block may omit any key.
 * @param row - the session's list row, if it has one.
 * @returns the provider the next turn will use, else the one last used.
 */
export function providerOfSession(row: SessionRowValues | undefined): string | undefined {
  const selection = row?.projectionValues?.modelSelection as { next?: unknown; lastUsed?: unknown } | null | undefined
  return providerIn(selection?.next) ?? providerIn(selection?.lastUsed)
}

/**
 * Which route a session row draws its mark from. A CLI's route names the CLI, whether or not its
 * model comes from another vendor; any other route is one the harness runs, whose own name may say
 * nothing (`company-copy`), so the row draws it with the harness entry's mark.
 * @param provider - the route the session row is on.
 * @returns the route whose mark tells the row apart in the list.
 */
export function markRouteOf(provider: string): string {
  return markOf(provider) === undefined ? HARNESS_ROUTE : provider
}
