import type { DockItemIcon } from './dock-icon'

import { DOCK_ITEM_NAME_MAX_LENGTH } from './dock'
import { prepareDockItemIcon } from './dock-icon'

export const DOCK_HTML_MAX_BYTES = 512 * 1024
export const DOCK_ICON_RESPONSE_MAX_BYTES = 512 * 1024
export const DOCK_REQUEST_TIMEOUT_MS = 10_000

const MAX_ICON_CANDIDATES = 5

export type DockFetch = (input: string, init: RequestInit) => Promise<Response>

export interface FetchDockPageTitleOptions {
  timeoutMs?: number
}

export interface FetchDockSiteIconOptions {
  fetch?: DockFetch
  prepareIcon?: (bytes: Uint8Array, source: 'website') => Promise<DockItemIcon>
  timeoutMs?: number
}

interface SameOriginResourceOptions {
  url: string
  origin: string
  fetch: DockFetch
  accept: string
  maxBytes: number
  timeoutMs: number
}

interface SameOriginResource {
  bytes: Uint8Array
  finalUrl: string
}

class DockRedirectError extends Error {
  constructor() {
    super('Dock fetch redirects are refused')
    this.name = 'DockRedirectError'
  }
}

export function getDockOriginPermissionPattern(urlValue: string): string | undefined {
  const url = parseHttpUrl(urlValue)
  if (!url || hasWildcardAuthority(url.hostname)) {
    return undefined
  }

  const hostname = url.hostname.includes(':') && !url.hostname.startsWith('[')
    ? `[${url.hostname}]`
    : url.hostname
  return `${url.protocol}//${hostname}/*`
}

export async function fetchDockPageTitle(
  urlValue: string,
  fetchImpl: DockFetch = defaultFetch,
  options: FetchDockPageTitleOptions = {},
): Promise<string> {
  const target = parseHttpUrl(urlValue)
  if (!target) {
    throw new Error('Invalid Dock item URL')
  }

  const resource = await fetchSameOriginResource({
    url: target.href,
    origin: target.origin,
    fetch: fetchImpl,
    accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
    maxBytes: DOCK_HTML_MAX_BYTES,
    timeoutMs: options.timeoutMs ?? DOCK_REQUEST_TIMEOUT_MS,
  })
  const title = parseHtml(resource.bytes)
    .title
    .replace(/\s+/g, ' ')
    .trim()
  if (!title) {
    throw new Error('The page has no title')
  }

  return Array.from(title)
    .slice(0, DOCK_ITEM_NAME_MAX_LENGTH)
    .join('')
}

export async function fetchDockSiteIcon(
  urlValue: string,
  options: FetchDockSiteIconOptions = {},
): Promise<DockItemIcon> {
  const target = parseHttpUrl(urlValue)
  if (!target) {
    throw new Error('Invalid Dock item URL')
  }

  const fetchImpl = options.fetch ?? defaultFetch
  const prepareIcon = options.prepareIcon ?? prepareDockItemIcon
  const timeoutMs = options.timeoutMs ?? DOCK_REQUEST_TIMEOUT_MS
  const origin = target.origin
  const candidates: string[] = []

  try {
    const page = await fetchSameOriginResource({
      url: target.href,
      origin,
      fetch: fetchImpl,
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
      maxBytes: DOCK_HTML_MAX_BYTES,
      timeoutMs,
    })
    candidates.push(...findIconLinks(page.bytes, page.finalUrl, origin))
  }
  catch (error) {
    if (error instanceof DockRedirectError) {
      throw error
    }
    // Direct same-origin favicon fallback remains available when page discovery fails.
  }

  const fallbackUrl = new URL('/favicon.ico', origin).href
  const fetchCandidates = candidates.slice(0, MAX_ICON_CANDIDATES - 1)
  if (!fetchCandidates.includes(fallbackUrl)) {
    fetchCandidates.push(fallbackUrl)
  }

  let lastError: unknown
  for (const candidate of fetchCandidates) {
    try {
      const resource = await fetchSameOriginResource({
        url: candidate,
        origin,
        fetch: fetchImpl,
        accept: 'image/png,image/jpeg,image/webp,*/*;q=0.1',
        maxBytes: DOCK_ICON_RESPONSE_MAX_BYTES,
        timeoutMs,
      })
      return await prepareIcon(resource.bytes, 'website')
    }
    catch (error) {
      if (error instanceof DockRedirectError) {
        throw error
      }
      lastError = error
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('No same-origin website icon could be fetched')
}

async function fetchSameOriginResource(
  options: SameOriginResourceOptions,
): Promise<SameOriginResource> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs)
  try {
    return await fetchSameOriginResourceWithSignal(
      options,
      controller.signal,
    )
  }
  catch (error) {
    if (controller.signal.aborted) {
      throw new Error('Dock request timed out')
    }
    throw error
  }
  finally {
    clearTimeout(timeoutId)
  }
}

