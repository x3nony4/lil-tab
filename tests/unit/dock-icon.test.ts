import { Buffer } from 'node:buffer'
import { describe, expect, it, vi } from 'vitest'

import {
  detectDockIconMediaType,
  DOCK_ICON_MAX_BYTES,
  DOCK_ICON_SOURCE_MAX_BYTES,
  DockIconProcessingError,
  isStoredDockItemIcon,
  prepareDockItemIcon,
} from '@/entrypoints/newtab/dock-icon'

const PNG_SIGNATURE = Uint8Array.from([
  0x89,
  0x50,
  0x4E,
  0x47,
  0x0D,
  0x0A,
  0x1A,
  0x0A,
])

describe('dock item icon bytes', () => {
  it('recognizes PNG, JPEG, and static WebP bytes', () => {
    expect(detectDockIconMediaType(makePng())).toBe('image/png')
    expect(detectDockIconMediaType(makeJpeg(1, 1))).toBe('image/jpeg')
    expect(detectDockIconMediaType(makeWebp())).toBe('image/webp')
  })

  it('rejects SVG regardless of its declared file type', async () => {
    const svg = new TextEncoder().encode(
      '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><path /></svg>',
    )

    expect(() => detectDockIconMediaType(svg)).toThrowError(DockIconProcessingError)
    await expect(prepareDockItemIcon(svg, 'upload')).rejects.toMatchObject({
      code: 'svg',
    })
  })

  it('rejects APNG and animated WebP as animated content', async () => {
    const apng = makeApng()
    const animatedWebp = makeWebp(true)

    await expect(prepareDockItemIcon(apng, 'upload')).rejects.toMatchObject({
      code: 'animated',
    })
    await expect(prepareDockItemIcon(animatedWebp, 'website')).rejects.toMatchObject({
      code: 'animated',
    })
  })

  it('rejects unsupported formats and stored icons above 16 KiB', () => {
    const gif = new TextEncoder().encode('GIF89a')
    expect(() => detectDockIconMediaType(gif)).toThrowError(DockIconProcessingError)

    const oversized = new Uint8Array(DOCK_ICON_MAX_BYTES + 1)
    oversized.set(PNG_SIGNATURE)
    expect(isStoredDockItemIcon({
      source: 'upload',
      mediaType: 'image/png',
      data: Buffer.from(oversized).toString('base64'),
    })).toBe(false)
  })

  it.each([
    [
      'grayscale bit depth 3',
      { bitDepth: 3, colorType: 0 },
    ],
    [
      'truecolor bit depth 4',
      { bitDepth: 4, colorType: 2 },
    ],
    [
      'indexed bit depth 16',
      { bitDepth: 16, colorType: 3 },
    ],
    [
      'grayscale alpha bit depth 4',
      { bitDepth: 4, colorType: 4 },
    ],
    [
      'truecolor alpha bit depth 4',
      { bitDepth: 4, colorType: 6 },
    ],
    [
      'unknown color type',
      { bitDepth: 8, colorType: 1 },
    ],
    [
      'nonzero compression method',
      { compression: 1 },
    ],
    [
      'nonzero filter method',
      { filter: 1 },
    ],
    [
      'invalid interlace method',
      { interlace: 2 },
    ],
  ])('rejects PNG IHDR with %s before decode', async (_caseName, header) => {
    const decode = makeDecodeSpy()

    await expect(
      prepareDockItemIcon(makePng(1, 1, header), 'upload', { decode }),
    ).rejects.toMatchObject({ code: 'unsupported' })
    expect(decode).not.toHaveBeenCalled()
  })

  it.each([
    [0, 1],
    [0, 2],
    [0, 4],
    [0, 8],
    [0, 16],
    [2, 8],
    [2, 16],
    [3, 1],
    [3, 2],
    [3, 4],
    [3, 8],
    [4, 8],
    [4, 16],
    [6, 8],
    [6, 16],
  ])('accepts legal PNG color type %i with bit depth %i', (colorType, bitDepth) => {
    expect(
      detectDockIconMediaType(makePng(1, 1, { bitDepth, colorType })),
    ).toBe('image/png')
  })

  it.each([
    [
      '7-bit precision',
      { precision: 7 },
    ],
    [
      '12-bit precision',
      { precision: 12 },
    ],
    [
      'zero components',
      { componentCount: 0 },
    ],
    [
      'five components',
      { componentCount: 5 },
    ],
    [
      'a segment too short for three components',
      {
        componentCount: 3,
        segmentLength: 16,
      },
    ],
  ])('rejects JPEG SOF with %s before decode', async (_caseName, options) => {
    const decode = makeDecodeSpy()

    await expect(
      prepareDockItemIcon(makeJpeg(1, 1, options), 'upload', { decode }),
    ).rejects.toMatchObject({ code: 'unsupported' })
    expect(decode).not.toHaveBeenCalled()
  })

  it.each([1, 3, 4])(
    'accepts JPEG SOF with %i eight-bit components',
    (componentCount) => {
      expect(
        detectDockIconMediaType(makeJpeg(1, 1, { componentCount })),
      ).toBe('image/jpeg')
    },
  )

  it('accepts and processes a 12 MiB source with 48 megapixels', async () => {
    expect(DOCK_ICON_SOURCE_MAX_BYTES).toBeGreaterThan(12 * 1024 * 1024)
    const source = new Uint8Array(12 * 1024 * 1024)
    source.set(makePng(8000, 6000))
    const output = makePng()
    const close = vi.fn()
    const encode = vi.fn(async () => output)
    const decode = vi.fn(async () => ({
      width: 8000,
      height: 6000,
      close,
      renderSquare: () => ({ encode }),
    }))

    const icon = await prepareDockItemIcon(source, 'upload', { decode })

    expect(decode).toHaveBeenCalledWith(source, 'image/png')
    expect(encode).toHaveBeenCalledWith('image/webp', 0.9)
    expect(close).toHaveBeenCalledTimes(1)
    expect(icon).toEqual({
      source: 'upload',
      mediaType: 'image/png',
      data: Buffer.from(output).toString('base64'),
    })
  })

  it('uses the compression error only when every encoded output exceeds 16 KiB', async () => {
    const close = vi.fn()
    const encode = vi.fn(async () => new Uint8Array(DOCK_ICON_MAX_BYTES + 1))
    const decode = vi.fn(async () => ({
      width: 1024,
      height: 1024,
      close,
      renderSquare: () => ({ encode }),
    }))

    await expect(prepareDockItemIcon(makePng(), 'upload', { decode }))
      .rejects
      .toMatchObject({ code: 'output-too-large' })

    expect(encode).toHaveBeenCalled()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('uses the source error when defensive byte or pixel bounds are exceeded', async () => {
    const decode = vi.fn(async () => ({
      width: 8000,
      height: 6000,
      close: vi.fn(),
      renderSquare: () => ({
        encode: vi.fn(async () => makePng()),
      }),
    }))

    await expect(
      prepareDockItemIcon(
        new Uint8Array(DOCK_ICON_SOURCE_MAX_BYTES + 1),
        'upload',
        { decode },
      ),
    ).rejects.toMatchObject({ code: 'source-too-large' })
    expect(decode).not.toHaveBeenCalled()

    await expect(
      prepareDockItemIcon(makePng(), 'upload', {
        decode: async () => ({
          width: 8001,
          height: 8000,
          close: vi.fn(),
          renderSquare: () => ({
            encode: async () => makePng(),
          }),
        }),
      }),
    ).rejects.toMatchObject({ code: 'source-too-large' })
  })

  it.each([
    [
      'PNG',
      () => makePng(8001, 8000),
    ],
    [
      'JPEG',
      () => makeJpeg(8001, 8000),
    ],
    [
      'WebP VP8',
      () => makeWebpForDimensions('vp8', 8001, 8000),
    ],
    [
      'WebP VP8L',
      () => makeWebpForDimensions('vp8l', 8001, 8000),
    ],
    [
      'WebP VP8X',
      () => makeExtendedWebp(8001, 8000, {
        encoding: 'vp8',
        width: 8001,
        height: 8000,
      }),
    ],
  ])('rejects oversized %s dimensions before invoking decode', async (_format, createSource) => {
    const decode = vi.fn(async () => ({
      width: 1,
      height: 1,
      close: vi.fn(),
      renderSquare: () => ({
        encode: vi.fn(async () => makePng()),
      }),
    }))

    await expect(prepareDockItemIcon(createSource(), 'upload', { decode }))
      .rejects
      .toMatchObject({ code: 'source-too-large' })
    expect(decode).not.toHaveBeenCalled()
  })

  it('rejects VP8X metadata without an embedded image bitstream before decode', async () => {
    const decode = makeDecodeSpy()

    await expect(
      prepareDockItemIcon(makeExtendedWebp(64, 64), 'upload', { decode }),
    ).rejects.toMatchObject({ code: 'unsupported' })
    expect(decode).not.toHaveBeenCalled()
  })

  it.each(['vp8', 'vp8l'] as const)(
    'rejects a small VP8X canvas with an oversized embedded %s frame before decode',
    async (encoding) => {
      const decode = makeDecodeSpy()
      const source = makeExtendedWebp(1, 1, {
        encoding,
        width: 8001,
        height: 8000,
      })

      await expect(prepareDockItemIcon(source, 'upload', { decode }))
        .rejects
        .toMatchObject({ code: 'source-too-large' })
      expect(decode).not.toHaveBeenCalled()
    },
  )

  it.each(['vp8', 'vp8l'] as const)(
    'rejects mismatched VP8X and embedded %s dimensions before decode',
    async (encoding) => {
      const decode = makeDecodeSpy()
      const source = makeExtendedWebp(64, 64, {
        encoding,
        width: 48,
        height: 48,
      })

      await expect(prepareDockItemIcon(source, 'upload', { decode }))
        .rejects
        .toMatchObject({ code: 'unsupported' })
      expect(decode).not.toHaveBeenCalled()
    },
  )

  it.each(['vp8', 'vp8l'] as const)(
    'accepts matching static VP8X and embedded %s dimensions',
    (encoding) => {
      const source = makeExtendedWebp(64, 64, {
        encoding,
        width: 64,
        height: 64,
      })

      expect(detectDockIconMediaType(source)).toBe('image/webp')
    },
  )

  it.each([0x01, 0x40, 0x80, 0xC1])(
    'rejects VP8X reserved feature flags 0x%s before decode',
    async (flags) => {
      const decode = makeDecodeSpy()
      const vp8x = makeVp8xData(1, 1, false)
      vp8x[0] = flags
      const source = wrapWebp(
        webpChunk('VP8X', vp8x),
        webpChunk('VP8 ', makeVp8Data(1, 1)),
      )

      await expect(prepareDockItemIcon(source, 'upload', { decode }))
        .rejects
        .toMatchObject({ code: 'unsupported' })
      expect(decode).not.toHaveBeenCalled()
    },
  )

  it('accepts all defined VP8X feature flags when animation is disabled', () => {
    const vp8x = makeVp8xData(1, 1, false)
    vp8x[0] = 0x3C
    const source = wrapWebp(
      webpChunk('VP8X', vp8x),
      webpChunk('VP8 ', makeVp8Data(1, 1)),
    )

    expect(detectDockIconMediaType(source)).toBe('image/webp')
  })

  it('rejects an interframe VP8 bitstream tag before decode', async () => {
    const decode = makeDecodeSpy()
    const vp8 = makeVp8Data(1, 1)
    vp8[0] = 0x01
    const source = wrapWebp(webpChunk('VP8 ', vp8))

    await expect(prepareDockItemIcon(source, 'upload', { decode }))
      .rejects
      .toMatchObject({ code: 'unsupported' })
    expect(decode).not.toHaveBeenCalled()
  })

  it.each([
    [
      '11-byte VP8X payload',
      () => wrapWebp(
        webpChunk('VP8X', new Uint8Array(11)),
        webpChunk('VP8 ', makeVp8Data(1, 1)),
      ),
    ],
    [
      'VP8X not first',
      () => wrapWebp(
        webpChunk('JUNK', new Uint8Array()),
        webpChunk('VP8X', makeVp8xData(1, 1, false)),
        webpChunk('VP8 ', makeVp8Data(1, 1)),
      ),
    ],
    [
      'missing final odd-chunk pad',
      () => wrapWebp(
        webpChunk('VP8 ', makeVp8Data(1, 1)),
        makeRawWebpChunk('JUNK', new Uint8Array(3), null),
      ),
    ],
    [
      'non-zero pad',
      () => wrapWebp(
        webpChunk('VP8 ', makeVp8Data(1, 1)),
        makeRawWebpChunk('JUNK', new Uint8Array(3), 0x7F),
      ),
    ],
    [
      'trailing bytes inside declared RIFF',
      () => addDeclaredTrailingBytes(makeWebpForDimensions('vp8', 1, 1), 4),
    ],
    [
      'trailing bytes after declared RIFF',
      () => concatBytes(
        makeWebpForDimensions('vp8', 1, 1),
        new Uint8Array(4),
      ),
    ],
  ])('rejects WebP container with %s before decode', async (_caseName, createSource) => {
    const decode = makeDecodeSpy()

    await expect(prepareDockItemIcon(createSource(), 'upload', { decode }))
      .rejects
      .toMatchObject({ code: 'unsupported' })
    expect(decode).not.toHaveBeenCalled()
  })

  it.each([
    [
      'PNG',
      () => makePng().slice(0, 20),
    ],
    [
      'JPEG',
      () => Uint8Array.from([0xFF, 0xD8, 0xFF, 0xD9]),
    ],
    ['WebP', makeMalformedWebpHeader],
  ])('rejects malformed %s headers before invoking decode', async (_format, createSource) => {
    const decode = vi.fn(async () => ({
      width: 1,
      height: 1,
      close: vi.fn(),
      renderSquare: () => ({
        encode: vi.fn(async () => makePng()),
      }),
    }))

    await expect(prepareDockItemIcon(createSource(), 'upload', { decode }))
      .rejects
      .toMatchObject({ code: 'unsupported' })
    expect(decode).not.toHaveBeenCalled()
  })
})

function makePng(
  width = 1,
  height = 1,
  options: {
    bitDepth?: number
    colorType?: number
    compression?: number
    filter?: number
    interlace?: number
  } = {},
): Uint8Array {
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width, false)
  view.setUint32(4, height, false)
  header[8] = options.bitDepth ?? 8
  header[9] = options.colorType ?? 6
  header[10] = options.compression ?? 0
  header[11] = options.filter ?? 0
  header[12] = options.interlace ?? 0
  return concatBytes(
    PNG_SIGNATURE,
    pngChunk('IHDR', header),
    pngChunk('IDAT', new Uint8Array()),
    pngChunk('IEND', new Uint8Array()),
  )
}

function makeApng(): Uint8Array {
  return concatBytes(
    PNG_SIGNATURE,
    pngChunk('IHDR', makePng().slice(16, 29)),
    pngChunk('acTL', new Uint8Array(8)),
    pngChunk('IDAT', new Uint8Array()),
    pngChunk('IEND', new Uint8Array()),
  )
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(12 + data.length)
  new DataView(bytes.buffer).setUint32(0, data.length, false)
  bytes.set(new TextEncoder().encode(type), 4)
  bytes.set(data, 8)
  return bytes
}

function makeJpeg(
  width: number,
  height: number,
  options: {
    precision?: number
    componentCount?: number
    segmentLength?: number
  } = {},
): Uint8Array {
  const componentCount = options.componentCount ?? 3
  const segmentLength = options.segmentLength ?? 8 + componentCount * 3
  const sof = new Uint8Array(2 + segmentLength)
  sof[0] = 0xFF
  sof[1] = 0xC0
  sof[2] = segmentLength >> 8
  sof[3] = segmentLength & 0xFF
  sof[4] = options.precision ?? 8
  sof[5] = height >> 8
  sof[6] = height & 0xFF
  sof[7] = width >> 8
  sof[8] = width & 0xFF
  sof[9] = componentCount
  return concatBytes(Uint8Array.from([0xFF, 0xD8]), sof)
}

function makeWebp(animated = false): Uint8Array {
  return animated
    ? makeWebpForDimensions('vp8x', 1, 1, true)
    : makeWebpForDimensions('vp8', 1, 1)
}

function makeWebpForDimensions(
  encoding: 'vp8' | 'vp8l' | 'vp8x',
  width: number,
  height: number,
  animated = false,
): Uint8Array {
  const chunkData = encoding === 'vp8x'
    ? makeVp8xData(width, height, animated)
    : encoding === 'vp8l'
      ? makeVp8lData(width, height)
      : makeVp8Data(width, height)
  const chunk = encoding === 'vp8x'
    ? webpChunk('VP8X', chunkData)
    : encoding === 'vp8l'
      ? webpChunk('VP8L', chunkData)
      : webpChunk('VP8 ', chunkData)
  return wrapWebp(chunk)
}

function makeExtendedWebp(
  canvasWidth: number,
  canvasHeight: number,
  frame?: {
    encoding: 'vp8' | 'vp8l'
    width: number
    height: number
  },
): Uint8Array {
  const chunks = [
    webpChunk('VP8X', makeVp8xData(canvasWidth, canvasHeight, false)),
  ]
  if (frame) {
    chunks.push(frame.encoding === 'vp8'
      ? webpChunk('VP8 ', makeVp8Data(frame.width, frame.height))
      : webpChunk('VP8L', makeVp8lData(frame.width, frame.height)))
  }
  return wrapWebp(...chunks)
}

function wrapWebp(...chunks: Uint8Array[]): Uint8Array {
  const payload = concatBytes(...chunks)
  const bytes = new Uint8Array(12 + payload.length)
  bytes.set(new TextEncoder().encode('RIFF'), 0)
  new DataView(bytes.buffer).setUint32(4, bytes.length - 8, true)
  bytes.set(new TextEncoder().encode('WEBP'), 8)
  bytes.set(payload, 12)
  return bytes
}

function makeVp8xData(width: number, height: number, animated: boolean): Uint8Array {
  const data = new Uint8Array(10)
  data[0] = animated
    ? 0x02
    : 0
  writeUInt24LE(data, 4, width - 1)
  writeUInt24LE(data, 7, height - 1)
  return data
}

function makeVp8Data(width: number, height: number): Uint8Array {
  const data = new Uint8Array(10)
  data.set([0x00, 0x00, 0x00, 0x9D, 0x01, 0x2A], 0)
  new DataView(data.buffer).setUint16(6, width, true)
  new DataView(data.buffer).setUint16(8, height, true)
  return data
}

function makeVp8lData(width: number, height: number): Uint8Array {
  const data = new Uint8Array(5)
  data[0] = 0x2F
  const bits = (width - 1) | ((height - 1) << 14)
  new DataView(data.buffer).setUint32(1, bits >>> 0, true)
  return data
}

function makeMalformedWebpHeader(): Uint8Array {
  const bytes = makeWebpForDimensions('vp8', 1, 1)
  new DataView(bytes.buffer).setUint32(16, 4, true)
  return bytes
}

function addDeclaredTrailingBytes(
  source: Uint8Array,
  trailingLength: number,
): Uint8Array {
  const bytes = concatBytes(source, new Uint8Array(trailingLength))
  new DataView(bytes.buffer).setUint32(4, bytes.length - 8, true)
  return bytes
}

function makeDecodeSpy() {
  return vi.fn(async () => ({
    width: 1,
    height: 1,
    close: vi.fn(),
    renderSquare: () => ({
      encode: vi.fn(async () => makePng()),
    }),
  }))
}

function writeUInt24LE(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xFF
  bytes[offset + 1] = (value >> 8) & 0xFF
  bytes[offset + 2] = (value >> 16) & 0xFF
}

function webpChunk(type: string, data: Uint8Array): Uint8Array {
  return makeRawWebpChunk(type, data, 0)
}

function makeRawWebpChunk(
  type: string,
  data: Uint8Array,
  padByte: number | null,
): Uint8Array {
  const hasPad = data.length % 2 === 1 && padByte !== null
  const bytes = new Uint8Array(8 + data.length + (hasPad ? 1 : 0))
  bytes.set(new TextEncoder().encode(type), 0)
  new DataView(bytes.buffer).setUint32(4, data.length, true)
  bytes.set(data, 8)
  if (hasPad) {
    bytes[8 + data.length] = padByte
  }
  return bytes
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.length
  }
  return bytes
}
