import type { WebDavFetch } from '@/entrypoints/newtab/webdav-client'

export interface RecordedWebDavRequest {
  body?: string
  headers: Record<string, string>
  method: string
  url: string
}

export interface WebDavContractServerOptions {
  content?: string
  etag?: string
  fileUrl: string
  password?: string
  username?: string
}

export class WebDavContractServer {
  readonly requests: RecordedWebDavRequest[] = []
  readonly unexpectedRequests: RecordedWebDavRequest[] = []
  content: string | undefined
  etag: string | undefined
  password: string
  username: string
  readonly fileUrl: string
  private failures = new Map<string, Array<number | Error>>()
  private etagSequence = 1

  constructor(options: WebDavContractServerOptions) {
    this.fileUrl = options.fileUrl
    this.content = options.content
    this.etag = options.etag
    const etagMatch = /^"etag-(\d+)"$/.exec(options.etag ?? '')
    if (etagMatch?.[1]) {
      this.etagSequence = Number(etagMatch[1])
    }
    this.username = options.username ?? 'alice'
    this.password = options.password ?? 'app-password'
  }

  failNext(method: 'GET' | 'PUT', failure: number | Error) {
    const queue = this.failures.get(method) ?? []
    queue.push(failure)
    this.failures.set(method, queue)
  }

  setDocument(content: string, etag = `"etag-${++this.etagSequence}"`) {
    this.content = content
    this.etag = etag
    const match = /^"etag-(\d+)"$/.exec(etag)
    if (match?.[1]) {
      this.etagSequence = Math.max(this.etagSequence, Number(match[1]))
    }
  }

  readonly fetch: WebDavFetch = async (input, init = {}) => {
    const method = (init.method ?? 'GET').toUpperCase()
    const headers = new Headers(init.headers)
    const body = typeof init.body === 'string'
      ? init.body
      : undefined
    const request: RecordedWebDavRequest = {
      url: input,
      method,
      headers: Object.fromEntries(
        Array.from(headers.entries(), ([key, value]) => [
          key.toLowerCase(),
          value,
        ]),
      ),
      ...(body === undefined
        ? {}
        : { body }),
    }
    this.requests.push(request)

    if (input !== this.fileUrl) {
      this.unexpectedRequests.push(request)
      return new Response(null, { status: 404 })
    }

    const failure = this.takeFailure(method)
    if (failure instanceof Error) {
      throw failure
    }
    if (typeof failure === 'number') {
      return new Response(null, { status: failure })
    }

    if (!this.hasValidAuthorization(headers)) {
      return new Response(null, { status: 401 })
    }

    if (method === 'GET') {
      if (this.content === undefined || this.etag === undefined) {
        return new Response(null, { status: 404 })
      }
      if (headers.get('if-none-match') === this.etag) {
        return new Response(null, {
          status: 304,
          headers: {
            etag: this.etag,
          },
        })
      }
      return new Response(this.content, {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'etag': this.etag,
        },
      })
    }

    if (method === 'PUT') {
      const createOnly = headers.get('if-none-match') === '*'
      const expectedEtag = headers.get('if-match')
      if (!createOnly && !expectedEtag) {
        return new Response(null, { status: 400 })
      }
      if (createOnly && this.content !== undefined) {
        return new Response(null, { status: 412 })
      }
      if (expectedEtag && (this.content === undefined || expectedEtag !== this.etag)) {
        return new Response(null, { status: 412 })
      }
      if (body === undefined) {
        return new Response(null, { status: 400 })
      }

      this.content = body
      this.etag = `"etag-${++this.etagSequence}"`
      return new Response(null, {
        status: createOnly ? 201 : 204,
        headers: { etag: this.etag },
      })
    }

    return new Response(null, { status: 405 })
  }

  private hasValidAuthorization(headers: Headers): boolean {
    return headers.get('authorization')
      === `Basic ${btoa(`${this.username}:${this.password}`)}`
  }

  private takeFailure(method: string): number | Error | undefined {
    return this.failures.get(method)?.shift()
  }
}
