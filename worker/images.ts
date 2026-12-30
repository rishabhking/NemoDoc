export const maxImageBytes = 1024 * 1024
export const maxImageDimension = 2048
export const imageUploadTimeout = 15_000
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10]

export function imageDimensions(bytes: Uint8Array, type: string) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (type === 'image/png' && bytes.length >= 33 && pngSignature.every((byte, index) => bytes[index] === byte)
      && view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452) {
    return { width: view.getUint32(16), height: view.getUint32(20) }
  }
  if (type !== 'image/jpeg' || bytes[0] !== 255 || bytes[1] !== 216) return null
  for (let offset = 2; offset + 3 < bytes.length;) {
    if (bytes[offset++] !== 255) return null
    while (bytes[offset] === 255) offset++
    const marker = bytes[offset++]
    if (offset + 2 > bytes.length || marker === 218 || marker === 217) return null
    const length = view.getUint16(offset)
    if (length < 2 || offset + length > bytes.length) return null
    if ([192, 193, 194].includes(marker) && length >= 8) {
      return { width: view.getUint16(offset + 5), height: view.getUint16(offset + 3) }
    }
    offset += length
  }
  return null
}

export async function readImage(request: Request) {
  const type = request.headers.get('Content-Type') ?? ''
  if ((type !== 'image/png' && type !== 'image/jpeg') || Number(request.headers.get('Content-Length')) > maxImageBytes) return null
  const reader = request.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let size = 0
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    void reader.cancel().catch(() => undefined)
  }, imageUploadTimeout)
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxImageBytes) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
  } finally {
    clearTimeout(timeout)
    reader.releaseLock()
  }
  if (timedOut) return null
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  const dimensions = imageDimensions(bytes, type)
  if (!dimensions || Object.values(dimensions).some(value => value <= 0 || value > maxImageDimension)) return null
  return { bytes, type, ...dimensions }
}
