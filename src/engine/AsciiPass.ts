import * as THREE from 'three'
import asciiFragmentShader from './shaders/ascii.frag?raw'
import asciiVertexShader from './shaders/ascii.vert?raw'
import waterDataFragmentShader from './shaders/water-data.frag?raw'
import waterDataVertexShader from './shaders/water-data.vert?raw'

const ASCII_GLYPHS = ' .:-=+*#%@'
const GLYPH_CELL_WIDTH = 32
const GLYPH_CELL_HEIGHT = 48
const GLYPH_FONT_SIZE = 40
const GLYPH_PADDING = 2 / GLYPH_CELL_WIDTH
const ASCII_CELL_WIDTH = 8
const ASCII_CELL_HEIGHT = 12

interface AsciiUniforms extends Record<string, THREE.IUniform> {
  uSceneTexture: { value: THREE.Texture }
  uFishMask: { value: THREE.Texture }
  uWaterData: { value: THREE.Texture }
  uGlyphAtlas: { value: THREE.Texture }
  uResolution: { value: THREE.Vector2 }
  uCellSize: { value: THREE.Vector2 }
  uGlyphCount: { value: number }
  uGlyphPadding: { value: number }
  uInverseProjection: { value: THREE.Matrix4 }
  uCameraWorldMatrix: { value: THREE.Matrix4 }
}

function createGlyphAtlas(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = GLYPH_CELL_WIDTH * ASCII_GLYPHS.length
  canvas.height = GLYPH_CELL_HEIGHT

  const context = canvas.getContext('2d')
  if (!context) {
    throw new Error('Unable to create the ASCII glyph atlas canvas context.')
  }

  context.clearRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#ffffff'
  context.font = `${GLYPH_FONT_SIZE}px monospace`
  context.textAlign = 'center'
  context.textBaseline = 'middle'

  for (let index = 0; index < ASCII_GLYPHS.length; index += 1) {
    context.fillText(
      ASCII_GLYPHS[index],
      index * GLYPH_CELL_WIDTH + GLYPH_CELL_WIDTH / 2,
      GLYPH_CELL_HEIGHT / 2,
    )
  }

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.NoColorSpace
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = false
  return texture
}

function createMaskTarget(depthBuffer: boolean): THREE.WebGLRenderTarget {
  const target = new THREE.WebGLRenderTarget(1, 1, {
    format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer,
    stencilBuffer: false,
  })
  target.texture.colorSpace = THREE.NoColorSpace
  target.texture.generateMipmaps = false
  return target
}

