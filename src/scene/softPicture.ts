import { EffectPass, ToneMappingEffect, type ToneMappingMode } from 'postprocessing'
import * as THREE from 'three'

/** Size of the soft picture next to the full one, per side. */
const SCALE = 0.5

/**
 * The soft picture: the scene at half size, stretched to the canvas and tone
 * mapped like the full one, without smoothed edges or contact shading (AO).
 * Its buffers are its own, so switching to and from the full picture
 * reallocates nothing. Makes them on the first render.
 */
export class SoftPicture {
  private readonly target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType })
  private readonly toScreen: EffectPass
  private readonly size = new THREE.Vector2()

  constructor(gl: THREE.WebGLRenderer, camera: THREE.Camera, toneMapping: ToneMappingMode) {
    this.toScreen = new EffectPass(camera, new ToneMappingEffect({ mode: toneMapping }))
    this.toScreen.initialize(gl, false, THREE.HalfFloatType)
    this.toScreen.renderToScreen = true
  }

  render(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    gl.getDrawingBufferSize(this.size)
    this.target.setSize(Math.ceil(this.size.x * SCALE), Math.ceil(this.size.y * SCALE))
    // The composer keeps it off between its own frames.
    const { autoClear } = gl
    gl.autoClear = true
    gl.setRenderTarget(this.target)
    gl.render(scene, camera)
    this.toScreen.render(gl, this.target, null, 0)
    gl.autoClear = autoClear
  }

  dispose() {
    this.target.dispose()
    this.toScreen.dispose()
  }
}