async function fetchSameOriginResourceWithSignal(
  options: SameOriginResourceOptions,
  signal: AbortSignal,
): Promise<SameOriginResource> {
  const target = new URL(options.url)
  if (!isHttpUrl(target) || target.origin !== options.origin) {
    throw new Error('Dock fetch must stay within the target origin')
  }

  const response = await options.fetch(target.href, {
    credentials: 'omit',
    redirect: 'manual',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    signal,
    headers: {
      Accept: options.accept,
    },
  })

  if (
    response.type === 'opaqueredirect'
    || response.redirected
    || (response.status >= 300 && response.status < 400)
  ) {
    await cancelBody(response)
    throw new DockRedirectError()
  }

  if (!response.ok) {
    await cancelBody(response)
    throw new Error(`Dock fetch failed with status ${response.status}`)
  }
  if (response.url) {
    let responseUrl: URL
    try {
      responseUrl = new URL(response.url)
    }
    catch {
      await cancelBody(response)
      throw new Error('Dock fetch returned an invalid URL')
    }
    if (responseUrl.origin !== options.origin) {
      await cancelBody(response)
      throw new Error('Dock fetch escaped the target origin')
    }
  }

  const bytes = await readBoundedResponse(response, options.maxBytes)
  return {
    bytes,
    finalUrl: target.href,
  }
}

export async function readBoundedResponse(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  const declaredLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await cancelBody(response)
    throw new Error('Response exceeds the byte limit')
  }

  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length > maxBytes) {
      throw new Error('Response exceeds the byte limit')
    }
    return bytes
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
        await reader.cancel()
        throw new Error('Response exceeds the byte limit')
      }
      chunks.push(value)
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
  return bytes
}

function findIconLinks(
  html: Uint8Array,
  documentUrl: string,
  origin: string,
): string[] {
  const document = parseHtml(html)
  const links: string[] = []
  for (const element of Array.from(document.querySelectorAll('link[href]'))) {
    const relTokens = (element.getAttribute('rel') ?? '')
      .toLowerCase()
      .split(/\s+/)
    if (!relTokens.some(isIconRel)) {
      continue
    }

    const href = element.getAttribute('href')
    if (!href) {
      continue
    }

    try {
      const candidate = new URL(href, documentUrl)
      if (isHttpUrl(candidate) && candidate.origin === origin && !links.includes(candidate.href)) {
        links.push(candidate.href)
      }
    }
    catch {
      // Ignore malformed icon links without issuing a request.
    }
  }
  return links
}

function isIconRel(token: string): boolean {
  return token === 'icon'
    || token === 'apple-touch-icon'
    || token === 'apple-touch-icon-precomposed'
}

function parseHtml(bytes: Uint8Array): Document {
  const html = new TextDecoder().decode(bytes)
  return new DOMParser().parseFromString(html, 'text/html')
}

function parseHttpUrl(value: string): URL | undefined {
  try {
    const url = new URL(value)
    return isHttpUrl(url)
      ? url
      : undefined
  }
  catch {
    return undefined
  }
}

function isHttpUrl(url: URL): boolean {
  return (url.protocol === 'http:' || url.protocol === 'https:')
    && Boolean(url.hostname)
}

function hasWildcardAuthority(hostname: string): boolean {
  return hostname.includes('*') || /%2a/i.test(hostname)
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  }
  catch {
    // A closed or locked test body does not affect the security decision.
  }
}

function defaultFetch(input: string, init: RequestInit): Promise<Response> {
  return globalThis.fetch(input, init)
}