export class AsciiPass {
  private readonly sceneTarget: THREE.WebGLRenderTarget
  private readonly fishMaskTarget: THREE.WebGLRenderTarget
  private readonly waterDataTarget: THREE.WebGLRenderTarget
  private readonly glyphAtlas: THREE.CanvasTexture
  private readonly fishMaskMaterial: THREE.MeshBasicMaterial
  private readonly waterDataMaterial: THREE.ShaderMaterial
  private readonly waterDataScene = new THREE.Scene()
  private readonly waterDataSurface: THREE.Mesh
  private readonly uniforms: AsciiUniforms
  private readonly material: THREE.ShaderMaterial
  private readonly geometry = new THREE.PlaneGeometry(2, 2)
  private readonly postProcessScene = new THREE.Scene()
  private readonly postProcessCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly clearColorScratch = new THREE.Color()

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly waterSurface: THREE.Mesh,
  ) {
    this.sceneTarget = new THREE.WebGLRenderTarget(1, 1, {
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    })
    this.sceneTarget.texture.colorSpace = THREE.NoColorSpace
    this.sceneTarget.texture.generateMipmaps = false
    this.fishMaskTarget = createMaskTarget(true)
    this.waterDataTarget = createMaskTarget(false)
    this.glyphAtlas = createGlyphAtlas()

    this.fishMaskMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
    this.waterDataMaterial = new THREE.ShaderMaterial({
      vertexShader: waterDataVertexShader,
      fragmentShader: waterDataFragmentShader,
      depthWrite: false,
      toneMapped: false,
    })
    this.waterDataSurface = new THREE.Mesh(
      waterSurface.geometry,
      this.waterDataMaterial,
    )
    this.waterDataScene.add(this.waterDataSurface)

    this.uniforms = {
      uSceneTexture: { value: this.sceneTarget.texture },
      uFishMask: { value: this.fishMaskTarget.texture },
      uWaterData: { value: this.waterDataTarget.texture },
      uGlyphAtlas: { value: this.glyphAtlas },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uCellSize: { value: new THREE.Vector2(ASCII_CELL_WIDTH, ASCII_CELL_HEIGHT) },
      uGlyphCount: { value: ASCII_GLYPHS.length },
      uGlyphPadding: { value: GLYPH_PADDING },
      uInverseProjection: { value: new THREE.Matrix4() },
      uCameraWorldMatrix: { value: new THREE.Matrix4() },
    }
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: asciiVertexShader,
      fragmentShader: asciiFragmentShader,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    })

    const quad = new THREE.Mesh(this.geometry, this.material)
    quad.frustumCulled = false
    this.postProcessScene.add(quad)
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    const targetWidth = Math.max(1, Math.floor(width * pixelRatio))
    const targetHeight = Math.max(1, Math.floor(height * pixelRatio))

    this.sceneTarget.setSize(targetWidth, targetHeight)
    this.fishMaskTarget.setSize(targetWidth, targetHeight)
    this.waterDataTarget.setSize(targetWidth, targetHeight)
    this.uniforms.uResolution.value.set(targetWidth, targetHeight)
    this.uniforms.uCellSize.value.set(
      ASCII_CELL_WIDTH * pixelRatio,
      ASCII_CELL_HEIGHT * pixelRatio,
    )
  }

  render(
    scene: THREE.Scene,
    camera: THREE.Camera,
  ): void {
    const previousRenderTarget = this.renderer.getRenderTarget()
    camera.updateMatrixWorld()
    this.uniforms.uInverseProjection.value.copy(camera.projectionMatrixInverse)
    this.uniforms.uCameraWorldMatrix.value.copy(camera.matrixWorld)
    this.copyWaterSurfaceTransform()

    try {
      this.renderer.setRenderTarget(this.sceneTarget)
      this.renderer.render(scene, camera)
      this.renderFishMask(scene, camera)
      this.renderWaterData(camera)
    } finally {
      this.renderer.setRenderTarget(previousRenderTarget)
    }

    this.renderer.render(this.postProcessScene, this.postProcessCamera)
  }

  dispose(): void {
    this.sceneTarget.dispose()
    this.fishMaskTarget.dispose()
    this.waterDataTarget.dispose()
    this.glyphAtlas.dispose()
    this.fishMaskMaterial.dispose()
    this.waterDataMaterial.dispose()
    this.material.dispose()
    this.geometry.dispose()
    this.waterDataScene.clear()
    this.postProcessScene.clear()
  }

  private copyWaterSurfaceTransform(): void {
    this.waterDataSurface.position.copy(this.waterSurface.position)
    this.waterDataSurface.quaternion.copy(this.waterSurface.quaternion)
    this.waterDataSurface.scale.copy(this.waterSurface.scale)
    this.waterDataSurface.visible = this.waterSurface.visible
  }

  private renderFishMask(scene: THREE.Scene, camera: THREE.Camera): void {
    const previousRenderTarget = this.renderer.getRenderTarget()
    const previousBackground = scene.background
    const previousOverrideMaterial = scene.overrideMaterial
    const previousWaterVisibility = this.waterSurface.visible
    const previousAutoClear = this.renderer.autoClear
    const previousClearAlpha = this.renderer.getClearAlpha()
    this.renderer.getClearColor(this.clearColorScratch)

    try {
      scene.background = null
      scene.overrideMaterial = this.fishMaskMaterial
      this.waterSurface.visible = false
      this.renderer.autoClear = true
      this.renderer.setClearColor(0x000000, 0)
      this.renderer.setRenderTarget(this.fishMaskTarget)
      this.renderer.render(scene, camera)
    } finally {
      scene.background = previousBackground
      scene.overrideMaterial = previousOverrideMaterial
      this.waterSurface.visible = previousWaterVisibility
      this.renderer.autoClear = previousAutoClear
      this.renderer.setClearColor(this.clearColorScratch, previousClearAlpha)
      this.renderer.setRenderTarget(previousRenderTarget)
    }
  }

  private renderWaterData(camera: THREE.Camera): void {
    const previousRenderTarget = this.renderer.getRenderTarget()
    const previousAutoClear = this.renderer.autoClear
    const previousClearAlpha = this.renderer.getClearAlpha()
    this.renderer.getClearColor(this.clearColorScratch)

    try {
      this.renderer.autoClear = true
      this.renderer.setClearColor(0x000000, 0)
      this.renderer.setRenderTarget(this.waterDataTarget)
      this.renderer.render(this.waterDataScene, camera)
    } finally {
      this.renderer.autoClear = previousAutoClear
      this.renderer.setClearColor(this.clearColorScratch, previousClearAlpha)
      this.renderer.setRenderTarget(previousRenderTarget)
    }
  }
}
