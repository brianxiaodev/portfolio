import * as THREE from 'three'

const FISH_DEPTH = -3
const BODY_HALF_LENGTH = 1.55
const BODY_LONGITUDINAL_SEGMENTS = 48
const BODY_RADIAL_SEGMENTS = 24
const BODY_HEIGHT = 0.32
const BODY_WIDTH = 0.37
const BODY_PROFILE_PEAK = 0.55
const BODY_PROFILE_POWER = 1.05
const BODY_COLOR = '#ffffff'
const PATCH_COLOR = '#eb5f0e'
const BLACK_PATCH_COLOR = '#211d19'
const SIDE_FIN_ATTACHMENTS = [
  { x: 0.98, scale: 1, outwardScale: 0.76 },
  { x: -0.1, scale: 0.72, outwardScale: 0.85 },
] as const
const SIDE_FIN_ANGLES = [Math.PI / 2, (Math.PI * 3) / 2] as const

interface BodyPatch {
  center: number
  lengthRadius: number
  angleCenter: number
  angleRadius: number
  color: 'orange' | 'black'
}

function createBodyPatches(): BodyPatch[] {
  const orangePatchCount = 9 + Math.floor(Math.random() * 4)
  const orangeAngleOffset = Math.random() * Math.PI * 2
  const orangeAngleStep = (Math.PI * 2) / orangePatchCount
  const orangePatches = Array.from({ length: orangePatchCount }, (_, index) => ({
    center: THREE.MathUtils.lerp(-0.72, 0.72, Math.random()),
    lengthRadius: THREE.MathUtils.lerp(0.2, 0.34, Math.random()),
    angleCenter: orangeAngleOffset + (index + Math.random()) * orangeAngleStep,
    angleRadius: THREE.MathUtils.lerp(0.55, 0.85, Math.random()),
    color: 'orange' as const,
  }))

  const blackPatchCount = 2 + Math.floor(Math.random() * 2)
  const blackAngleOffset = Math.random() * Math.PI * 2
  const blackAngleStep = (Math.PI * 2) / blackPatchCount
  const blackPatches = Array.from({ length: blackPatchCount }, (_, index) => ({
    center: THREE.MathUtils.lerp(-0.72, 0.72, Math.random()),
    lengthRadius: THREE.MathUtils.lerp(0.2, 0.32, Math.random()),
    angleCenter: blackAngleOffset + (index + Math.random()) * blackAngleStep,
    angleRadius: THREE.MathUtils.lerp(0.55, 0.85, Math.random()),
    color: 'black' as const,
  }))
  const finRootPatches = SIDE_FIN_ATTACHMENTS.flatMap(({ x }) =>
    SIDE_FIN_ANGLES.map((angleCenter) => ({
      center: x / BODY_HALF_LENGTH,
      lengthRadius: 0.18,
      angleCenter,
      angleRadius: 0.52,
      color: 'orange' as const,
    })),
  )

  return [...orangePatches, ...blackPatches, ...finRootPatches]
}

function getBodyProfile(alongBody: number): number {
  const distanceFromPeak =
    alongBody < BODY_PROFILE_PEAK
      ? (BODY_PROFILE_PEAK - alongBody) / (BODY_PROFILE_PEAK + 1)
      : (alongBody - BODY_PROFILE_PEAK) / (1 - BODY_PROFILE_PEAK)
  const taperPower = alongBody >= BODY_PROFILE_PEAK ? 0.55 : BODY_PROFILE_POWER

  return Math.pow(
    Math.max(0, 1 - distanceFromPeak * distanceFromPeak),
    taperPower,
  )
}

