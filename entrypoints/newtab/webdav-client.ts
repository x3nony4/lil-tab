import type {
  PortableConfig,
  WebDavConnectionInput,
} from './portable-config'

import {
  arePortableConfigsEqual,
  getWebDavConfigFileUrl,
  parsePortableConfigJson,
  serializePortableConfig,
} from './portable-config'
import { parseStrongWebDavEtag } from './webdav-etag'

export const WEBDAV_REQUEST_TIMEOUT_MS = 10_000
export const WEBDAV_CONFIG_MAX_BYTES = 8 * 1024 * 1024

export type WebDavFetch = (input: string, init: RequestInit) => Promise<Response>

export type WebDavReadFailureReason
  = | 'authentication'
    | 'forbidden'
    | 'invalid-etag'
    | 'invalid-document'
    | 'invalid-json'
    | 'network'
    | 'server'
    | 'timeout'
    | 'unsupported-etag'
    | 'unsupported-format'
    | 'unsupported-version'

export type WebDavWriteFailureReason
  = | WebDavReadFailureReason
    | 'conflict'
    | 'precondition-failed'
    | 'remote-missing'

export type WebDavFailureReason
  = WebDavWriteFailureReason

export type WebDavReadResult
  = | { status: 'found', document: PortableConfig, etag: string }
    | { status: 'not-modified', etag: string }
    | { status: 'missing' }
    | { status: 'failure', reason: WebDavReadFailureReason }

export type WebDavWritePrecondition
  = | { kind: 'create' }
    | { kind: 'replace', etag: string }

export type WebDavWriteResult
  = | { status: 'written', etag: string }
    | { status: 'failure', reason: WebDavWriteFailureReason }

export interface WebDavWriteRequest extends WebDavConnectionInput {
  document: PortableConfig
  precondition: WebDavWritePrecondition
}

export interface WebDavReadOptions {
  ifNoneMatch?: string
}

export interface WebDavClient {
  readConfig: (
    connection: WebDavConnectionInput,
    options?: WebDavReadOptions,
  ) => Promise<WebDavReadResult>
  writeConfig: (request: WebDavWriteRequest) => Promise<WebDavWriteResult>
}

export interface WebDavClientOptions {
  fetch?: WebDavFetch
  timeoutMs?: number
}

interface FetchResult {
  bytes: Uint8Array
  response: Response
}

type FetchOutcome
  = | { status: 'success', value: FetchResult }
    | { status: 'failure', reason: 'network' | 'timeout' | 'server' }

export function createWebDavClient(options: WebDavClientOptions = {}): WebDavClient {
  const fetchImpl = options.fetch ?? defaultFetch
  const timeoutMs = options.timeoutMs ?? WEBDAV_REQUEST_TIMEOUT_MS

  async function readConfig(
    connection: WebDavConnectionInput,
    options: WebDavReadOptions = {},
  ): Promise<WebDavReadResult> {
    if (options.ifNoneMatch !== undefined) {
      const precondition = parseStrongWebDavEtag(options.ifNoneMatch)
      if (!precondition.valid) {
        return {
          status: 'failure',
          reason: precondition.reason,
        }
      }
    }

    const outcome = await requestFile(connection, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(options.ifNoneMatch === undefined
          ? {}
          : {
              'If-None-Match': options.ifNoneMatch,
            }),
      },
    }, fetchImpl, timeoutMs)
    if (outcome.status === 'failure') {
      return outcome.reason === 'server'
        ? { status: 'failure', reason: 'server' }
        : outcome
    }

    const { response, bytes } = outcome.value
    if (response.status === 401) {
      return { status: 'failure', reason: 'authentication' }
    }
    if (response.status === 403) {
      return { status: 'failure', reason: 'forbidden' }
    }
    if (response.status === 404) {
      return { status: 'missing' }
    }
    if (response.status === 304) {
      if (options.ifNoneMatch === undefined) {
        return { status: 'failure', reason: 'server' }
      }
      const etag = parseStrongWebDavEtag(
        response.headers.get('etag') ?? options.ifNoneMatch,
      )
      return etag.valid
        ? {
            status: 'not-modified',
            etag: etag.value,
          }
        : {
            status: 'failure',
            reason: etag.reason,
          }
    }
    if (!isSuccessful(response.status)) {
      return { status: 'failure', reason: 'server' }
    }

    const decoded = decodeRemoteJson(bytes)
    if (decoded === undefined) {
      return { status: 'failure', reason: 'invalid-json' }
    }

    const parsed = parsePortableConfigJson(decoded)
    if (parsed.status !== 'valid') {
      return {
        status: 'failure',
        reason: parsed.status,
      }
    }

    const etag = parseStrongWebDavEtag(response.headers.get('etag'))
    if (!etag.valid) {
      return { status: 'failure', reason: etag.reason }
    }

    return {
      status: 'found',
      document: parsed.config,
      etag: etag.value,
    }
  }

  async function writeConfig(request: WebDavWriteRequest): Promise<WebDavWriteResult> {
    if (request.precondition.kind === 'replace') {
      const precondition = parseStrongWebDavEtag(request.precondition.etag)
      if (!precondition.valid) {
        return { status: 'failure', reason: precondition.reason }
      }
    }

    const preconditionHeaders = request.precondition.kind === 'create'
      ? { 'If-None-Match': '*' }
      : { 'If-Match': request.precondition.etag }
    const outcome = await requestFile(request, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...preconditionHeaders,
      },
      body: serializePortableConfig(request.document),
    }, fetchImpl, timeoutMs)
    if (outcome.status === 'failure') {
      return {
        status: 'failure',
        reason: outcome.reason === 'server'
          ? 'server'
          : outcome.reason,
      }
    }

    const { response } = outcome.value
    if (response.status === 401) {
      return { status: 'failure', reason: 'authentication' }
    }
    if (response.status === 403) {
      return { status: 'failure', reason: 'forbidden' }
    }
    if (response.status === 409) {
      return { status: 'failure', reason: 'conflict' }
    }
    if (response.status === 412) {
      return { status: 'failure', reason: 'precondition-failed' }
    }
    if (!isSuccessful(response.status)) {
      return { status: 'failure', reason: 'server' }
    }

    const rawEtag = response.headers.get('etag')
    if (rawEtag !== null) {
      const etag = parseStrongWebDavEtag(rawEtag)
      if (!etag.valid) {
        return { status: 'failure', reason: etag.reason }
      }
      return { status: 'written', etag: etag.value }
    }

    const confirmed = await readConfig(request)
    if (confirmed.status === 'missing') {
      return {
        status: 'failure',
        reason: 'remote-missing',
      }
    }
    if (confirmed.status === 'failure') {
      return {
        status: 'failure',
        reason: confirmed.reason,
      }
    }
    if (confirmed.status === 'not-modified') {
      return {
        status: 'failure',
        reason: 'server',
      }
    }
    if (!arePortableConfigsEqual(confirmed.document, request.document)) {
      return {
        status: 'failure',
        reason: 'conflict',
      }
    }
    return { status: 'written', etag: confirmed.etag }
  }

  return {
    readConfig,
    writeConfig,
  }
}

