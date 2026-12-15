import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { AsciiPass } from './AsciiPass'
import { FishSystem } from './FishSystem'
import { RippleSim, RIPPLE_SIMULATION_RESOLUTION } from './RippleSim'
import waterFragmentShader from './shaders/water.frag?raw'
import waterVertexShader from './shaders/water.vert?raw'

const POND_SIZE = 30
const POND_RADIAL_SEGMENTS = 128
const POND_ANGULAR_SEGMENTS = 256
const CAMERA_START_HEIGHT = POND_SIZE * (2 / 3)
const POND_DIAGONAL_SCALE = 1.3
const WAVE_HEIGHT = 0.45
const CLICK_IMPULSE_STRENGTH = -0.3
const DRAG_IMPULSE_STRENGTH = -0.1
const FISH_WAKE_IMPULSE_STRENGTH = -0.02
const TRAIL_SAMPLE_SPACING = 0.012
const MAX_TRAIL_SAMPLES_PER_FRAME = 12

function getPondSurfaceDiameter(
  width: number,
  height: number,
  cameraFov: number,
): number {
  const visibleWorldHeight =
    2 * CAMERA_START_HEIGHT * Math.tan(THREE.MathUtils.degToRad(cameraFov / 2))
  const visibleWorldWidth = visibleWorldHeight * (width / height)

  return Math.hypot(visibleWorldWidth, visibleWorldHeight) * POND_DIAGONAL_SCALE
}

