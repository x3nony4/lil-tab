export function getOriginPermissionPattern(url: URL): string | undefined {
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:')
    || !url.hostname
    || hasWildcardHostname(url.hostname)
  ) {
    return undefined
  }

  const hostname = url.hostname.includes(':') && !url.hostname.startsWith('[')
    ? `[${url.hostname}]`
    : url.hostname
  return `${url.protocol}//${hostname}/*`
}

export function hasWildcardHostname(hostname: string): boolean {
  return hostname.includes('*') || /%2a/i.test(hostname)
}
