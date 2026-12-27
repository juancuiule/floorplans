// Browsers without a usable graphics card draw WebGL on the CPU, and say so in
// the renderer's name. A full frame takes about a second there. The name is the
// only sign used: timing frames would also catch a fast card that another
// program keeps busy. A slow but real graphics chip is not caught, nor is a
// browser that hides the name; both keep the full picture.

// Bare "LLVM" or "Mesa" would be wrong: drivers for real cards mention them too.
const SOFTWARE = /swiftshader|llvmpipe|softpipe|lavapipe|microsoft basic render|software renderer|software rasterizer/i

export const isSoftwareRenderer = (name: string) => SOFTWARE.test(name)

/** What draws this canvas, as the browser names it. */
export function rendererName(context: WebGLRenderingContext | WebGL2RenderingContext) {
  const info = context.getExtension('WEBGL_debug_renderer_info')
  return String(context.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : context.RENDERER))
}
