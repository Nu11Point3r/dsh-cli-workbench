/**
 * The settings page's 模型 tab, shaped like a provider switcher: each CLI keeps a list of saved
 * endpoints (gateway, key, model), one of them active, and the next CLI process starts on it.
 * When nothing is saved yet the list starts from what the CLI's own config file already says.
 * @module dsh-cli-workbench/client/models-section
 */

import { useState } from 'react'
import type { ReactElement } from 'react'
import { ProviderMark } from './marks.tsx'
import type { AgentsApi, AgentView, ConnectivityResult } from './agents-api.ts'
import { EMPTY_DRAFT, pathsOf, useAgentData, useAgentWrites } from './agents-editor.ts'
import type { Draft, ProfileDraft } from './agents-editor.ts'

const CLASS = 'dsh-cli-workbench-models'
const MARK_SIZE = 16
const EMPTY_HINT = '打开一次设置后，这里会列出每个 CLI 保存的配置；新建一个就能用你自己的网关。'
const SAVED = '已保存，新建会话生效。'
const ADD_LABEL = '新建配置'
const DEFAULT_BASE_URL = '默认地址'
const DEFAULT_MODEL = '默认模型'
const KEY_SET = '密钥已设置'
const NO_KEY = '无密钥'
const CLAUDE_FILE = '~/.claude/settings.json'

export const MODELS_SECTION_STYLES = `
.${CLASS}-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 12px; }
.${CLASS}-card { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: 10px; }
.${CLASS}-head { display: flex; align-items: center; gap: 8px; }
.${CLASS}-name { color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 500; line-height: 20px; }
.${CLASS}-add { margin-left: auto; padding: 2px 8px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: 6px; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; cursor: pointer; }
.${CLASS}-add:hover { color: var(--dsw-alias-label-primary); }
.${CLASS}-row { display: flex; align-items: center; gap: 8px; padding: 6px 0; }
.${CLASS}-row + .${CLASS}-row { border-top: 0.5px solid var(--dsw-alias-border-l2); }
.${CLASS}-radio { flex: 0 0 auto; width: 14px; height: 14px; margin: 0; accent-color: var(--dsw-alias-brand-primary, #4d6bfe); cursor: pointer; }
.${CLASS}-body { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.${CLASS}-title { display: flex; align-items: center; gap: 8px; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px; }
.${CLASS}-active { padding: 0 6px; border-radius: 4px; background: var(--dsw-alias-bg-l2); color: var(--dsw-alias-state-success-primary, #2da44e); font-size: 11px; line-height: 18px; }
.${CLASS}-summary { overflow: hidden; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
.${CLASS}-actions { display: flex; align-items: center; gap: 4px; }
.${CLASS}-ghost { padding: 2px 8px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: 6px; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; cursor: pointer; }
.${CLASS}-ghost:hover { color: var(--dsw-alias-label-primary); }
.${CLASS}-primary { padding: 2px 10px; border: 0.5px solid transparent; border-radius: 6px; background: var(--dsw-alias-brand-primary, #4d6bfe); color: #fff; font-size: 12px; line-height: 18px; cursor: pointer; }
.${CLASS}-primary:disabled, .${CLASS}-ghost:disabled, .${CLASS}-add:disabled { opacity: 0.6; cursor: default; }
.${CLASS}-editor { display: flex; flex-direction: column; gap: 6px; padding: 8px 0 4px 22px; }
.${CLASS}-input { box-sizing: border-box; width: 100%; min-width: 0; padding: 5px 8px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: 6px; background: var(--dsw-alias-bg-l1); color: var(--dsw-alias-label-primary); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; line-height: 18px; }
.${CLASS}-editor-actions { display: flex; align-items: center; gap: 6px; }
.${CLASS}-hint { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.${CLASS}-ok { color: var(--dsw-alias-state-success-primary, #2da44e); font-size: 12px; line-height: 18px; }
.${CLASS}-warn { color: var(--dsw-alias-state-warning-primary, #bf8700); font-size: 12px; line-height: 18px; }
.${CLASS}-bad { color: var(--dsw-alias-state-error-primary, #cf222e); font-size: 12px; line-height: 18px; }
.${CLASS}-error { color: var(--dsw-alias-state-error-primary, #cf222e); }
.${CLASS}-notice { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.${CLASS}-footer { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding-top: 4px; }
`