function createBodyGeometry(patches: readonly BodyPatch[]): THREE.BufferGeometry {
  const verticesPerRing = BODY_RADIAL_SEGMENTS + 1
  const vertexCount = (BODY_LONGITUDINAL_SEGMENTS + 1) * verticesPerRing
  const positions = new Float32Array(vertexCount * 3)
  const colors = new Float32Array(vertexCount * 3)
  const indices = new Uint16Array(
    BODY_LONGITUDINAL_SEGMENTS * BODY_RADIAL_SEGMENTS * 6,
  )
  const bodyColor = new THREE.Color(BODY_COLOR)
  const orangeColor = new THREE.Color(PATCH_COLOR)
  const blackColor = new THREE.Color(BLACK_PATCH_COLOR)
  const vertexColor = new THREE.Color()

  for (let lengthIndex = 0; lengthIndex <= BODY_LONGITUDINAL_SEGMENTS; lengthIndex += 1) {
    const alongBody = (lengthIndex / BODY_LONGITUDINAL_SEGMENTS) * 2 - 1
    const bodyProfile = getBodyProfile(alongBody)
    const verticalRadius = BODY_HEIGHT * bodyProfile
    const horizontalRadius = BODY_WIDTH * bodyProfile

    for (let radialIndex = 0; radialIndex <= BODY_RADIAL_SEGMENTS; radialIndex += 1) {
      const angle = (radialIndex / BODY_RADIAL_SEGMENTS) * Math.PI * 2
      const vertexIndex = lengthIndex * verticesPerRing + radialIndex
      const positionOffset = vertexIndex * 3
      const y = Math.cos(angle) * verticalRadius
      const z = Math.sin(angle) * horizontalRadius

      positions[positionOffset] = alongBody * BODY_HALF_LENGTH
      positions[positionOffset + 1] = y
      positions[positionOffset + 2] = z

      getBodyVertexColor(
        alongBody,
        angle,
        patches,
        bodyColor,
        orangeColor,
        blackColor,
        vertexColor,
      )

      colors[positionOffset] = vertexColor.r
      colors[positionOffset + 1] = vertexColor.g
      colors[positionOffset + 2] = vertexColor.b
    }
  }

  let indexOffset = 0
  for (let lengthIndex = 0; lengthIndex < BODY_LONGITUDINAL_SEGMENTS; lengthIndex += 1) {
    for (let radialIndex = 0; radialIndex < BODY_RADIAL_SEGMENTS; radialIndex += 1) {
      const current = lengthIndex * verticesPerRing + radialIndex
      const nextRing = current + verticesPerRing

      indices[indexOffset] = current
      indices[indexOffset + 1] = nextRing + 1
      indices[indexOffset + 2] = nextRing
      indices[indexOffset + 3] = current
      indices[indexOffset + 4] = current + 1
      indices[indexOffset + 5] = nextRing + 1
      indexOffset += 6
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.computeVertexNormals()

  return geometry
}

function getBodyVertexColor(
  alongBody: number,
  angle: number,
  patches: readonly BodyPatch[],
  bodyColor: THREE.Color,
  orangeColor: THREE.Color,
  blackColor: THREE.Color,
  target: THREE.Color,
): THREE.Color {
  let orangeBlend = 0
  let blackBlend = 0
  for (const patch of patches) {
    const blend = getPatchBlend(alongBody, angle, patch)
    if (patch.color === 'orange') {
      orangeBlend = Math.max(orangeBlend, blend)
    } else {
      blackBlend = Math.max(blackBlend, blend)
    }
  }
  const totalBlend = orangeBlend + blackBlend
  const patchCoverage = Math.min(totalBlend, 1)
  const blackMix = totalBlend > 0 ? blackBlend / totalBlend : 0

  return target.copy(orangeColor).lerp(blackColor, blackMix).lerp(bodyColor, 1 - patchCoverage)
}

function getPatchBlend(
  alongBody: number,
  angle: number,
  patch: BodyPatch,
): number {
  const lengthDistance = (alongBody - patch.center) / patch.lengthRadius
  const angleDifference = Math.atan2(
    Math.sin(angle - patch.angleCenter),
    Math.cos(angle - patch.angleCenter),
  )
  const widthDistance = angleDifference / patch.angleRadius
  const distance = Math.hypot(lengthDistance, widthDistance)
  return 1 - THREE.MathUtils.smoothstep(distance, 0.78, 1.08)
}

function createTailFinGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape()
  shape.moveTo(-0.02, -0.12)
  shape.bezierCurveTo(-0.42, -0.22, -0.95, -0.55, -1.35, -0.88)
  shape.quadraticCurveTo(-1.5, -1.02, -1.42, -0.75)
  shape.bezierCurveTo(-1.18, -0.4, -0.92, -0.16, -0.62, 0)
  shape.bezierCurveTo(-0.92, 0.16, -1.18, 0.4, -1.42, 0.75)
  shape.quadraticCurveTo(-1.5, 1.02, -1.35, 0.88)
  shape.bezierCurveTo(-0.95, 0.55, -0.42, 0.22, -0.02, 0.12)
  shape.bezierCurveTo(0.1, 0.1, 0.1, -0.1, -0.02, -0.12)

  const geometry = new THREE.ShapeGeometry(shape, 24)
  geometry.rotateX(-Math.PI / 2)
  return geometry
}

function createPectoralFinGeometry(
  side: 1 | -1,
  scale = 1,
  outwardScale = 1,
): THREE.BufferGeometry {
  const shape = new THREE.Shape()
  shape.moveTo(0.3, side * 0.08)
  shape.bezierCurveTo(0.1, side * 0.2, -0.12, side * 0.54, -0.45, side * 0.78)
  shape.quadraticCurveTo(-0.65, side * 0.96, -0.74, side * 0.84)
  shape.quadraticCurveTo(-0.78, side * 0.76, -0.62, side * 0.63)
  shape.bezierCurveTo(-0.48, side * 0.43, -0.43, side * 0.17, -0.38, side * 0.08)
  shape.quadraticCurveTo(-0.05, side * 0.02, 0.3, side * 0.08)
  shape.closePath()

  const geometry = new THREE.ShapeGeometry(shape, 24)
  geometry.rotateX(-Math.PI / 2)
  geometry.scale(scale * 1.2, 1, scale * outwardScale)
  return geometry
}

function createDorsalFinGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape()
  shape.moveTo(-0.9, 0.12)
  shape.bezierCurveTo(-0.72, 0.25, -0.43, 0.43, -0.12, 0.46)
  shape.quadraticCurveTo(0.02, 0.48, 0.14, 0.42)
  shape.bezierCurveTo(0.62, 0.38, 0.9, 0.2, 1.05, 0.18)
  shape.closePath()

  return new THREE.ShapeGeometry(shape, 16)
}

