/**
 * Answers "does this gateway actually answer?" for the settings page's 测试 button: one request
 * to the endpoint's model list, classified so the page can say whether the address is wrong,
 * the key is rejected, or nothing is there at all. Reachability only — no conversation is sent.
 * @module dsh-cli-workbench/connectivity
 */

/** What one probe found. */
type ReachState = 'ok' | 'auth' | 'reachable' | 'unreachable'

export interface ReachResult {
  readonly state: ReachState
  /** A Chinese sentence the settings page can show as it is. */
  readonly message: string
  /** The HTTP status, when there was a response. */
  readonly status?: number
}

/** How the probe sends its request; injected so tests need no network. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

export interface ProbeDeps {
  readonly fetch: FetchLike
  readonly timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 8_000
/** Both shapes are sent: a gateway reads whichever header its API family expects. */
const ANTHROPIC_VERSION = '2023-06-01'

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** The URL a gateway lists its models at, or undefined for something that is not an http URL. */
function modelsUrl(baseUrl: string): string | undefined {
  const trimmed = baseUrl.trim()
  if (!/^https?:\/\//i.test(trimmed)) return undefined
  return `${trimmed.replace(/\/+$/, '')}/v1/models`
}

function describe(status: number): ReachResult {
  if (status === 401 || status === 403) {
    return { state: 'auth', status, message: `已连上，但密钥被拒绝（HTTP ${status}）` }
  }
  if (status === 404) {
    return { state: 'reachable', status, message: '已连上，但这个地址没有 /v1/models（检查地址是否少了路径）' }
  }
  if (status >= 500) {
    return { state: 'reachable', status, message: `已连上，但服务端出错（HTTP ${status}）` }
  }
  return { state: 'reachable', status, message: `已连上（HTTP ${status}）` }
}

/**
 * Probe one endpoint.
 * @param baseUrl - the gateway address a profile names.
 * @param apiKey - its key, when the profile has one.
 * @param deps - the fetch to use, and how long to wait.
 * @returns what the probe found, never a rejection.
 */
export async function probeGateway(baseUrl: string, apiKey: string | undefined, deps: ProbeDeps): Promise<ReachResult> {
  const url = modelsUrl(baseUrl)
  if (url === undefined) return { state: 'unreachable', message: '地址要以 http:// 或 https:// 开头' }
  const headers: Record<string, string> = { accept: 'application/json', 'anthropic-version': ANTHROPIC_VERSION }
  if (apiKey !== undefined && apiKey !== '') {
    headers.authorization = `Bearer ${apiKey}`
    headers['x-api-key'] = apiKey
  }
  try {
    const response = await deps.fetch(url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    })
    if (response.ok) return { state: 'ok', status: response.status, message: '已连接，密钥可用' }
    return describe(response.status)
  } catch (error: unknown) {
    return { state: 'unreachable', message: `连不上：${messageOf(error)}` }
  }
}
