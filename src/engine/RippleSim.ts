import * as THREE from 'three'
import waveFragmentShader from './shaders/wave.frag?raw'

export const RIPPLE_SIMULATION_RESOLUTION = 256
const MAX_IMPULSES_PER_STEP = 16
const FIXED_STEP_SECONDS = 1 / 60
const MAX_FRAME_DELTA_SECONDS = 0.1
const MAX_STEPS_PER_UPDATE = 4
const IMPULSE_RADIUS = 0.014
const WAVE_COEFFICIENT = 0.2
const DAMPING = 0.995

const simulationVertexShader = `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

export class RippleSim {
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.Camera()
  private readonly geometry = new THREE.PlaneGeometry(2, 2)
  private readonly impulseQueuePositions = new Float32Array(MAX_IMPULSES_PER_STEP * 2)
  private readonly impulseQueueStrengths = new Float32Array(MAX_IMPULSES_PER_STEP)
  private readonly shaderImpulsePositions = Array.from(
    { length: MAX_IMPULSES_PER_STEP },
    () => new THREE.Vector2(),
  )
  private readonly shaderImpulseStrengths = new Float32Array(MAX_IMPULSES_PER_STEP)
  private readonly uniforms: {
    uState: { value: THREE.Texture | null }
    uTexelSize: { value: THREE.Vector2 }
    uImpulseCount: { value: number }
    uImpulsePositions: { value: THREE.Vector2[] }
    uImpulseStrengths: { value: Float32Array }
    uImpulseRadius: { value: number }
    uWaveCoefficient: { value: number }
    uDamping: { value: number }
  }
  private readonly material: THREE.ShaderMaterial
  private readonly firstTarget: THREE.WebGLRenderTarget
  private readonly secondTarget: THREE.WebGLRenderTarget
  private readTarget: THREE.WebGLRenderTarget
  private writeTarget: THREE.WebGLRenderTarget
  private queuedImpulseHead = 0
  private queuedImpulseCount = 0
  private accumulator = 0
  private disposed = false

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer
    this.assertFloatRenderTargetSupport()

    this.firstTarget = this.createTarget()
    this.secondTarget = this.createTarget()
    this.readTarget = this.firstTarget
    this.writeTarget = this.secondTarget

    this.uniforms = {
      uState: { value: this.readTarget.texture },
      uTexelSize: {
        value: new THREE.Vector2(
          1 / RIPPLE_SIMULATION_RESOLUTION,
          1 / RIPPLE_SIMULATION_RESOLUTION,
        ),
      },
      uImpulseCount: { value: 0 },
      uImpulsePositions: { value: this.shaderImpulsePositions },
      uImpulseStrengths: { value: this.shaderImpulseStrengths },
      uImpulseRadius: { value: IMPULSE_RADIUS },
      uWaveCoefficient: { value: WAVE_COEFFICIENT },
      uDamping: { value: DAMPING },
    }

    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: simulationVertexShader,
      fragmentShader: waveFragmentShader,
      depthTest: false,
      depthWrite: false,
    })

    this.scene.add(new THREE.Mesh(this.geometry, this.material))
    this.clearTargets()
  }

  get texture(): THREE.Texture {
    return this.readTarget.texture
  }

  addImpulse(position: Readonly<THREE.Vector2>, strength = 0.4): void {
    if (this.disposed) {
      throw new Error('Cannot add a ripple to a disposed simulation.')
    }

    if (
      !Number.isFinite(position.x) ||
      !Number.isFinite(position.y) ||
      position.x < 0 ||
      position.x > 1 ||
      position.y < 0 ||
      position.y > 1
    ) {
      throw new RangeError('Ripple positions must be finite UV coordinates between 0 and 1.')
    }

    if (!Number.isFinite(strength) || Math.abs(strength) > 1) {
      throw new RangeError('Ripple strength must be a finite value between -1 and 1.')
    }

    let queueIndex: number

    if (this.queuedImpulseCount === MAX_IMPULSES_PER_STEP) {
      queueIndex = this.queuedImpulseHead
      this.queuedImpulseHead = (this.queuedImpulseHead + 1) % MAX_IMPULSES_PER_STEP
    } else {
      queueIndex =
        (this.queuedImpulseHead + this.queuedImpulseCount) % MAX_IMPULSES_PER_STEP
      this.queuedImpulseCount += 1
    }

    this.impulseQueuePositions[queueIndex * 2] = position.x
    this.impulseQueuePositions[queueIndex * 2 + 1] = position.y
    this.impulseQueueStrengths[queueIndex] = strength
  }

  update(deltaSeconds: number): void {
    if (this.disposed) {
      throw new Error('Cannot update a disposed simulation.')
    }

    if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) {
      throw new RangeError('Ripple simulation time must be a finite, non-negative value.')
    }

    this.accumulator += Math.min(deltaSeconds, MAX_FRAME_DELTA_SECONDS)

    let steps = 0
    while (this.accumulator >= FIXED_STEP_SECONDS && steps < MAX_STEPS_PER_UPDATE) {
      this.step()
      this.accumulator -= FIXED_STEP_SECONDS
      steps += 1
    }

    if (steps === MAX_STEPS_PER_UPDATE) {
      this.accumulator = 0
    }
  }

  dispose(): void {
    if (this.disposed) return

    this.disposed = true
    this.geometry.dispose()
    this.material.dispose()
    this.firstTarget.dispose()
    this.secondTarget.dispose()
    this.scene.clear()
  }

  private assertFloatRenderTargetSupport(): void {
    const supportsFloatColorBuffers =
      this.renderer.extensions.has('EXT_color_buffer_float') ||
      this.renderer.extensions.has('EXT_color_buffer_half_float')

    if (!supportsFloatColorBuffers) {
      throw new Error('Ripple simulation requires floating-point color-buffer support.')
    }
  }

  private createTarget(): THREE.WebGLRenderTarget {
    const target = new THREE.WebGLRenderTarget(
      RIPPLE_SIMULATION_RESOLUTION,
      RIPPLE_SIMULATION_RESOLUTION,
      {
        format: THREE.RGBAFormat,
        type: THREE.HalfFloatType,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        depthBuffer: false,
        stencilBuffer: false,
      },
    )

    target.texture.colorSpace = THREE.NoColorSpace
    target.texture.generateMipmaps = false

    return target
  }

  private clearTargets(): void {
    const previousTarget = this.renderer.getRenderTarget()
    const previousClearColor = this.renderer.getClearColor(new THREE.Color())
    const previousClearAlpha = this.renderer.getClearAlpha()

    try {
      this.renderer.setClearColor(0x000000, 0)
      this.renderer.setRenderTarget(this.firstTarget)
      this.renderer.clear(true, false, false)
      this.renderer.setRenderTarget(this.secondTarget)
      this.renderer.clear(true, false, false)
    } finally {
      this.renderer.setClearColor(previousClearColor, previousClearAlpha)
      this.renderer.setRenderTarget(previousTarget)
    }
  }

  private step(): void {
    const impulseCount = Math.min(this.queuedImpulseCount, MAX_IMPULSES_PER_STEP)

    for (let index = 0; index < impulseCount; index += 1) {
      const queueIndex = (this.queuedImpulseHead + index) % MAX_IMPULSES_PER_STEP

      this.shaderImpulsePositions[index].set(
        this.impulseQueuePositions[queueIndex * 2],
        this.impulseQueuePositions[queueIndex * 2 + 1],
      )
      this.shaderImpulseStrengths[index] = this.impulseQueueStrengths[queueIndex]
    }

    this.uniforms.uState.value = this.readTarget.texture
    this.uniforms.uImpulseCount.value = impulseCount

    const previousTarget = this.renderer.getRenderTarget()

    try {
      this.renderer.setRenderTarget(this.writeTarget)
      this.renderer.render(this.scene, this.camera)
    } finally {
      this.renderer.setRenderTarget(previousTarget)
    }

    const previousReadTarget = this.readTarget
    this.readTarget = this.writeTarget
    this.writeTarget = previousReadTarget

    if (impulseCount > 0) {
      this.queuedImpulseHead =
        (this.queuedImpulseHead + impulseCount) % MAX_IMPULSES_PER_STEP
      this.queuedImpulseCount -= impulseCount
    }
  }
}
