import { hasOnlyKeys, isRecord } from './validation'

export const DOCK_ICON_MAX_BYTES = 16 * 1024
export const DOCK_ICON_SOURCE_MAX_BYTES = 32 * 1024 * 1024
export const DOCK_ICON_MAX_PIXELS = 64_000_000

const DOCK_ICON_OUTPUT_DIMENSIONS = [64, 48, 32] as const
const DOCK_ICON_WEBP_QUALITIES = [0.9, 0.78, 0.66, 0.54, 0.42, 0.3] as const
const VP8X_ANIMATION_FLAG = 0x02
const VP8X_RESERVED_FLAGS = 0xC1
const JPEG_SOF_MARKERS = new Set([
  0xC0,
  0xC1,
  0xC2,
  0xC3,
  0xC5,
  0xC6,
  0xC7,
  0xC9,
  0xCA,
  0xCB,
  0xCD,
  0xCE,
  0xCF,
])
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

export type DockItemIconSource = 'upload' | 'website'
export type DockItemIconMediaType = 'image/jpeg' | 'image/png' | 'image/webp'
export type DockIconProcessingErrorCode
  = | 'animated'
    | 'decode-failed'
    | 'encode-failed'
    | 'output-too-large'
    | 'source-too-large'
    | 'svg'
    | 'unsupported'

export interface DockItemIcon {
  source: DockItemIconSource
  mediaType: DockItemIconMediaType
  data: string
}

export interface DockIconCanvas {
  encode: (mediaType: DockItemIconMediaType, quality: number) => Promise<Uint8Array>
}

export interface DockIconRaster {
  readonly width: number
  readonly height: number
  renderSquare: (dimension: number) => DockIconCanvas
  close: () => void
}

export interface DockIconImagePipeline {
  decode: (
    bytes: Uint8Array,
    mediaType: DockItemIconMediaType,
  ) => Promise<DockIconRaster>
}

interface DockIconHeader {
  mediaType: DockItemIconMediaType
  width: number
  height: number
}

export class DockIconProcessingError extends Error {
  constructor(readonly code: DockIconProcessingErrorCode) {
    super(code)
    this.name = 'DockIconProcessingError'
  }
}

export function isStoredDockItemIcon(value: unknown): value is DockItemIcon {
  if (
    !isRecord(value)
    || !hasOnlyKeys(value, ['source', 'mediaType', 'data'])
    || (value.source !== 'upload' && value.source !== 'website')
    || !isDockIconMediaType(value.mediaType)
    || typeof value.data !== 'string'
  ) {
    return false
  }

  const bytes = decodeBase64(value.data)
  if (!bytes || bytes.length > DOCK_ICON_MAX_BYTES) {
    return false
  }

  try {
    return detectDockIconMediaType(bytes) === value.mediaType
  }
  catch {
    return false
  }
}

export function getDockItemIconUrl(icon: DockItemIcon): string {
  return `data:${icon.mediaType};base64,${icon.data}`
}

export function detectDockIconMediaType(bytes: Uint8Array): DockItemIconMediaType {
  return inspectDockIconHeader(bytes).mediaType
}

function inspectDockIconHeader(bytes: Uint8Array): DockIconHeader {
  if (looksLikeSvg(bytes)) {
    throw new DockIconProcessingError('svg')
  }

  if (startsWith(bytes, PNG_SIGNATURE)) {
    const dimensions = inspectPng(bytes)
    return {
      mediaType: 'image/png',
      ...dimensions,
    }
  }

  if (
    bytes.length >= 3
    && bytes[0] === 0xFF
    && bytes[1] === 0xD8
    && bytes[2] === 0xFF
  ) {
    const dimensions = inspectJpeg(bytes)
    return {
      mediaType: 'image/jpeg',
      ...dimensions,
    }
  }

  if (looksLikeWebp(bytes)) {
    const dimensions = inspectWebp(bytes)
    return {
      mediaType: 'image/webp',
      ...dimensions,
    }
  }

  throw new DockIconProcessingError('unsupported')
}

