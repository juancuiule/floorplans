import { useLoader } from '@react-three/fiber'
import { Component, type ReactNode } from 'react'
import * as THREE from 'three'
import type { ArtworkItem } from '../../model/decor'

/** Pauses before asking again for an image that did not load, in ms. After the last, only a new connection does. */
const PAUSES = [1000, 4000, 15_000, 60_000]

/**
 * An artwork whose image cannot be loaded (deleted from the library, or a link
 * from another space) shows as a blank print instead of failing the whole
 * scene: a load error thrown inside the canvas would otherwise unmount the app.
 * The image may only have been cut off, so it is asked for again a few times, and
 * when the browser is back online.
 */
export class ArtworkBoundary extends Component<{ item: ArtworkItem; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  private pauses = 0
  private timer?: ReturnType<typeof setTimeout>
  private mounted = false
  private asking = false

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.warn(`Artwork ${this.props.item.id}: ${error instanceof Error ? error.message : String(error)}`)
    this.askLater()
  }

  componentDidMount() {
    this.mounted = true
    window.addEventListener('online', this.online)
  }

  componentWillUnmount() {
    this.mounted = false
    clearTimeout(this.timer)
    window.removeEventListener('online', this.online)
  }

  private askLater() {
    if (this.mounted && this.pauses < PAUSES.length) this.timer = setTimeout(this.ask, PAUSES[this.pauses++])
  }

  private online = () => {
    if (!this.state.failed) return
    this.pauses = 0
    if (this.asking) return
    clearTimeout(this.timer)
    void this.ask()
  }

  /** The blank print stays until the image is in, then the loader forgets its failure and finds it in the browser's cache. */
  private ask = async () => {
    // Back online, it starts over.
    if (!navigator.onLine) return
    const { image } = this.props.item
    this.asking = true
    const loaded = await new THREE.ImageLoader().loadAsync(image).then(
      () => true,
      () => false,
    )
    this.asking = false
    if (!this.mounted) return
    if (!loaded) return this.askLater()
    useLoader.clear(THREE.TextureLoader, image)
    this.setState({ failed: false })
  }

  render() {
    if (!this.state.failed) return this.props.children
    const { w, h } = this.props.item.size
    return (
      <mesh position={[0, 0, 0.01]}>
        <boxGeometry args={[w, h, 0.02]} />
        <meshStandardMaterial color="#e4e1da" roughness={0.95} />
      </mesh>
    )
  }
}
