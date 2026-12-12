/**
 * The settings page's CLI 与适配器 tab. Each configured agent is a card: the ACP adapter a new
 * process would run, the CLI that adapter drives, the endpoint that CLI talks to, and a
 * download for an adapter that cannot be found. A block that is set is shown as it is; changing
 * it opens the field, and its own 保存 button appears once the text differs from what is stored.
 * @module dsh-cli-workbench/client/agents-section
 */

import { useState } from 'react'
import type { ReactElement } from 'react'
import { AdapterField, CliField, InstallControl } from './agent-fields.tsx'
import type { FieldProps } from './agent-fields.tsx'
import type { AgentsApi, AgentView } from './agents-api.ts'
import { EMPTY_DRAFT, useAgentData, useAgentEdits, useAgentWrites } from './agents-editor.ts'
import type { Draft, Drafts, FieldName } from './agents-editor.ts'
import { ProviderMark } from './marks.tsx'

const CLASS = 'dsh-cli-workbench-agents'
const MARK_SIZE = 16
const RESET_NOTICE = '已恢复默认路径。'
const LOADING = '正在读取…'
const READY = '已就绪'
const NOT_READY = '未找到适配器'

export const AGENTS_SECTION_STYLES = `
.${CLASS}-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 12px; }
.${CLASS}-card { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: 10px; }
.${CLASS}-head { display: flex; align-items: center; gap: 8px; }
.${CLASS}-mark { display: inline-flex; align-items: center; }
.${CLASS}-name { color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 500; line-height: 20px; }
.${CLASS}-badge { margin-left: auto; font-size: 11px; line-height: 18px; }
.${CLASS}-badge.ok { color: var(--dsw-alias-state-success-primary, #2da44e); }
.${CLASS}-badge.warn { color: var(--dsw-alias-state-warning-primary, #bf8700); }
.${CLASS}-paths { display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; border-radius: 8px; background: var(--dsw-alias-bg-l2, rgba(127, 127, 127, 0.07)); }
.${CLASS}-field { display: flex; flex-direction: column; gap: 4px; }
.${CLASS}-row { display: grid; grid-template-columns: 44px minmax(0, 1fr) auto; align-items: center; gap: 8px; }
.${CLASS}-tag { color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-size: 11px; line-height: 18px; }
.${CLASS}-path { color: var(--dsw-alias-label-primary); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; line-height: 18px; word-break: break-all; }
.${CLASS}-note { justify-self: start; padding: 0 6px; border-radius: 4px; background: var(--dsw-alias-bg-l1); color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 18px; }
.${CLASS}-stack { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.${CLASS}-input { box-sizing: border-box; width: 100%; min-width: 0; padding: 5px 8px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: 6px; background: var(--dsw-alias-bg-l1); color: var(--dsw-alias-label-primary); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; line-height: 18px; }
.${CLASS}-input:focus { outline: 1px solid var(--dsw-alias-brand-primary, #4d6bfe); outline-offset: -1px; }
.${CLASS}-actions { display: flex; align-items: center; gap: 6px; }
.${CLASS}-primary, .${CLASS}-ghost { flex: 0 0 auto; padding: 3px 10px; border-radius: 6px; font-size: 12px; line-height: 18px; cursor: pointer; }
.${CLASS}-primary { border: 0.5px solid transparent; background: var(--dsw-alias-brand-primary, #4d6bfe); color: #fff; }
.${CLASS}-ghost { border: 0.5px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-secondary); }
.${CLASS}-ghost:hover { color: var(--dsw-alias-label-primary); }
.${CLASS}-primary:disabled, .${CLASS}-ghost:disabled { opacity: 0.6; cursor: default; }
.${CLASS}-hint { margin: 0; padding-left: 52px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; word-break: break-all; }
.${CLASS}-found { color: var(--dsw-alias-state-success-primary, #2da44e); }
.${CLASS}-missing { color: var(--dsw-alias-state-warning-primary, #bf8700); }
.${CLASS}-error { color: var(--dsw-alias-state-error-primary, #cf222e); }
.${CLASS}-notice { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.${CLASS}-install { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.${CLASS}-footer { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding-top: 4px; }
.${CLASS}-output { max-height: 160px; margin: 4px 0 0; overflow: auto; padding: 8px; border-radius: 6px; background: var(--dsw-alias-bg-l2); color: var(--dsw-alias-label-secondary); font-size: 11px; white-space: pre-wrap; word-break: break-all; }
`

interface RowProps {
  readonly view: AgentView
  readonly draft: Draft
  readonly editing: ReadonlySet<string>
  readonly busy: boolean
  readonly onEdit: (key: string) => void
  readonly onChange: (id: string, next: Draft) => void
  readonly onSave: (id: string) => void
  readonly onCancel: (id: string, field: FieldName) => void
  readonly onInstall: (id: string) => void
}