export class FishSystem {
  private readonly fish = new THREE.Group()
  private readonly geometries: THREE.BufferGeometry[] = []
  private readonly materials: THREE.Material[] = []
  private readonly bodyGeometry: THREE.BufferGeometry
  private disposed = false

  constructor(private readonly scene: THREE.Scene) {
    const bodyMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.68,
    })
    const finMaterial = new THREE.MeshStandardMaterial({
      color: BODY_COLOR,
      side: THREE.DoubleSide,
      roughness: 0.72,
    })

    const patches = createBodyPatches()
    this.bodyGeometry = createBodyGeometry(patches)
    this.addMesh(this.bodyGeometry, bodyMaterial)
    this.addMesh(createTailFinGeometry(), finMaterial, -1.15, 0.01, 0.015)
    this.addMesh(createDorsalFinGeometry(), finMaterial, 0, 0.01, 0.06)
    for (const attachment of SIDE_FIN_ATTACHMENTS) {
      this.addSideFinPair(
        finMaterial,
        attachment.x,
        attachment.scale,
        attachment.outwardScale,
      )
    }

    this.fish.position.set(0, FISH_DEPTH, 0)
    this.scene.add(this.fish)
  }

  dispose(): void {
    if (this.disposed) return

    this.disposed = true
    this.scene.remove(this.fish)

    for (const geometry of this.geometries) {
      geometry.dispose()
    }

    for (const material of this.materials) {
      material.dispose()
    }
  }

  private addMesh(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
  ): void {
    this.geometries.push(geometry)

    if (!this.materials.includes(material)) {
      this.materials.push(material)
    }

    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(x, y, z)
    this.fish.add(mesh)
  }

  private addSideFinPair(
    material: THREE.Material,
    x: number,
    scale = 1,
    outwardScale = 1,
  ): void {
    for (const side of [1, -1] as const) {
      this.addMesh(
        createPectoralFinGeometry(side, scale, outwardScale),
        material,
        x,
        0.01,
      )
    }
  }
}
