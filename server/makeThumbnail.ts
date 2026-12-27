import { statSync, writeFileSync } from 'node:fs'
import type { Sharp } from 'sharp'

// Makes an image's thumbnail and scene copy: node server/makeThumbnail.ts <image> <thumbnail.webp> <scene.webp>
// Prints `scene` when it wrote a scene copy, and `panel` when only the panel can use the
// thumbnail: on a wall, a copy would not look like the image.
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
/** The scene copy's long side: a print seen from half a meter away fills a screen with less. */
const SCENE_LONG_SIDE = 2048
/** Very wide and tall images keep this much on the short side… */
const SCENE_SHORT_SIDE = 1024
/** …up to this long, which every graphics card takes. */
const MAX_SCENE_LONG_SIDE = 4096
/** A scene copy is kept when it is under this share of the image's bytes. */
const WORTH_KEEPING = 0.75
/** How much of the picture may be color under transparent pixels, before its copies look different on a wall. */
const MAX_LOST = 0.01
// The limits keep this process under 250 MB. Images over them show in full, as they are.
/** Decoded a strip at a time; a 50-megapixel phone photo is under it. */
const MAX_PIXELS = 64_000_000
/** Decoded whole: GIF, interlaced PNG, progressive JPEG. */
const MAX_WHOLE_PIXELS = 24_000_000
/** AVIF takes far more memory. */
const MAX_AVIF_PIXELS = 8_000_000
/** The formats the library takes. Everything else sharp could open (SVG, PDF…) stays blocked. PngBuffer reads the decoded pixels back. */
const LOADERS = ['JpegFile', 'PngFile', 'WebpFile', 'NsgifFile', 'HeifFile', 'PngBuffer'].map(
  (f) => `VipsForeignLoad${f}`,
)

/**
 * Both sides at `scale`, whole. The short one is rounded and the long one follows from
 * it, so the proportions stay within half a pixel of the long side: a print crops its
 * image by them.
 */
function sized(width: number, height: number, scale: number): [number, number] {
  if (scale >= 1) return [width, height]
  const short = Math.max(1, Math.floor(Math.min(width, height) * scale))
  const long = Math.round((short * Math.max(width, height)) / Math.min(width, height))
  return width < height ? [short, long] : [long, short]
}

/**
 * Whether the image has colors under its transparent pixels: prints are opaque and show
 * them, a thumbnail or a scaled image does not. Clear corners and soft edges over black
 * are the same in all.
 */
async function hidesColor(pixels: Sharp, scaled: boolean) {
  const { data, info } = await pixels.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let lost = 0
  for (let i = 0; i < data.length; i += info.channels) {
    const clear = 255 - data[i + info.channels - 1]
    if (clear === 0) continue
    // Scaling has already dropped them: they could have been any.
    if (scaled) return true
    lost += (clear / 255) * (Math.max(data[i], data[i + 1], data[i + 2]) / 255)
  }
  return lost / (info.width * info.height) > MAX_LOST
}

/** Writes the two WebPs of the image, upright and with its proportions; an animation's first frame. */
async function makeCopies(from: string, thumbnailTo: string, sceneTo: string) {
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
  const { format, space, hasAlpha, isProgressive, autoOrient } = await image.metadata()
  const { width, height } = autoOrient
  const limit = format === 'heif' ? MAX_AVIF_PIXELS : isProgressive || format === 'gif' ? MAX_WHOLE_PIXELS : MAX_PIXELS
  if (width * height > limit) throw new Error(`Too large for its format: ${width}×${height}`)
  const [short, long] = [Math.min(width, height), Math.max(width, height)]

  // The image is decoded once, to the scene copy's size; both are made of that. An RGB
  // image keeps its color profile, unconverted: the scene ignores profiles, so it draws
  // a copy with the same colors as the image, and the panel applies it to both.
  const scale = Math.min(1, Math.max(SCENE_LONG_SIDE / long, SCENE_SHORT_SIDE / short), MAX_SCENE_LONG_SIDE / long)
  const upright = image.autoOrient().resize(...sized(width, height, scale), { fit: 'fill' })
  if (space === 'srgb') upright.keepIccProfile()
  const pixels = await upright.png({ compressionLevel: 0 }).toBuffer()
  const copy = () => (space === 'srgb' ? sharp(pixels).keepIccProfile() : sharp(pixels))

  const small = Math.min(1, SHORT_SIDE / short, MAX_LONG_SIDE / long)
  await copy()
    .resize(...sized(width, height, small), { fit: 'fill' })
    .webp({ quality: 75, effort: 6 })
    .toFile(thumbnailTo)

  // Browsers convert CMYK their own way.
  if (space === 'cmyk' || (hasAlpha && (await hidesColor(copy(), scale < 1)))) return console.log('panel')
  const scene = await copy().removeAlpha().webp({ quality: 80 }).toBuffer()
  if (scene.length > statSync(from).size * WORTH_KEEPING) return
  writeFileSync(sceneTo, scene)
  console.log('scene')
}

// Short of memory, Linux ends this process before the server. Elsewhere there is no such file.
try {
  writeFileSync('/proc/self/oom_score_adj', '1000')
} catch {
  // Not Linux, or not allowed: the limits above still hold.
}
await makeCopies(process.argv[2], process.argv[3], process.argv[4])
