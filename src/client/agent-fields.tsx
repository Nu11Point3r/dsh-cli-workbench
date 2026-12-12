/**
 * One block of an agent card: its read-only summary, the editor it opens into, and the pair of
 * buttons that store or abandon what was typed. Three blocks make a card — the ACP adapter, the
 * CLI that adapter runs, and the endpoint the CLI talks to (agents-section.tsx).
 * @module dsh-cli-workbench/client/agent-fields
 */

import type { ReactElement, ReactNode } from 'react'
import type { AgentView } from './agents-api.ts'
import type { Draft } from './agents-editor.ts'
import { storedAdapter } from './agents-editor.ts'

const CLASS = 'dsh-cli-workbench-agents'
const ADAPTER_TAG = '适配器'
const CLI_TAG = 'CLI'
const CLI_EMPTY_HINT = '留空时由适配器自己决定（一般是它自带的那份）。'
const BUNDLED_NOTE = '适配器自带'
const MISSING_ADAPTER = '找不到这个命令：启动会失败，先装好它，或下载适配器。'
const MISSING_CLI = '找不到这个文件：适配器会启动失败。'

export interface FieldProps {
  readonly view: AgentView
  readonly draft: Draft
  readonly editing: boolean
  readonly busy: boolean
  readonly onChange: (next: Draft) => void
  readonly onEdit: () => void
  readonly onSave: () => void
  readonly onCancel: () => void
}

/** A path or setting that is set: it is what a start would use. */
function PathValue({
  tag,
  shown,
  note,
  onEdit,
}: {
  readonly tag: string
  readonly shown: string
  readonly note?: string
  readonly onEdit: () => void
}): ReactElement {
  return (
    <span className={`${CLASS}-row`}>
      <span className={`${CLASS}-tag`}>{tag}</span>
      <span className={`${CLASS}-path`}>{shown}</span>
      {note === undefined ? null : <span className={`${CLASS}-note`}>{note}</span>}
      <button type="button" className={`${CLASS}-ghost`} onClick={onEdit}>
        更改
      </button>
    </span>
  )
}

interface PathFieldProps {
  /** The short word in front of the value, telling the blocks apart. */
  readonly tag: string
  readonly ariaLabel: string
  /** The value to show read-only, when it is known. */
  readonly shown: string | undefined
  readonly note?: string
  readonly editing: boolean
  readonly value: string
  readonly placeholder: string
  readonly hint: ReactNode
  readonly dirty: boolean
  readonly busy: boolean
  readonly onEdit: () => void
  readonly onChange: (value: string) => void
  readonly onSave: () => void
  readonly onCancel: () => void
}

/** The save/cancel pair that appears once something changed. */
function FieldActions({
  dirty,
  busy,
  onSave,
  onCancel,
}: {
  readonly dirty: boolean
  readonly busy: boolean
  readonly onSave: () => void
  readonly onCancel: () => void
}): ReactElement | null {
  if (!dirty) return null
  return (
    <span className={`${CLASS}-actions`}>
      <button type="button" className={`${CLASS}-primary`} disabled={busy} onClick={onSave}>
        保存
      </button>
      <button type="button" className={`${CLASS}-ghost`} disabled={busy} onClick={onCancel}>
        取消
      </button>
    </span>
  )
}

/** One single-line block: read-only while it is known, an input while it is being set. */
function PathField({
  tag,
  ariaLabel,
  shown,
  note,
  editing,
  value,
  placeholder,
  hint,
  dirty,
  busy,
  onEdit,
  onChange,
  onSave,
  onCancel,
}: PathFieldProps): ReactElement {
  if (shown !== undefined && !editing) return <PathValue tag={tag} shown={shown} note={note} onEdit={onEdit} />
  return (
    <div className={`${CLASS}-field`}>
      <span className={`${CLASS}-row`}>
        <span className={`${CLASS}-tag`}>{tag}</span>
        <input
          className={`${CLASS}-input`}
          value={value}
          placeholder={placeholder}
          spellCheck={false}
          aria-label={ariaLabel}
          onChange={(event) => onChange(event.target.value)}
        />
        <FieldActions dirty={dirty} busy={busy} onSave={onSave} onCancel={onCancel} />
      </span>
      <p className={`${CLASS}-hint`}>{hint}</p>
    </div>
  )
}

export function AdapterField({
  view,
  draft,
  editing,
  busy,
  onChange,
  onEdit,
  onSave,
  onCancel,
}: FieldProps): ReactElement {
  const { resolved } = view.adapter
  return (
    <PathField
      tag={ADAPTER_TAG}
      ariaLabel={`${view.name} 的适配器`}
      shown={resolved}
      editing={editing}
      value={draft.adapter}
      placeholder={view.adapter.fallback}
      dirty={draft.adapter.trim() !== storedAdapter(view)}
      hint={
        resolved === undefined ? (
          <span className={`${CLASS}-missing`}>{MISSING_ADAPTER}</span>
        ) : (
          <span className={`${CLASS}-found`}>已找到：{resolved}</span>
        )
      }
      busy={busy}
      onEdit={onEdit}
      onChange={(next) => onChange({ ...draft, adapter: next })}
      onSave={onSave}
      onCancel={onCancel}
    />
  )
}

export function CliField({
  view,
  draft,
  editing,
  busy,
  onChange,
  onEdit,
  onSave,
  onCancel,
}: FieldProps): ReactElement | null {
  const cli = view.cli
  if (cli === undefined) return null
  const shown = cli.resolved ?? (cli.value === '' ? cli.detected : undefined)
  return (
    <PathField
      tag={CLI_TAG}
      ariaLabel={`${view.name} 的 CLI 路径`}
      shown={shown}
      note={cli.value === '' && cli.detected !== undefined ? BUNDLED_NOTE : undefined}
      editing={editing}
      value={draft.cli}
      placeholder="留空 = 适配器自己决定"
      dirty={draft.cli.trim() !== cli.value}
      hint={
        cli.value === '' ? (
          CLI_EMPTY_HINT
        ) : cli.resolved === undefined ? (
          <span className={`${CLASS}-missing`}>{MISSING_CLI}</span>
        ) : (
          <span className={`${CLASS}-found`}>已找到：{cli.resolved}</span>
        )
      }
      busy={busy}
      onEdit={onEdit}
      onChange={(next) => onChange({ ...draft, cli: next })}
      onSave={onSave}
      onCancel={onCancel}
    />
  )
}

export function InstallControl({
  view,
  onInstall,
}: {
  readonly view: AgentView
  readonly onInstall: (id: string) => void
}): ReactElement | null {
  const { package: name, install } = view
  if (name === undefined) return null
  return (
    <div className={`${CLASS}-install`}>
      {install.state === 'running' ? (
        <span className={`${CLASS}-notice`}>正在下载 {name}…（npm install，可能要一两分钟）</span>
      ) : (
        <button type="button" className={`${CLASS}-primary`} onClick={() => onInstall(view.id)}>
          下载适配器
        </button>
      )}
      {install.state === 'error' && install.error !== undefined ? (
        <span className={`${CLASS}-error`}>
          {install.error}
          {install.output === undefined ? null : (
            <details>
              <summary>npm 输出</summary>
              <pre className={`${CLASS}-output`}>{install.output}</pre>
            </details>
          )}
        </span>
      ) : null}
    </div>
  )
}
