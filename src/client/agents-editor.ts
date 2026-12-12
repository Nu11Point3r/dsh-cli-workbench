/**
 * The state behind the CLI 与适配器 tab: the agent list, the text being edited, the writes back
 * to the route, and an install poll. Kept apart from the rendering so neither file has to know
 * the other's details.
 * @module dsh-cli-workbench/client/agents-editor
 */

import { useCallback, useEffect, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { AgentPathsById, AgentProfilePaths, AgentsApi, AgentView } from './agents-api.ts'

const POLL_MS = 1_200
const SAVE_NOTICE = '已保存，新建会话生效。'

/** One saved endpoint, as editable text. */
export interface ProfileDraft {
  readonly id: string
  readonly name: string
  readonly baseUrl: string
  readonly apiKey: string
  readonly model: string
}

/** One agent's fields, as text. */
export interface Draft {
  readonly adapter: string
  readonly cli: string
  readonly profiles: readonly ProfileDraft[]
  readonly activeProfile: string
}

/** Those fields, by agent id. */
export type Drafts = Readonly<Record<string, Draft>>

/** A field that has never been filled in. */
export const EMPTY_DRAFT: Draft = { adapter: '', cli: '', profiles: [], activeProfile: '' }

/** The stored override, as editable text; empty means the configured default. */
export function storedAdapter(view: AgentView): string {
  return view.adapter.value === view.adapter.fallback ? '' : view.adapter.value
}

/** The stored endpoints, as editable text. */
function storedProfiles(view: AgentView): readonly ProfileDraft[] {
  return (view.profiles ?? []).map((profile) => ({
    id: profile.id,
    name: profile.name,
    baseUrl: profile.baseUrl,
    apiKey: profile.apiKey,
    model: profile.model,
  }))
}

/** The stored overrides, as editable text. */
function draftsOf(views: readonly AgentView[]): Drafts {
  const entries = views.map(
    (view) =>
      [
        view.id,
        {
          adapter: storedAdapter(view),
          cli: view.cli?.value ?? '',
          profiles: storedProfiles(view),
          activeProfile: view.activeProfile ?? '',
        },
      ] as const,
  )
  return Object.fromEntries(entries)
}

/** The endpoint a save would send: text trimmed, empty values left out. */
function profileOf(draft: ProfileDraft): AgentProfilePaths | undefined {
  const name = draft.name.trim()
  if (name === '') return undefined
  const baseUrl = draft.baseUrl.trim()
  const apiKey = draft.apiKey.trim()
  const model = draft.model.trim()
  return {
    id: draft.id,
    name,
    ...(baseUrl === '' ? {} : { baseUrl }),
    ...(apiKey === '' ? {} : { apiKey }),
    ...(model === '' ? {} : { model }),
  }
}

/** The fields as the route takes them: empty values and empty groups are left out. */
export function pathsOf(drafts: Drafts): AgentPathsById {
  const entries = Object.entries(drafts).flatMap(([id, draft]) => {
    const adapter = draft.adapter.trim()
    const cli = draft.cli.trim()
    const profiles = draft.profiles.flatMap((entry) => {
      const profile = profileOf(entry)
      return profile === undefined ? [] : [profile]
    })
    const active = profiles.find((profile) => profile.id === draft.activeProfile)?.id ?? profiles[0]?.id
    if (adapter === '' && cli === '' && profiles.length === 0) return []
    return [
      [
        id,
        {
          ...(adapter === '' ? {} : { adapter }),
          ...(cli === '' ? {} : { cli }),
          ...(profiles.length === 0 ? {} : { profiles }),
          ...(active === undefined ? {} : { activeProfile: active }),
        },
      ] as const,
    ]
  })
  return Object.fromEntries(entries)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export interface AgentData {
  readonly views: readonly AgentView[]
  readonly drafts: Drafts
  readonly loaded: boolean
  readonly error: string | undefined
  readonly setViews: Dispatch<SetStateAction<readonly AgentView[]>>
  readonly setDrafts: Dispatch<SetStateAction<Drafts>>
  readonly setError: Dispatch<SetStateAction<string | undefined>>
}

interface LoadSetters {
  readonly setViews: Dispatch<SetStateAction<readonly AgentView[]>>
  readonly setDrafts: Dispatch<SetStateAction<Drafts>>
  readonly setLoaded: Dispatch<SetStateAction<boolean>>
  readonly setError: Dispatch<SetStateAction<string | undefined>>
}

/** Read the list once, when the tab opens. */
function useAgentLoad(api: AgentsApi, { setViews, setDrafts, setLoaded, setError }: LoadSetters): void {
  useEffect(() => {
    let live = true
    api.read().then(
      (next) => {
        if (!live) return
        setViews(next)
        setDrafts(draftsOf(next))
        setLoaded(true)
      },
      (reason: unknown) => {
        if (live) setError(messageOf(reason))
      },
    )
    return () => {
      live = false
    }
  }, [api, setViews, setDrafts, setLoaded, setError])
}

/** Follow an install while one is running: the route's state is the only progress it reports. */
function useInstallPoll(
  api: AgentsApi,
  installing: boolean,
  apply: (next: readonly AgentView[]) => void,
  setError: Dispatch<SetStateAction<string | undefined>>,
): void {
  useEffect(() => {
    if (!installing) return undefined
    const timer = setInterval(() => {
      api.read().then(apply, (reason: unknown) => {
        setError(messageOf(reason))
      })
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [installing, api, apply, setError])
}

/** The list, the edited text, and a poll that keeps an install's progress current. */
export function useAgentData(api: AgentsApi): AgentData {
  const [views, setViews] = useState<readonly AgentView[]>([])
  const [drafts, setDrafts] = useState<Drafts>({})
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  useAgentLoad(api, { setViews, setDrafts, setLoaded, setError })

  /** After an install the row's own path follows; fields being edited elsewhere stay as typed. */
  const apply = useCallback(
    (next: readonly AgentView[]): void => {
      setViews(next)
      setDrafts((current) => {
        const updated = { ...current }
        for (const view of next) {
          if (view.install.state !== 'done' || view.adapter.value === view.adapter.fallback) continue
          updated[view.id] = { ...(updated[view.id] ?? EMPTY_DRAFT), adapter: view.adapter.value }
        }
        return updated
      })
    },
    [setViews, setDrafts],
  )

  useInstallPoll(
    api,
    views.some((view) => view.install.state === 'running'),
    apply,
    setError,
  )

  return { views, drafts, loaded, error, setViews, setDrafts, setError }
}

export interface AgentWrites {
  readonly busy: boolean
  readonly notice: string | undefined
  /**
   * Store the paths; `saved` names the row that was saved, so edits still open in other rows
   * are left alone instead of being overwritten by the route's answer.
   * @returns whether the route accepted the paths.
   */
  readonly save: (paths: AgentPathsById, done: string, saved?: string) => Promise<boolean>
  readonly install: (id: string) => Promise<void>
}

/** Writing the fields back, and starting an install. */
export function useAgentWrites(api: AgentsApi, { setViews, setDrafts, setError }: AgentData): AgentWrites {
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | undefined>(undefined)

  const save = async (paths: AgentPathsById, done: string, saved?: string): Promise<boolean> => {
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      const next = await api.save(paths)
      setViews(next)
      setDrafts((current) => {
        const stored = draftsOf(next)
        if (saved === undefined) return stored
        return { ...stored, ...current, [saved]: stored[saved] ?? EMPTY_DRAFT }
      })
      setNotice(done)
      return true
    } catch (reason: unknown) {
      setError(messageOf(reason))
      return false
    } finally {
      setBusy(false)
    }
  }

  const install = async (id: string): Promise<void> => {
    setError(undefined)
    setNotice(undefined)
    try {
      const status = await api.install(id)
      setViews((current) => current.map((view) => (view.id === id ? { ...view, install: status } : view)))
    } catch (reason: unknown) {
      setError(messageOf(reason))
    }
  }

  return { busy, notice, save, install }
}

/** One editable block of an agent card. */
export type FieldName = 'adapter' | 'cli'

export interface AgentEdits {
  /** Open one field for writing. */
  readonly start: (key: string) => void
  /** Store what is on screen, and close the field when the route accepted it. */
  readonly save: (id: string) => Promise<void>
  /** Put one field back to what is stored. */
  readonly cancel: (id: string, field: FieldName) => void
}

/** Opening, saving and abandoning one field. A save sends every field, as the route replaces them. */
export function useAgentEdits(
  data: AgentData,
  writes: AgentWrites,
  setEditing: Dispatch<SetStateAction<ReadonlySet<string>>>,
): AgentEdits {
  const close = (id: string): void => {
    setEditing((current) => new Set([...current].filter((key) => !key.startsWith(`${id}:`))))
  }
  const start = (key: string): void => setEditing((current) => new Set([...current, key]))
  const save = async (id: string): Promise<void> => {
    // Other rows are sent as they are stored, so their open edits stay unsaved and untouched.
    const paths = pathsOf({ ...draftsOf(data.views), [id]: data.drafts[id] ?? EMPTY_DRAFT })
    if (await writes.save(paths, SAVE_NOTICE, id)) close(id)
  }
  const cancel = (id: string, field: FieldName): void => {
    const view = data.views.find((candidate) => candidate.id === id)
    if (view === undefined) return
    const draft = data.drafts[id] ?? EMPTY_DRAFT
    const reset =
      field === 'adapter' ? { ...draft, adapter: storedAdapter(view) } : { ...draft, cli: view.cli?.value ?? '' }
    data.setDrafts((current) => ({ ...current, [id]: reset }))
    close(id)
  }
  return { start, save, cancel }
}
