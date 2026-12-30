export const WEBDAV_ETAG_MAX_LENGTH = 1024

export type StrongWebDavEtagResult
  = | { valid: true, value: string }
    | { valid: false, reason: 'invalid-etag' | 'unsupported-etag' }

export function parseWebDavEtag(value: unknown): string | undefined {
  if (
    typeof value !== 'string'
    || value.length === 0
    || value.length > WEBDAV_ETAG_MAX_LENGTH
  ) {
    return undefined
  }

  const isWeak = value.startsWith('W/"')
  if (!isWeak && !value.startsWith('"')) {
    return undefined
  }

  const opaqueStart = isWeak
    ? 3
    : 1
  if (
    !value.endsWith('"')
    || value.length < opaqueStart + 1
    || !isValidOpaqueTag(value.slice(opaqueStart, -1))
  ) {
    return undefined
  }

  return value
}

export function parseStrongWebDavEtag(value: unknown): StrongWebDavEtagResult {
  const etag = parseWebDavEtag(value)
  if (!etag) {
    return {
      valid: false,
      reason: 'invalid-etag',
    }
  }
  if (etag.startsWith('W/')) {
    return {
      valid: false,
      reason: 'unsupported-etag',
    }
  }
  return {
    valid: true,
    value: etag,
  }
}

function isValidOpaqueTag(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    const isValid = code === 0x21
      || (code >= 0x23 && code <= 0x7E)
      || (code >= 0x80 && code <= 0xFF)
    if (!isValid) {
      return false
    }
  }
  return true
}
