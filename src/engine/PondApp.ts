import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

export class PondApp {
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene: THREE.Scene
  private readonly camera: THREE.PerspectiveCamera
  private readonly controls: OrbitControls
  private readonly pondGeometry: THREE.PlaneGeometry
  private readonly pondMaterial: THREE.MeshBasicMaterial
  private animationFrameId: number | null = null
  private disposed = false

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
    this.renderer.setClearColor(0xe8ddc7)

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0xe8ddc7)

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100)
    this.camera.position.set(0, 7, 9)
    this.camera.lookAt(0, 0, 0)

    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.target.set(0, 0, 0)
    this.controls.enableDamping = true
    this.controls.enablePan = false
    this.controls.enableZoom = false
    this.controls.maxPolarAngle = Math.PI / 2.2
    this.controls.update()

    this.pondGeometry = new THREE.PlaneGeometry(30, 30)
    this.pondGeometry.rotateX(-Math.PI / 2)
    this.pondMaterial = new THREE.MeshBasicMaterial({ color: 0xf4f1e8 })

    const pondSurface = new THREE.Mesh(this.pondGeometry, this.pondMaterial)
    this.scene.add(pondSurface)

    window.addEventListener('resize', this.handleResize)
    this.handleResize()
    this.animationFrameId = window.requestAnimationFrame(this.renderFrame)
  }

  dispose(): void {
    if (this.disposed) return

    this.disposed = true
    window.removeEventListener('resize', this.handleResize)
    this.controls.dispose()

    if (this.animationFrameId !== null) {
      window.cancelAnimationFrame(this.animationFrameId)
      this.animationFrameId = null
    }

    this.pondGeometry.dispose()
    this.pondMaterial.dispose()
    this.renderer.dispose()
  }

  private handleResize = (): void => {
    const width = this.renderer.domElement.clientWidth
    const height = this.renderer.domElement.clientHeight

    if (width === 0 || height === 0) return

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.setSize(width, height, false)

    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  private renderFrame = (): void => {
    if (this.disposed) return

    this.controls.update()
    this.renderer.render(this.scene, this.camera)
    this.animationFrameId = window.requestAnimationFrame(this.renderFrame)
  }
}
