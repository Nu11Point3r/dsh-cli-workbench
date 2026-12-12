/**
 * Which vendor mark a model row shows in the model menu. A CLI may list models from several
 * vendors under one provider, so the mark is read from the model itself and the provider's
 * own mark is only the fallback.
 * @module dsh-cli-workbench/client/model-marks
 */

import { markOf } from './provider-marks.ts'
import type { ProviderMarkId } from './provider-marks.ts'

/** The fields of a row this reads; the id and the display name are matched together. */
export interface ModelIdentity {
  readonly provider: string
  readonly model: string
  readonly name: string
}

// Short family names (K3, o4, Hy4) only count at the start of a word, so `pro3` or
// `polk2` stay unclaimed. These are the makers a CLI may list a model from.
const FAMILIES: readonly (readonly [ProviderMarkId, RegExp])[] = [
  ['deepseek', /deepseek/i],
  ['claude', /claude|(?:^|[\s/_.-])(?:opus|sonnet|haiku)(?:$|[\s/_.-]|\d)/i],
  ['codex', /gpt|codex|openai|(?:^|[\s/_.-])o\d(?:$|[\s/_.-])/i],
]

/** Marks that name a model's maker. A CLI's own brand is not one of them. */
const VENDOR_MARKS: ReadonlySet<ProviderMarkId> = new Set<ProviderMarkId>(['deepseek', 'claude', 'codex'])

/**
 * Pick a model row's mark.
 * @param row - the row's provider, model id and display name.
 * @returns the maker the model is recognised as, else the provider's mark when the provider
 * *is* that maker, else a neutral mark as a placeholder for a CLI's unidentifiable model,
 * else undefined. A CLI's own logo never stands in for the model's maker: an anonymous model
 * has no logo to claim.
 */
export function modelMarkOf({ provider, model, name }: ModelIdentity): ProviderMarkId | undefined {
  const text = `${model} ${name}`
  const family = FAMILIES.find(([, pattern]) => pattern.test(text))
  if (family !== undefined) return family[0]
  const own = markOf(provider)
  if (own === undefined) return undefined
  return VENDOR_MARKS.has(own) ? own : 'unknown'
}
