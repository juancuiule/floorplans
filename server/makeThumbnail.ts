import { writeFileSync } from 'node:fs'

// Makes one thumbnail: node server/makeThumbnail.ts <image> <thumbnail.webp>
//
// A program of its own (run by server/thumbnails.ts) because it decodes files
// people upload with a native library: a crash, a hang or the memory of a huge
// image ends with this process, not with the server.

/** The exit code when sharp cannot be loaded, known to server/thumbnails.ts: not installed, or not built for this machine. */
const NO_SHARP = 3

/** The short side, in pixels: a cell of the panel's grid is 93 CSS pixels wide, cropped to a square, and sharp at 2×. */
const SHORT_SIDE = 208
/** Long side of very elongated images, which would otherwise come out several thousand pixels long. */
const MAX_LONG_SIDE = 1024
/** Up to 200 MB of memory to decode (an interlaced PNG); a 50-megapixel phone photo is under it. */
const MAX_PIXELS = 64_000_000
/** AVIF takes far more memory: 300 MB at this limit. */
const MAX_AVIF_PIXELS = 16_000_000
/** The formats the library takes. Everything else sharp could open (SVG, PDF…) stays blocked. */
const LOADERS = ['Jpeg', 'Png', 'Webp', 'Nsgif', 'Heif'].map((f) => `VipsForeignLoad${f}File`)

/** Writes a small WebP of the image, upright and with its proportions; an animation's first frame. */
async function makeThumbnail(from: string, to: string) {
  const sharp = await import('sharp').then(
    (m) => m.default,
    (e: unknown) => {
      console.error(e)
      process.exit(NO_SHARP)
    },
  )
  sharp.concurrency(1)
  sharp.block({ operation: ['VipsForeignLoad'] })
  sharp.unblock({ operation: LOADERS })
  // 'error' refuses files cut short (one still being copied in), which would come out half gray.
  const image = sharp(from, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
  const { format, autoOrient } = await image.metadata()
  const { width, height } = autoOrient
  if (format === 'heif' && width * height > MAX_AVIF_PIXELS) throw new Error(`AVIF too large: ${width}×${height}`)
  const scale = Math.min(1, SHORT_SIDE / Math.min(width, height), MAX_LONG_SIDE / Math.max(width, height))
  await image
    .autoOrient()
    .resize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)), { fit: 'fill' })
    .webp({ quality: 75, effort: 6 })
    .toFile(to)
}

// Short of memory, Linux ends this process before the server. Elsewhere there is no such file.
try {
  writeFileSync('/proc/self/oom_score_adj', '1000')
} catch {
  // Not Linux, or not allowed: the limits above still hold.
}
await makeThumbnail(process.argv[2], process.argv[3])
