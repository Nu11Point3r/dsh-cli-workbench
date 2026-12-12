/**
 * The little HTTP JSON plumbing the plugin's own routes share: a body reader with a hard
 * size limit, and a writer that keeps answers out of every cache.
 * @module dsh-cli-workbench/http-json
 */

import type { IncomingMessage, ServerResponse } from 'node:http'

/** A request body is a few small fields; anything larger is not one this plugin takes. */
const MAX_BODY_BYTES = 8 * 1024

/** Thrown by `readJson` when the body is over the limit. */
export class BodyTooLarge extends Error {
  override name = 'BodyTooLarge'
}

/** Write one JSON answer, uncached. */
export function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers })
  res.end(JSON.stringify(payload))
}

/**
 * Read one JSON request body.
 * @throws BodyTooLarge when it is over `MAX_BODY_BYTES`.
 */
export async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += buffer.length
    if (size > MAX_BODY_BYTES) throw new BodyTooLarge('请求内容过大')
    chunks.push(buffer)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
