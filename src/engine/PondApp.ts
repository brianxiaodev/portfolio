import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RippleSim, RIPPLE_SIMULATION_RESOLUTION } from './RippleSim'
import waterFragmentShader from './shaders/water.frag?raw'
import waterVertexShader from './shaders/water.vert?raw'

const POND_SIZE = 30
const POND_SEGMENTS = 128
const WAVE_HEIGHT = 0.45
const CLICK_IMPULSE_STRENGTH = 0.45
const DRAG_IMPULSE_STRENGTH = 0.14
const TRAIL_SAMPLE_SPACING = 0.012
const MAX_TRAIL_SAMPLES_PER_FRAME = 12

export class PondApp {
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene: THREE.Scene
  private readonly camera: THREE.PerspectiveCamera
  private readonly controls: OrbitControls
  private readonly rippleSim: RippleSim
  private readonly raycaster = new THREE.Raycaster()
  private readonly raycastIntersections: THREE.Intersection[] = []
  private readonly pointerNdc = new THREE.Vector2()
  private readonly currentRippleUv = new THREE.Vector2()
  private readonly previousRippleUv = new THREE.Vector2()
  private readonly interpolatedRippleUv = new THREE.Vector2()
  private readonly pondGeometry: THREE.PlaneGeometry
  private readonly pondMaterial: THREE.ShaderMaterial
  private readonly pondSurface: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private animationFrameId: number | null = null
  private activePointerId: number | null = null
  private pointerClientX = 0
  private pointerClientY = 0
  private pointerSamplePending = false
  private hasPreviousRippleUv = false
  private lastFrameTime: number | null = null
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

    this.rippleSim = new RippleSim(this.renderer)
    this.pondGeometry = new THREE.PlaneGeometry(
      POND_SIZE,
      POND_SIZE,
      POND_SEGMENTS,
      POND_SEGMENTS,
    )
    this.pondGeometry.rotateX(-Math.PI / 2)

    this.pondMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uRippleState: { value: this.rippleSim.texture },
        uTexelSize: { value: 1 / RIPPLE_SIMULATION_RESOLUTION },
        uWaveHeight: { value: WAVE_HEIGHT },
        uSurfaceSize: { value: POND_SIZE },
        uBaseColor: { value: new THREE.Color(0xf4f1e8) },
      },
      vertexShader: waterVertexShader,
      fragmentShader: waterFragmentShader,
      toneMapped: false,
    })

    this.pondSurface = new THREE.Mesh(this.pondGeometry, this.pondMaterial)
    this.scene.add(this.pondSurface)

    const ownerDocument = this.renderer.domElement.ownerDocument
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown)
    ownerDocument.addEventListener('pointermove', this.handlePointerMove)
    ownerDocument.addEventListener('pointerup', this.handlePointerUp)
    ownerDocument.addEventListener('pointercancel', this.handlePointerCancel)

    window.addEventListener('resize', this.handleResize)
    this.handleResize()
    this.animationFrameId = window.requestAnimationFrame(this.renderFrame)
  }

  dispose(): void {
    if (this.disposed) return

    this.disposed = true
    window.removeEventListener('resize', this.handleResize)

    const ownerDocument = this.renderer.domElement.ownerDocument
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown)
    ownerDocument.removeEventListener('pointermove', this.handlePointerMove)
    ownerDocument.removeEventListener('pointerup', this.handlePointerUp)
    ownerDocument.removeEventListener('pointercancel', this.handlePointerCancel)

    this.controls.dispose()

    if (this.animationFrameId !== null) {
      window.cancelAnimationFrame(this.animationFrameId)
      this.animationFrameId = null
    }

    this.rippleSim.dispose()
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

  private handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || !event.isPrimary || this.activePointerId !== null) return

    this.activePointerId = event.pointerId
    this.pointerClientX = event.clientX
    this.pointerClientY = event.clientY
    this.pointerSamplePending = false
    this.hasPreviousRippleUv = this.getPondUv(
      event.clientX,
      event.clientY,
      this.currentRippleUv,
    )

    if (this.hasPreviousRippleUv) {
      this.rippleSim.addImpulse(this.currentRippleUv, CLICK_IMPULSE_STRENGTH)
      this.previousRippleUv.copy(this.currentRippleUv)
    }
  }

  private handlePointerMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) return

    this.pointerClientX = event.clientX
    this.pointerClientY = event.clientY
    this.pointerSamplePending = true
  }

  private handlePointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) return

    this.pointerClientX = event.clientX
    this.pointerClientY = event.clientY
    this.pointerSamplePending = true
    this.activePointerId = null
  }

  private handlePointerCancel = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) return

    this.activePointerId = null
    this.pointerSamplePending = false
    this.hasPreviousRippleUv = false
  }

  private getPondUv(clientX: number, clientY: number, target: THREE.Vector2): boolean {
    const bounds = this.renderer.domElement.getBoundingClientRect()
    const x = clientX - bounds.left
    const y = clientY - bounds.top

    if (
      bounds.width === 0 ||
      bounds.height === 0 ||
      x < 0 ||
      y < 0 ||
      x > bounds.width ||
      y > bounds.height
    ) {
      return false
    }

    this.pointerNdc.set((x / bounds.width) * 2 - 1, 1 - (y / bounds.height) * 2)
    this.raycaster.setFromCamera(this.pointerNdc, this.camera)
    this.raycastIntersections.length = 0
    this.raycaster.intersectObject(this.pondSurface, false, this.raycastIntersections)

    const intersection = this.raycastIntersections[0]
    if (!intersection?.uv) return false

    target.copy(intersection.uv)
    return true
  }

  private processPointerSample(): void {
    if (!this.pointerSamplePending) return

    this.pointerSamplePending = false

    if (!this.getPondUv(this.pointerClientX, this.pointerClientY, this.currentRippleUv)) {
      this.hasPreviousRippleUv = false
      return
    }

    if (!this.hasPreviousRippleUv) {
      this.rippleSim.addImpulse(this.currentRippleUv, CLICK_IMPULSE_STRENGTH)
      this.previousRippleUv.copy(this.currentRippleUv)
      this.hasPreviousRippleUv = true
      return
    }

    const distance = this.previousRippleUv.distanceTo(this.currentRippleUv)
    const sampleCount = Math.min(
      MAX_TRAIL_SAMPLES_PER_FRAME,
      Math.ceil(distance / TRAIL_SAMPLE_SPACING),
    )

    for (let index = 1; index <= sampleCount; index += 1) {
      const progress = index / sampleCount
      this.interpolatedRippleUv.set(
        THREE.MathUtils.lerp(this.previousRippleUv.x, this.currentRippleUv.x, progress),
        THREE.MathUtils.lerp(this.previousRippleUv.y, this.currentRippleUv.y, progress),
      )
      this.rippleSim.addImpulse(this.interpolatedRippleUv, DRAG_IMPULSE_STRENGTH)
    }

    this.previousRippleUv.copy(this.currentRippleUv)

    if (this.activePointerId === null) {
      this.hasPreviousRippleUv = false
    }
  }

  private renderFrame = (time: number): void => {
    if (this.disposed) return

    const deltaSeconds =
      this.lastFrameTime === null ? 0 : Math.max(0, (time - this.lastFrameTime) / 1000)
    this.lastFrameTime = time

    this.controls.update()
    this.processPointerSample()
    this.rippleSim.update(deltaSeconds)
    this.pondMaterial.uniforms.uRippleState.value = this.rippleSim.texture
    this.renderer.render(this.scene, this.camera)
    this.animationFrameId = window.requestAnimationFrame(this.renderFrame)
  }
}