async function requestFile(
  connection: WebDavConnectionInput,
  init: RequestInit & { headers: Record<string, string> },
  fetchImpl: WebDavFetch,
  timeoutMs: number,
): Promise<FetchOutcome> {
  const fileUrl = getWebDavConfigFileUrl(connection.directoryUrl)
  if (!fileUrl) {
    return { status: 'failure', reason: 'server' }
  }

  const controller = new AbortController()
  let timedOut = false
  const timeoutId = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  try {
    const response = await fetchImpl(fileUrl, {
      ...init,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'manual',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
      headers: {
        Authorization: createAuthorizationHeader(connection),
        ...init.headers,
      },
    })

    if (
      response.type === 'opaqueredirect'
      || response.redirected
      || (response.status >= 300 && response.status < 400 && response.status !== 304)
      || (response.url && response.url !== fileUrl)
    ) {
      await cancelBody(response)
      return { status: 'failure', reason: 'server' }
    }

    if (!isSuccessful(response.status)) {
      await cancelBody(response)
      return {
        status: 'success',
        value: {
          response,
          bytes: new Uint8Array(),
        },
      }
    }

    const read = await readWebDavResponseBytes(
      response,
      WEBDAV_CONFIG_MAX_BYTES,
      () => timedOut,
    )
    return read.status === 'success'
      ? {
          status: 'success',
          value: {
            response,
            bytes: read.bytes,
          },
        }
      : read
  }
  catch {
    return {
      status: 'failure',
      reason: timedOut ? 'timeout' : 'network',
    }
  }
  finally {
    clearTimeout(timeoutId)
  }
}

async function readWebDavResponseBytes(
  response: Response,
  maxBytes: number,
  timedOut: () => boolean,
): Promise<
  | { status: 'success', bytes: Uint8Array }
  | { status: 'failure', reason: 'network' | 'timeout' | 'server' }
> {
  const declaredLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await cancelBody(response)
    return { status: 'failure', reason: 'server' }
  }

  if (!response.body) {
    try {
      const bytes = new Uint8Array(await response.arrayBuffer())
      return bytes.length > maxBytes
        ? { status: 'failure', reason: 'server' }
        : { status: 'success', bytes }
    }
    catch (error) {
      return {
        status: 'failure',
        reason: classifyBodyReadFailure(error, timedOut()),
      }
    }
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      total += value.byteLength
      if (total > maxBytes) {
        try {
          await reader.cancel()
        }
        catch {
          // The size decision is final even if the stream is already closed.
        }
        return { status: 'failure', reason: 'server' }
      }
      chunks.push(value)
    }
  }
  catch (error) {
    return {
      status: 'failure',
      reason: classifyBodyReadFailure(error, timedOut()),
    }
  }
  finally {
    reader.releaseLock()
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { status: 'success', bytes }
}

function classifyBodyReadFailure(
  error: unknown,
  timedOut: boolean,
): 'network' | 'timeout' {
  return timedOut || isAbortError(error)
    ? 'timeout'
    : 'network'
}

function isAbortError(error: unknown): boolean {
  return (error instanceof DOMException || error instanceof Error)
    && error.name === 'AbortError'
}

function createAuthorizationHeader(connection: WebDavConnectionInput): string {
  const bytes = new TextEncoder().encode(`${connection.username}:${connection.password}`)
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return `Basic ${btoa(binary)}`
}

function isSuccessful(status: number): boolean {
  return status >= 200 && status < 300
}

function decodeRemoteJson(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  }
  catch {
    return undefined
  }
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  }
  catch {
    // Ignore body cleanup failures; the status classification is already final.
  }
}

function defaultFetch(input: string, init: RequestInit): Promise<Response> {
  return globalThis.fetch(input, init)
}