type RowState = Pick<RowProps, 'view' | 'draft' | 'editing' | 'busy'>
type RowActions = Pick<RowProps, 'onEdit' | 'onChange' | 'onSave' | 'onCancel'>

/** The three blocks of one card, each wired to the row's actions and its own edit key. */
function fieldsOf({ view, draft, editing, busy }: RowState, actions: RowActions): readonly FieldProps[] {
  const base: FieldProps = {
    view,
    draft,
    editing: false,
    busy,
    onChange: (next) => actions.onChange(view.id, next),
    onEdit: () => undefined,
    onSave: () => actions.onSave(view.id),
    onCancel: () => undefined,
  }
  const of = (name: FieldName): FieldProps => ({
    ...base,
    editing: editing.has(`${view.id}:${name}`),
    onEdit: () => actions.onEdit(`${view.id}:${name}`),
    onCancel: () => actions.onCancel(view.id, name),
  })
  return [of('adapter'), of('cli')]
}

function AgentRow({
  view,
  draft,
  editing,
  busy,
  onEdit,
  onChange,
  onSave,
  onCancel,
  onInstall,
}: RowProps): ReactElement {
  const [adapterField, cliField] = fieldsOf({ view, draft, editing, busy }, { onEdit, onChange, onSave, onCancel })
  const ready = view.adapter.resolved !== undefined
  return (
    <li className={`${CLASS}-card`} aria-label={view.name}>
      <div className={`${CLASS}-head`}>
        <span className={`${CLASS}-mark`}>
          <ProviderMark provider={`cli-${view.id}`} size={MARK_SIZE} />
        </span>
        <span className={`${CLASS}-name`}>{view.name}</span>
        <span className={`${CLASS}-badge ${ready ? 'ok' : 'warn'}`}>{ready ? READY : NOT_READY}</span>
      </div>
      <div className={`${CLASS}-paths`}>
        {adapterField === undefined ? null : <AdapterField {...adapterField} />}
        {cliField === undefined ? null : <CliField {...cliField} />}
      </div>
      {ready ? null : <InstallControl view={view} onInstall={onInstall} />}
    </li>
  )
}

interface ListProps {
  readonly views: readonly AgentView[]
  readonly drafts: Drafts
  readonly editing: ReadonlySet<string>
  readonly busy: boolean
  readonly onEdit: (key: string) => void
  readonly onChange: (id: string, next: Draft) => void
  readonly onSave: (id: string) => void
  readonly onCancel: (id: string, field: FieldName) => void
  readonly onInstall: (id: string) => void
}

function AgentList({
  views,
  drafts,
  editing,
  busy,
  onEdit,
  onChange,
  onSave,
  onCancel,
  onInstall,
}: ListProps): ReactElement {
  return (
    <ul className={`${CLASS}-list`}>
      {views.map((view) => (
        <AgentRow
          key={view.id}
          view={view}
          draft={drafts[view.id] ?? EMPTY_DRAFT}
          editing={editing}
          busy={busy}
          onEdit={onEdit}
          onChange={onChange}
          onSave={onSave}
          onCancel={onCancel}
          onInstall={onInstall}
        />
      ))}
    </ul>
  )
}

function Footer({
  busy,
  notice,
  error,
  onReset,
}: {
  readonly busy: boolean
  readonly notice: string | undefined
  readonly error: string | undefined
  readonly onReset: () => void
}): ReactElement {
  return (
    <div className={`${CLASS}-footer`}>
      <button type="button" className={`${CLASS}-ghost`} disabled={busy} onClick={onReset}>
        恢复默认
      </button>
      {notice === undefined ? null : <span className={`${CLASS}-notice`}>{notice}</span>}
      {error === undefined ? null : <span className={`${CLASS}-error`}>{error}</span>}
    </div>
  )
}

/**
 * @param props.api - the agents route, bound to the page's fetch.
 * @returns the CLI 与适配器 tab.
 */
export function AgentsSection({ api }: { readonly api: AgentsApi }): ReactElement {
  const data = useAgentData(api)
  const writes = useAgentWrites(api, data)
  const [editing, setEditing] = useState<ReadonlySet<string>>(new Set())
  const edits = useAgentEdits(data, writes, setEditing)

  if (!data.loaded) return <p className={`${CLASS}-hint`}>{data.error ?? LOADING}</p>

  return (
    <div>
      <AgentList
        views={data.views}
        drafts={data.drafts}
        editing={editing}
        busy={writes.busy}
        onEdit={edits.start}
        onChange={(id, next) => data.setDrafts((current) => ({ ...current, [id]: next }))}
        onSave={(id) => void edits.save(id)}
        onCancel={edits.cancel}
        onInstall={(id) => void writes.install(id)}
      />
      <Footer
        busy={writes.busy}
        notice={writes.notice}
        error={data.error}
        onReset={() => void writes.save({}, RESET_NOTICE)}
      />
    </div>
  )
}