export async function prepareDockItemIcon(
  bytes: Uint8Array,
  source: DockItemIconSource,
  pipeline: DockIconImagePipeline = { decode: decodeImage },
): Promise<DockItemIcon> {
  if (bytes.length > DOCK_ICON_SOURCE_MAX_BYTES) {
    throw new DockIconProcessingError('source-too-large')
  }

  const header = inspectDockIconHeader(bytes)
  if (header.width * header.height > DOCK_ICON_MAX_PIXELS) {
    throw new DockIconProcessingError('source-too-large')
  }

  const raster = await pipeline.decode(bytes, header.mediaType)
  try {
    if (
      raster.width < 1
      || raster.height < 1
      || raster.width * raster.height > DOCK_ICON_MAX_PIXELS
    ) {
      throw new DockIconProcessingError('source-too-large')
    }

    for (const dimension of DOCK_ICON_OUTPUT_DIMENSIONS) {
      const canvas = raster.renderSquare(dimension)
      for (const quality of DOCK_ICON_WEBP_QUALITIES) {
        const encoded = await canvas.encode('image/webp', quality)
        if (encoded.length > DOCK_ICON_MAX_BYTES) {
          continue
        }

        return {
          source,
          mediaType: detectDockIconMediaType(encoded),
          data: encodeBase64(encoded),
        }
      }
    }

    throw new DockIconProcessingError('output-too-large')
  }
  finally {
    raster.close()
  }
}

function looksLikeSvg(bytes: Uint8Array): boolean {
  const prefix = new TextDecoder()
    .decode(bytes.subarray(0, 2048))
    .replace(/^\uFEFF/, '')
    .trimStart()
  return prefix.startsWith('<') && /<svg(?:\s|>)/i.test(prefix)
}

function inspectPng(bytes: Uint8Array): Pick<DockIconHeader, 'width' | 'height'> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = PNG_SIGNATURE.length
  let width = 0
  let height = 0
  let sawImageData = false
  let sawEnd = false

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false)
    const typeStart = offset + 4
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    const chunkEnd = dataEnd + 4
    if (chunkEnd > bytes.length) {
      throw new DockIconProcessingError('unsupported')
    }

    const type = readAscii(bytes, typeStart, 4)
    if (width === 0) {
      if (type !== 'IHDR' || length !== 13) {
        throw new DockIconProcessingError('unsupported')
      }
      width = view.getUint32(dataStart, false)
      height = view.getUint32(dataStart + 4, false)
      const bitDepth = bytes[dataStart + 8]
      const colorType = bytes[dataStart + 9]
      const compression = bytes[dataStart + 10]
      const filter = bytes[dataStart + 11]
      const interlace = bytes[dataStart + 12]
      if (
        width === 0
        || height === 0
        || !isValidPngBitDepth(colorType, bitDepth)
        || compression !== 0
        || filter !== 0
        || (interlace !== 0 && interlace !== 1)
      ) {
        throw new DockIconProcessingError('unsupported')
      }
    }
    if (type === 'acTL') {
      throw new DockIconProcessingError('animated')
    }
    if (type === 'IDAT') {
      sawImageData = true
    }
    if (type === 'IEND') {
      sawEnd = true
      break
    }
    offset = chunkEnd
  }

  if (width === 0 || height === 0 || !sawImageData || !sawEnd) {
    throw new DockIconProcessingError('unsupported')
  }
  return { width, height }
}

function isValidPngBitDepth(colorType: number | undefined, bitDepth: number | undefined): boolean {
  if (colorType === 0) {
    return bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8 || bitDepth === 16
  }
  if (colorType === 2 || colorType === 4 || colorType === 6) {
    return bitDepth === 8 || bitDepth === 16
  }
  if (colorType === 3) {
    return bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8
  }
  return false
}

function inspectJpeg(bytes: Uint8Array): Pick<DockIconHeader, 'width' | 'height'> {
  let offset = 2
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xFF) {
      throw new DockIconProcessingError('unsupported')
    }
    while (bytes[offset] === 0xFF) {
      offset += 1
    }

    const marker = bytes[offset]
    offset += 1
    if (marker === undefined || marker === 0xD9 || marker === 0xDA) {
      break
    }
    if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) {
      continue
    }
    if (offset + 2 > bytes.length) {
      throw new DockIconProcessingError('unsupported')
    }

    const length = readUInt16BE(bytes, offset)
    if (length < 2 || offset + length > bytes.length) {
      throw new DockIconProcessingError('unsupported')
    }
    if (JPEG_SOF_MARKERS.has(marker)) {
      if (length < 8) {
        throw new DockIconProcessingError('unsupported')
      }
      const precision = bytes[offset + 2]
      const componentCount = bytes[offset + 7]
      if (
        precision !== 8
        || componentCount === undefined
        || componentCount < 1
        || componentCount > 4
        || length < 8 + componentCount * 3
      ) {
        throw new DockIconProcessingError('unsupported')
      }
      const height = readUInt16BE(bytes, offset + 3)
      const width = readUInt16BE(bytes, offset + 5)
      if (width === 0 || height === 0) {
        throw new DockIconProcessingError('unsupported')
      }
      return { width, height }
    }

    offset += length
  }

  throw new DockIconProcessingError('unsupported')
}