function createCircularPondGeometry(
  radius: number,
  radialSegments: number,
  angularSegments: number,
): THREE.BufferGeometry {
  const verticesPerRing = angularSegments + 1
  const vertexCount = 1 + radialSegments * verticesPerRing
  const positions = new Float32Array(vertexCount * 3)
  const uvs = new Float32Array(vertexCount * 2)
  const indexCount = angularSegments * 3 + (radialSegments - 1) * angularSegments * 6
  const indices = new Uint16Array(indexCount)

  uvs[0] = 0.5
  uvs[1] = 0.5

  for (let ring = 1; ring <= radialSegments; ring += 1) {
    const ringRadius = (ring / radialSegments) * radius
    const ringStart = 1 + (ring - 1) * verticesPerRing

    for (let segment = 0; segment <= angularSegments; segment += 1) {
      const angle = (segment / angularSegments) * Math.PI * 2
      const x = Math.cos(angle) * ringRadius
      const y = Math.sin(angle) * ringRadius
      const vertexIndex = ringStart + segment

      positions[vertexIndex * 3] = x
      positions[vertexIndex * 3 + 1] = y
      uvs[vertexIndex * 2] = 0.5 + x / (radius * 2)
      uvs[vertexIndex * 2 + 1] = 0.5 + y / (radius * 2)
    }
  }

  let indexOffset = 0
  const firstRingStart = 1

  for (let segment = 0; segment < angularSegments; segment += 1) {
    indices[indexOffset] = 0
    indices[indexOffset + 1] = firstRingStart + segment
    indices[indexOffset + 2] = firstRingStart + segment + 1
    indexOffset += 3
  }

  for (let ring = 1; ring < radialSegments; ring += 1) {
    const innerRingStart = 1 + (ring - 1) * verticesPerRing
    const outerRingStart = innerRingStart + verticesPerRing

    for (let segment = 0; segment < angularSegments; segment += 1) {
      const innerCurrent = innerRingStart + segment
      const innerNext = innerCurrent + 1
      const outerCurrent = outerRingStart + segment
      const outerNext = outerCurrent + 1

      indices[indexOffset] = innerCurrent
      indices[indexOffset + 1] = outerCurrent
      indices[indexOffset + 2] = outerNext
      indices[indexOffset + 3] = innerCurrent
      indices[indexOffset + 4] = outerNext
      indices[indexOffset + 5] = innerNext
      indexOffset += 6
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  geometry.rotateX(-Math.PI / 2)

  return geometry
}

export class PondApp {
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene: THREE.Scene
  private readonly camera: THREE.PerspectiveCamera
  private readonly controls: OrbitControls
  private readonly asciiPass: AsciiPass
  private readonly fishSystem: FishSystem
  private readonly rippleSim: RippleSim
  private readonly raycaster = new THREE.Raycaster()
  private readonly raycastIntersections: THREE.Intersection[] = []
  private readonly pointerNdc = new THREE.Vector2()
  private readonly currentRippleUv = new THREE.Vector2()
  private readonly previousRippleUv = new THREE.Vector2()
  private readonly interpolatedRippleUv = new THREE.Vector2()
  private readonly fishWakeUv = new THREE.Vector2()
  private readonly currentPondPoint = new THREE.Vector3()
  private readonly previousPondPoint = new THREE.Vector3()
  private readonly interpolatedPondPoint = new THREE.Vector3()
  private readonly pondGeometry: THREE.BufferGeometry
  private readonly pondMaterial: THREE.ShaderMaterial
  private readonly pondSurface: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  private animationFrameId: number | null = null
  private activePointerId: number | null = null
  private pointerClientX = 0
  private pointerClientY = 0
  private pointerSamplePending = false
  private hasPreviousRippleUv = false
  private lastFrameTime: number | null = null
  private disposed = false

  private readonly addFishWakeImpulse = (x: number, z: number): void => {
    const surfaceDiameter = this.pondMaterial.uniforms.uSurfaceSize.value
    if (Math.hypot(x, z) > surfaceDiameter / 2) return

    this.fishWakeUv.set(
      0.5 + x / surfaceDiameter,
      0.5 - z / surfaceDiameter,
    )
    this.rippleSim.addImpulse(this.fishWakeUv, FISH_WAKE_IMPULSE_STRENGTH)
  }

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
    this.renderer.setClearColor(0xe8ddc7)

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0xe8ddc7)
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.3))

    const fishLight = new THREE.DirectionalLight(0xffffff, 2)
    fishLight.position.set(-4, 8, 3)
    this.scene.add(fishLight)

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100)
    this.camera.up.set(0, 1, 0)
    this.camera.position.set(0, CAMERA_START_HEIGHT, 0.001)
    this.camera.lookAt(0, 0, 0)

    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.target.set(0, 0, 0)
    this.controls.enableDamping = true
    this.controls.enablePan = false
    this.controls.enableZoom = false
    this.controls.mouseButtons.LEFT = null
    this.controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE
    this.controls.maxPolarAngle = Math.PI / 2.2
    this.controls.update()

    this.rippleSim = new RippleSim(this.renderer)
    this.pondGeometry = createCircularPondGeometry(
      POND_SIZE / 2,
      POND_RADIAL_SEGMENTS,
      POND_ANGULAR_SEGMENTS,
    )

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
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    })

    this.pondSurface = new THREE.Mesh(this.pondGeometry, this.pondMaterial)
    this.scene.add(this.pondSurface)
    this.asciiPass = new AsciiPass(
      this.renderer,
      this.pondSurface,
    )
    const initialCanvasWidth = canvas.clientWidth
    const initialCanvasHeight = canvas.clientHeight
    const initialPondRadius =
      initialCanvasWidth > 0 && initialCanvasHeight > 0
        ? getPondSurfaceDiameter(
            initialCanvasWidth,
            initialCanvasHeight,
            this.camera.fov,
          ) / 2
        : POND_SIZE / 2
    this.fishSystem = new FishSystem(this.scene, initialPondRadius)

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
    this.fishSystem.dispose()
    this.asciiPass.dispose()
    this.pondGeometry.dispose()
    this.pondMaterial.dispose()
    this.renderer.dispose()
  }

  private handleResize = (): void => {
    const width = this.renderer.domElement.clientWidth
    const height = this.renderer.domElement.clientHeight

    if (width === 0 || height === 0) return

    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
    this.renderer.setPixelRatio(pixelRatio)
    this.renderer.setSize(width, height, false)
    this.asciiPass.setSize(width, height, pixelRatio)

    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()

    const surfaceDiameter = getPondSurfaceDiameter(
      width,
      height,
      this.camera.fov,
    )
    const surfaceScale = surfaceDiameter / POND_SIZE

    this.pondSurface.scale.set(surfaceScale, 1, surfaceScale)
    this.pondMaterial.uniforms.uSurfaceSize.value = surfaceDiameter
    this.fishSystem.setPondRadius((POND_SIZE / 2) * surfaceScale)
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
      this.currentPondPoint,
    )

    if (this.hasPreviousRippleUv) {
      this.rippleSim.addImpulse(this.currentRippleUv, CLICK_IMPULSE_STRENGTH)
      this.previousRippleUv.copy(this.currentRippleUv)
      this.previousPondPoint.copy(this.currentPondPoint)
      this.fishSystem.scatterFromPoint(
        this.currentPondPoint.x,
        this.currentPondPoint.z,
      )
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

  private getPondUv(
    clientX: number,
    clientY: number,
    target: THREE.Vector2,
    targetWorldPoint?: THREE.Vector3,
  ): boolean {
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
    if (!intersection?.uv || (targetWorldPoint && !intersection.point)) return false

    target.copy(intersection.uv)
    targetWorldPoint?.copy(intersection.point)
    return true
  }

  private processPointerSample(): void {
    if (!this.pointerSamplePending) return

    this.pointerSamplePending = false

    if (
      !this.getPondUv(
        this.pointerClientX,
        this.pointerClientY,
        this.currentRippleUv,
        this.currentPondPoint,
      )
    ) {
      this.hasPreviousRippleUv = false
      return
    }

    if (!this.hasPreviousRippleUv) {
      this.rippleSim.addImpulse(this.currentRippleUv, CLICK_IMPULSE_STRENGTH)
      this.fishSystem.scatterFromPoint(
        this.currentPondPoint.x,
        this.currentPondPoint.z,
      )
      this.previousRippleUv.copy(this.currentRippleUv)
      this.previousPondPoint.copy(this.currentPondPoint)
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
      this.interpolatedPondPoint.lerpVectors(
        this.previousPondPoint,
        this.currentPondPoint,
        progress,
      )
      this.rippleSim.addImpulse(this.interpolatedRippleUv, DRAG_IMPULSE_STRENGTH)
      this.fishSystem.scatterFromPoint(
        this.interpolatedPondPoint.x,
        this.interpolatedPondPoint.z,
      )
    }

    this.previousRippleUv.copy(this.currentRippleUv)
    this.previousPondPoint.copy(this.currentPondPoint)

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
    this.fishSystem.update(deltaSeconds)
    this.fishSystem.drainSurfaceWakePositions(this.addFishWakeImpulse)
    this.rippleSim.update(deltaSeconds)
    this.pondMaterial.uniforms.uRippleState.value = this.rippleSim.texture
    this.asciiPass.render(this.scene, this.camera)
    this.animationFrameId = window.requestAnimationFrame(this.renderFrame)
  }
}