/** What one endpoint points at, without repeating the whole key. */
function summaryOf(profile: ProfileDraft): string {
  return [
    profile.baseUrl === '' ? DEFAULT_BASE_URL : profile.baseUrl,
    profile.model === '' ? DEFAULT_MODEL : profile.model,
    profile.apiKey === '' ? NO_KEY : KEY_SET,
  ].join(' · ')
}

function ProfileInput({
  label,
  value,
  type,
  onChange,
}: {
  readonly label: string
  readonly value: string
  readonly type: 'text' | 'password'
  readonly onChange: (value: string) => void
}): ReactElement {
  return (
    <input
      className={`${CLASS}-input`}
      value={value}
      type={type}
      spellCheck={false}
      aria-label={label}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}

/** What the last connectivity test said, in the colour the state deserves. */
function ProfileTest({ result }: { readonly result: ConnectivityResult | 'running' | undefined }): ReactElement | null {
  if (result === undefined) return null
  if (result === 'running') return <span className={`${CLASS}-hint`}>测试中…</span>
  const tone = result.state === 'ok' ? 'ok' : result.state === 'unreachable' ? 'bad' : 'warn'
  return <span className={`${CLASS}-${tone}`}>{result.message}</span>
}

/** What a row can do with its endpoint. */
function RowActions({
  busy,
  testing,
  onTest,
  onEdit,
  onDelete,
}: {
  readonly busy: boolean
  readonly testing: boolean
  readonly onTest: () => void
  readonly onEdit: () => void
  readonly onDelete: () => void
}): ReactElement {
  return (
    <span className={`${CLASS}-actions`}>
      <button type="button" className={`${CLASS}-ghost`} disabled={busy || testing} onClick={onTest}>
        测试
      </button>
      <button type="button" className={`${CLASS}-ghost`} disabled={busy} onClick={onEdit}>
        编辑
      </button>
      <button type="button" className={`${CLASS}-ghost`} disabled={busy} onClick={onDelete}>
        删除
      </button>
    </span>
  )
}

/** One saved endpoint: the radio that makes it active, and what it points at. */
function ProfileRow({
  profile,
  active,
  busy,
  test,
  onActivate,
  onEdit,
  onDelete,
  onTest,
}: {
  readonly profile: ProfileDraft
  readonly active: boolean
  readonly busy: boolean
  readonly test: ConnectivityResult | 'running' | undefined
  readonly onActivate: () => void
  readonly onEdit: () => void
  readonly onDelete: () => void
  readonly onTest: () => void
}): ReactElement {
  return (
    <li className={`${CLASS}-row`}>
      <input
        className={`${CLASS}-radio`}
        type="radio"
        checked={active}
        disabled={busy}
        aria-label={`启用 ${profile.name}`}
        onChange={onActivate}
      />
      <span className={`${CLASS}-body`}>
        <span className={`${CLASS}-title`}>
          {profile.name}
          {active ? <span className={`${CLASS}-active`}>使用中</span> : null}
        </span>
        <span className={`${CLASS}-summary`}>{summaryOf(profile)}</span>
        <ProfileTest result={test} />
      </span>
      <RowActions busy={busy} testing={test === 'running'} onTest={onTest} onEdit={onEdit} onDelete={onDelete} />
    </li>
  )
}

/** The fields of one endpoint, and where a save puts them. */
function ProfileEditor({
  draft,
  busy,
  config,
  configFile,
  onChange,
  onSave,
  onCancel,
}: {
  readonly draft: ProfileDraft
  readonly busy: boolean
  readonly config: 'env' | 'codex' | undefined
  readonly configFile: string | undefined
  readonly onChange: (next: ProfileDraft) => void
  readonly onSave: () => void
  readonly onCancel: () => void
}): ReactElement {
  const file = configFile ?? '~/.codex/config.toml'
  return (
    <div className={`${CLASS}-editor`}>
      <ProfileInput label="配置名" value={draft.name} type="text" onChange={(name) => onChange({ ...draft, name })} />
      <ProfileInput
        label="网关地址"
        value={draft.baseUrl}
        type="text"
        onChange={(baseUrl) => onChange({ ...draft, baseUrl })}
      />
      <ProfileInput
        label="API Key"
        value={draft.apiKey}
        type="password"
        onChange={(apiKey) => onChange({ ...draft, apiKey })}
      />
      <ProfileInput label="模型" value={draft.model} type="text" onChange={(model) => onChange({ ...draft, model })} />
      <p className={`${CLASS}-hint`}>
        {config === 'codex'
          ? `保存后直接改写 ${file}（会先备份成 .bak-cli-workbench），新会话生效。`
          : `保存后这些值在下一个会话启动时传给 CLI，不改 ${CLAUDE_FILE}。`}
      </p>
      <span className={`${CLASS}-editor-actions`}>
        <button type="button" className={`${CLASS}-primary`} disabled={busy} onClick={onSave}>
          保存
        </button>
        <button type="button" className={`${CLASS}-ghost`} disabled={busy} onClick={onCancel}>
          取消
        </button>
      </span>
    </div>
  )
}

/** The saved endpoints, in the order they were added. */
function ProfileList({
  draft,
  activeId,
  busy,
  tests,
  onActivate,
  onEdit,
  onDelete,
  onTest,
}: {
  readonly draft: Draft
  readonly activeId: string | undefined
  readonly busy: boolean
  readonly tests: Readonly<Record<string, ConnectivityResult | 'running'>>
  readonly onActivate: (id: string) => void
  readonly onEdit: (profile: ProfileDraft) => void
  readonly onDelete: (id: string) => void
  readonly onTest: (profile: ProfileDraft) => void
}): ReactElement {
  return (
    <ul className={`${CLASS}-list`}>
      {draft.profiles.map((profile) => (
        <ProfileRow
          key={profile.id}
          profile={profile}
          active={profile.id === activeId}
          busy={busy}
          test={tests[profile.id]}
          onActivate={() => onActivate(profile.id)}
          onEdit={() => onEdit(profile)}
          onDelete={() => onDelete(profile.id)}
          onTest={() => onTest(profile)}
        />
      ))}
    </ul>
  )
}

interface CardEditing {
  readonly editing: ProfileDraft | undefined
  readonly startNew: () => void
  readonly edit: (profile: ProfileDraft) => void
  readonly save: () => void
  readonly cancel: () => void
  readonly remove: (id: string) => void
  readonly activate: (id: string) => void
}

/** The add, edit, delete and switch actions of one card, each stored right away. */
function useCardEditing(draft: Draft, onSave: (next: Draft) => Promise<void>): CardEditing {
  const [editing, setEditing] = useState<ProfileDraft | undefined>(undefined)
  const activeId = draft.activeProfile === '' ? draft.profiles[0]?.id : draft.activeProfile
  const commit = (next: Draft): void => {
    setEditing(undefined)
    void onSave(next)
  }
  const save = (): void => {
    if (editing === undefined) return
    const exists = draft.profiles.some((profile) => profile.id === editing.id)
    const profiles = exists
      ? draft.profiles.map((profile) => (profile.id === editing.id ? editing : profile))
      : [...draft.profiles, editing]
    commit({ ...draft, profiles, activeProfile: activeId ?? editing.id })
  }
  return {
    editing,
    startNew: () => {
      setEditing({ id: `p-${Date.now().toString(36)}`, name: '', baseUrl: '', apiKey: '', model: '' })
    },
    edit: setEditing,
    save,
    cancel: () => {
      setEditing(undefined)
    },
    remove: (id) => {
      const profiles = draft.profiles.filter((profile) => profile.id !== id)
      commit({ ...draft, profiles, activeProfile: profiles[0]?.id ?? '' })
    },
    activate: (id) => {
      commit({ ...draft, activeProfile: id })
    },
  }
}

interface CardProps {
  readonly view: AgentView
  readonly draft: Draft
  readonly busy: boolean
  readonly onSave: (next: Draft) => Promise<void>
  readonly onTest: (profile: ProfileDraft) => Promise<ConnectivityResult>
}

function ProviderCard({ view, draft, busy, onSave, onTest }: CardProps): ReactElement {
  const edit = useCardEditing(draft, onSave)
  const [tests, setTests] = useState<Readonly<Record<string, ConnectivityResult | 'running'>>>({})
  const test = (profile: ProfileDraft): void => {
    setTests((current) => ({ ...current, [profile.id]: 'running' }))
    void onTest(profile).then((result) => {
      setTests((current) => ({ ...current, [profile.id]: result }))
    })
  }
  const activeId = draft.activeProfile === '' ? draft.profiles[0]?.id : draft.activeProfile
  return (
    <li className={`${CLASS}-card`} aria-label={view.name}>
      <div className={`${CLASS}-head`}>
        <ProviderMark provider={`cli-${view.id}`} size={MARK_SIZE} />
        <span className={`${CLASS}-name`}>{view.name}</span>
        <button type="button" className={`${CLASS}-add`} disabled={busy} onClick={edit.startNew}>
          {ADD_LABEL}
        </button>
      </div>
      {draft.profiles.length === 0 && edit.editing === undefined ? (
        <p className={`${CLASS}-hint`}>还没有保存的配置；新建一个，就能用你自己的网关。</p>
      ) : (
        <ProfileList
          draft={draft}
          activeId={activeId}
          busy={busy}
          tests={tests}
          onActivate={edit.activate}
          onEdit={edit.edit}
          onDelete={edit.remove}
          onTest={test}
        />
      )}
      {edit.editing === undefined ? null : (
        <ProfileEditor
          draft={edit.editing}
          busy={busy}
          config={view.config}
          configFile={view.configFile}
          onChange={edit.edit}
          onSave={edit.save}
          onCancel={edit.cancel}
        />
      )}
    </li>
  )
}

/**
 * @param props.api - the agents route, bound to the page's fetch.
 * @returns the 模型 tab.
 */
export function ModelsSection({ api }: { readonly api: AgentsApi }): ReactElement {
  const data = useAgentData(api)
  const writes = useAgentWrites(api, data)

  if (!data.loaded) return <p className={`${CLASS}-hint`}>{data.error ?? EMPTY_HINT}</p>

  const save = async (view: AgentView, next: Draft): Promise<void> => {
    const drafts = { ...data.drafts, [view.id]: next }
    data.setDrafts(drafts)
    await writes.save(pathsOf(drafts), SAVED)
  }

  return (
    <div>
      {data.views.length === 0 ? <p className={`${CLASS}-hint`}>{EMPTY_HINT}</p> : null}
      <ul className={`${CLASS}-list`}>
        {data.views.map((view) => (
          <ProviderCard
            key={view.id}
            view={view}
            draft={data.drafts[view.id] ?? EMPTY_DRAFT}
            busy={writes.busy}
            onSave={(next) => save(view, next)}
            onTest={(profile) => api.test(profile.baseUrl, profile.apiKey)}
          />
        ))}
      </ul>
      <div className={`${CLASS}-footer`}>
        {writes.notice === undefined ? null : <span className={`${CLASS}-notice`}>{writes.notice}</span>}
        {data.error === undefined ? null : <span className={`${CLASS}-error`}>{data.error}</span>}
      </div>
    </div>
  )
}