function looksLikeWebp(bytes: Uint8Array): boolean {
  return bytes.length >= 12
    && readAscii(bytes, 0, 4) === 'RIFF'
    && readAscii(bytes, 8, 4) === 'WEBP'
}

function inspectWebp(bytes: Uint8Array): Pick<DockIconHeader, 'width' | 'height'> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const declaredEnd = 8 + view.getUint32(4, true)
  if (declaredEnd !== bytes.length) {
    throw new DockIconProcessingError('unsupported')
  }

  let offset = 12
  let canvas: Pick<DockIconHeader, 'width' | 'height'> | undefined
  const frames: Array<Pick<DockIconHeader, 'width' | 'height'>> = []
  while (offset < declaredEnd) {
    if (offset + 8 > declaredEnd) {
      throw new DockIconProcessingError('unsupported')
    }

    const type = readAscii(bytes, offset, 4)
    const length = view.getUint32(offset + 4, true)
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd > declaredEnd) {
      throw new DockIconProcessingError('unsupported')
    }
    const padding = length % 2
    const nextOffset = dataEnd + padding
    if (nextOffset > declaredEnd) {
      throw new DockIconProcessingError('unsupported')
    }
    if (padding === 1 && bytes[dataEnd] !== 0) {
      throw new DockIconProcessingError('unsupported')
    }

    if (type === 'ANIM' || type === 'ANMF') {
      throw new DockIconProcessingError('animated')
    }
    if (type === 'VP8X') {
      if (offset !== 12 || canvas || length !== 10) {
        throw new DockIconProcessingError('unsupported')
      }
      const flags = bytes[dataStart] ?? 0
      if ((flags & VP8X_ANIMATION_FLAG) !== 0) {
        throw new DockIconProcessingError('animated')
      }
      if ((flags & VP8X_RESERVED_FLAGS) !== 0) {
        throw new DockIconProcessingError('unsupported')
      }
      canvas = {
        width: 1 + readUInt24LE(bytes, dataStart + 4),
        height: 1 + readUInt24LE(bytes, dataStart + 7),
      }
    }
    else if (type === 'VP8 ') {
      if (
        length < 10
        || ((bytes[dataStart] ?? 0) & 0x01) !== 0
        || bytes[dataStart + 3] !== 0x9D
        || bytes[dataStart + 4] !== 0x01
        || bytes[dataStart + 5] !== 0x2A
      ) {
        throw new DockIconProcessingError('unsupported')
      }
      const width = readUInt16LE(bytes, dataStart + 6) & 0x3FFF
      const height = readUInt16LE(bytes, dataStart + 8) & 0x3FFF
      if (width === 0 || height === 0) {
        throw new DockIconProcessingError('unsupported')
      }
      frames.push({ width, height })
    }
    else if (type === 'VP8L') {
      if (length < 5 || bytes[dataStart] !== 0x2F) {
        throw new DockIconProcessingError('unsupported')
      }
      const bits = readUInt32LE(bytes, dataStart + 1)
      if (bits >>> 29 !== 0) {
        throw new DockIconProcessingError('unsupported')
      }
      frames.push({
        width: (bits & 0x3FFF) + 1,
        height: ((bits >>> 14) & 0x3FFF) + 1,
      })
    }

    offset = nextOffset
  }
  if (offset !== declaredEnd) {
    throw new DockIconProcessingError('unsupported')
  }

  if (canvas) {
    if (frames.length === 0) {
      throw new DockIconProcessingError('unsupported')
    }
    for (const frame of frames) {
      if (exceedsDockIconPixelBound(frame)) {
        return frame
      }
    }
    if (exceedsDockIconPixelBound(canvas)) {
      return canvas
    }
    if (frames.length !== 1) {
      throw new DockIconProcessingError('unsupported')
    }
    const [frame] = frames
    if (
      !frame
      || frame.width !== canvas.width
      || frame.height !== canvas.height
    ) {
      throw new DockIconProcessingError('unsupported')
    }
    return canvas
  }

  if (frames.length === 0) {
    throw new DockIconProcessingError('unsupported')
  }
  for (const frame of frames) {
    if (exceedsDockIconPixelBound(frame)) {
      return frame
    }
  }
  if (frames.length !== 1) {
    throw new DockIconProcessingError('unsupported')
  }
  const [frame] = frames
  if (!frame) {
    throw new DockIconProcessingError('unsupported')
  }
  return frame
}

