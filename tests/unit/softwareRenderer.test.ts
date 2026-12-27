import { describe, expect, it } from 'vitest'
import { isSoftwareRenderer } from '../../src/scene/softwareRenderer'

describe('isSoftwareRenderer', () => {
  it.each([
    'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
    'Google SwiftShader',
    'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'ANGLE (Mesa, llvmpipe (LLVM 15.0.7, 256 bits), OpenGL 4.5)',
    'llvmpipe, or similar',
    'Apple Software Renderer',
  ])('knows drawing on the CPU: %s', (name) => expect(isSoftwareRenderer(name)).toBe(true))

  it.each([
    'ANGLE (NVIDIA Corporation, NVIDIA GeForce GTX 1070 Ti/PCIe/SSE2, OpenGL ES 3.2)',
    'ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)',
    'ANGLE (AMD, AMD Radeon RX 6600 (radeonsi, navi23, LLVM 15.0.7, DRM 3.54), OpenGL 4.6)',
    'ANGLE (VMware, SVGA3D; build: RELEASE;  LLVM;, OpenGL 4.1)',
    'ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)',
    'Apple GPU',
    'Adreno (TM) 610',
    'Mali-G52',
    'WebKit WebGL',
    '',
  ])('takes nothing else for it: %s', (name) => expect(isSoftwareRenderer(name)).toBe(false))
})