function exceedsDockIconPixelBound(
  dimensions: Pick<DockIconHeader, 'width' | 'height'>,
): boolean {
  return dimensions.width * dimensions.height > DOCK_ICON_MAX_PIXELS
}

function readUInt16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0)
}

function readUInt16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8)
}

function readUInt24LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0)
    | ((bytes[offset + 1] ?? 0) << 8)
    | ((bytes[offset + 2] ?? 0) << 16)
}

function readUInt32LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0)
    | ((bytes[offset + 1] ?? 0) << 8)
    | ((bytes[offset + 2] ?? 0) << 16)
    | ((bytes[offset + 3] ?? 0) << 24)
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let text = ''
  for (let index = 0; index < length; index += 1) {
    text += String.fromCharCode(bytes[offset + index] ?? 0)
  }
  return text
}

function startsWith(bytes: Uint8Array, prefix: Uint8Array): boolean {
  return bytes.length >= prefix.length
    && prefix.every((value, index) => bytes[index] === value)
}

function isDockIconMediaType(value: unknown): value is DockItemIconMediaType {
  return value === 'image/jpeg'
    || value === 'image/png'
    || value === 'image/webp'
}

async function decodeImage(
  bytes: Uint8Array,
  mediaType: DockItemIconMediaType,
): Promise<DockIconRaster> {
  try {
    const copy = new Uint8Array(bytes)
    const bitmap = await createImageBitmap(new Blob([copy.buffer], { type: mediaType }))
    return {
      width: bitmap.width,
      height: bitmap.height,
      renderSquare: (dimension) => {
        const canvas = drawSquareIcon(bitmap, dimension)
        return {
          encode: (targetMediaType, quality) => {
            return encodeCanvas(canvas, targetMediaType, quality)
          },
        }
      },
      close: () => bitmap.close(),
    }
  }
  catch {
    throw new DockIconProcessingError('decode-failed')
  }
}

function drawSquareIcon(bitmap: ImageBitmap, dimension: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = dimension
  canvas.height = dimension
  const context = canvas.getContext('2d')
  if (!context) {
    throw new DockIconProcessingError('encode-failed')
  }

  const scale = Math.min(dimension / bitmap.width, dimension / bitmap.height)
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const x = Math.floor((dimension - width) / 2)
  const y = Math.floor((dimension - height) / 2)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(bitmap, x, y, width, height)
  return canvas
}

async function encodeCanvas(
  canvas: HTMLCanvasElement,
  mediaType: DockItemIconMediaType,
  quality: number,
): Promise<Uint8Array> {
  try {
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) {
          resolve(result)
        }
        else {
          reject(new DockIconProcessingError('encode-failed'))
        }
      }, mediaType, quality)
    })
    return new Uint8Array(await blob.arrayBuffer())
  }
  catch (error) {
    if (error instanceof DockIconProcessingError) {
      throw error
    }
    throw new DockIconProcessingError('encode-failed')
  }
}

function decodeBase64(value: string): Uint8Array | undefined {
  if (
    value.length === 0
    || value.length > Math.ceil(DOCK_ICON_MAX_BYTES / 3) * 4
    || value.length % 4 !== 0
    || !/^(?:[A-Z0-9+/]{4})*(?:[A-Z0-9+/]{2}==|[A-Z0-9+/]{3}=)?$/i.test(value)
  ) {
    return undefined
  }

  try {
    const binary = atob(value)
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0))
    return encodeBase64(bytes) === value
      ? bytes
      : undefined
  }
  catch {
    return undefined
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}
