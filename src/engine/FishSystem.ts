import * as THREE from 'three'

const FISH_DEPTH = -3
const BODY_HALF_LENGTH = 1.55
const BODY_LONGITUDINAL_SEGMENTS = 48
const BODY_RADIAL_SEGMENTS = 24
const BODY_VERTICES_PER_RING = BODY_RADIAL_SEGMENTS + 1
const BODY_RING_COUNT = BODY_LONGITUDINAL_SEGMENTS + 1
const DORSAL_FIN_SEGMENTS = 48
const DORSAL_FIN_START_X = -0.9
const DORSAL_FIN_END_X = 1.05
const DORSAL_FIN_START_HEIGHT = 0.12
const DORSAL_FIN_END_HEIGHT = 0.18
const DORSAL_FIN_MAX_HEIGHT = 0.34
const BODY_HEIGHT = 0.32
const BODY_WIDTH = 0.37
const BODY_PROFILE_PEAK = 0.55
const BODY_PROFILE_POWER = 1.05
const BODY_COLOR = '#ffffff'
const PATCH_COLOR = '#eb5f0e'
const BLACK_PATCH_COLOR = '#211d19'
const FISH_COUNT = 3
const FIXED_STEP_SECONDS = 1 / 60
const PATH_HISTORY_SECONDS = 4
const PATH_HISTORY_CAPACITY = Math.ceil(PATH_HISTORY_SECONDS / FIXED_STEP_SECONDS)
const MAX_FRAME_DELTA_SECONDS = 0.1
const MIN_FISH_SPEED = 0.55
const MAX_FISH_SPEED = 1.15
const MAX_FISH_TURN_RATE = 0.35
const SCATTER_TURN_RATE = 4
const MAX_FISH_FORCE = 0.55
const NEIGHBOR_RADIUS = 4.5
const SEPARATION_RADIUS = BODY_HALF_LENGTH * 2 + BODY_WIDTH * 2 + 1.8
const SCATTER_RADIUS = 9
const SCATTER_DURATION = 3
const SCATTER_SPEED_BOOST = 4
const SCATTER_SPEED_RESPONSE = 24
const CRUISE_SPEED_RECOVERY = 3
const MIN_SCATTER_STRENGTH = 0.55
const SCATTER_STEERING_WEIGHT = 5
const BOUNDARY_LOOKAHEAD_SECONDS = 0.2
const BOUNDARY_MARGIN = 1
const BOUNDARY_STEERING_FRACTION = 0.6
const SEPARATION_WEIGHT = 2.2
const ALIGNMENT_WEIGHT = 0.25
const COHESION_WEIGHT = 0.2
const BOUNDARY_WEIGHT = 3.2
const WANDER_WEIGHT = 0.45
const WANDER_ANGLE = 0.7
const MIN_WANDER_ANGULAR_SPEED = 0.35
const MAX_WANDER_ANGULAR_SPEED = 0.65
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

interface FishAgent {
  group: THREE.Group
  velocity: THREE.Vector3
  acceleration: THREE.Vector3
  speed: number
  cruiseSpeed: number
  heading: number
  wanderPhase: number
  wanderAngularSpeed: number
  wanderAmplitude: number
  scatterSourceX: number
  scatterSourceZ: number
  scatterDirectionX: number
  scatterDirectionZ: number
  scatterTimeRemaining: number
  scatterStrength: number
  bodyGeometry: THREE.BufferGeometry
  bodyPositionAttribute: THREE.BufferAttribute
  baseBodyPositions: Float32Array
  bodyCenterline: Float32Array
  dorsalFinGeometry: THREE.BufferGeometry
  dorsalFinPositionAttribute: THREE.BufferAttribute
  baseDorsalFinPositions: Float32Array
  finAttachments: FishFinAttachment[]
  finPoseScratch: Float32Array
  positionHistory: Float32Array
  historyWriteIndex: number
  historyCount: number
}

interface FishFinAttachment {
  mesh: THREE.Mesh
  bodyX: number
  y: number
  z: number
}

interface DynamicGeometry {
  geometry: THREE.BufferGeometry
  positionAttribute: THREE.BufferAttribute
  basePositions: Float32Array
}

type FishBodyGeometry = DynamicGeometry

function createPositionHistory(
  position: THREE.Vector3,
  velocity: THREE.Vector3,
): Float32Array {
  const history = new Float32Array(PATH_HISTORY_CAPACITY * 2)

  for (let index = 0; index < PATH_HISTORY_CAPACITY; index += 1) {
    const samplesAgo = PATH_HISTORY_CAPACITY - index - 1
    const age = samplesAgo * FIXED_STEP_SECONDS
    const offset = index * 2
    history[offset] = position.x - velocity.x * age
    history[offset + 1] = position.z - velocity.z * age
  }

  return history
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

function createBodyGeometry(patches: readonly BodyPatch[]): FishBodyGeometry {
  const vertexCount = BODY_RING_COUNT * BODY_VERTICES_PER_RING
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
      const vertexIndex = lengthIndex * BODY_VERTICES_PER_RING + radialIndex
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
      const current = lengthIndex * BODY_VERTICES_PER_RING + radialIndex
      const nextRing = current + BODY_VERTICES_PER_RING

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
  const positionAttribute = new THREE.BufferAttribute(positions, 3)
  positionAttribute.setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('position', positionAttribute)
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()

  if (geometry.boundingSphere) {
    geometry.boundingSphere.center.set(0, 0, 0)
    geometry.boundingSphere.radius =
      BODY_HALF_LENGTH + Math.hypot(BODY_HEIGHT, BODY_WIDTH)
  }

  return {
    geometry,
    positionAttribute,
    basePositions: positions.slice(),
  }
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

function createDorsalFinGeometry(): DynamicGeometry {
  const vertexCount = (DORSAL_FIN_SEGMENTS + 1) * 2
  const positions = new Float32Array(vertexCount * 3)
  const indices = new Uint16Array(DORSAL_FIN_SEGMENTS * 6)

  for (let segment = 0; segment <= DORSAL_FIN_SEGMENTS; segment += 1) {
    const progress = segment / DORSAL_FIN_SEGMENTS
    const x = THREE.MathUtils.lerp(DORSAL_FIN_START_X, DORSAL_FIN_END_X, progress)
    const baseHeight = THREE.MathUtils.lerp(
      DORSAL_FIN_START_HEIGHT,
      DORSAL_FIN_END_HEIGHT,
      progress,
    )
    const finHeight =
      DORSAL_FIN_MAX_HEIGHT * Math.pow(Math.sin(Math.PI * progress), 0.8)
    const baseVertex = segment * 2
    const baseOffset = baseVertex * 3
    const tipOffset = (baseVertex + 1) * 3

    positions[baseOffset] = x
    positions[baseOffset + 1] = baseHeight
    positions[tipOffset] = x
    positions[tipOffset + 1] = baseHeight + finHeight

    if (segment < DORSAL_FIN_SEGMENTS) {
      const nextBase = baseVertex + 2
      const indexOffset = segment * 6
      indices[indexOffset] = baseVertex
      indices[indexOffset + 1] = nextBase
      indices[indexOffset + 2] = nextBase + 1
      indices[indexOffset + 3] = baseVertex
      indices[indexOffset + 4] = nextBase + 1
      indices[indexOffset + 5] = baseVertex + 1
    }
  }

  const geometry = new THREE.BufferGeometry()
  const positionAttribute = new THREE.BufferAttribute(positions, 3)
  positionAttribute.setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('position', positionAttribute)
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  geometry.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(),
    BODY_HALF_LENGTH * 2,
  )

  return {
    geometry,
    positionAttribute,
    basePositions: positions.slice(),
  }
}

export class FishSystem {
  private readonly fish: FishAgent[] = []
  private readonly geometries: THREE.BufferGeometry[] = []
  private readonly materials: THREE.Material[] = []
  private readonly steering = new THREE.Vector3()
  private pondRadius: number
  private accumulatedTime = 0
  private disposed = false

  constructor(
    private readonly scene: THREE.Scene,
    pondRadius: number,
  ) {
    this.pondRadius = pondRadius
    const bodyMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.68,
    })
    const finMaterial = new THREE.MeshStandardMaterial({
      color: BODY_COLOR,
      side: THREE.DoubleSide,
      roughness: 0.72,
    })

    const sharedFins: Array<{
      geometry: THREE.BufferGeometry
      bodyX: number
      y: number
      z: number
    }> = [
      {
        geometry: createTailFinGeometry(),
        bodyX: -1.15,
        y: 0.01,
        z: 0.015,
      },
    ]
    for (const attachment of SIDE_FIN_ATTACHMENTS) {
      for (const side of [1, -1] as const) {
        sharedFins.push({
          geometry: createPectoralFinGeometry(
            side,
            attachment.scale,
            attachment.outwardScale,
          ),
          bodyX: attachment.x,
          y: 0.01,
          z: 0,
        })
      }
    }

    for (let index = 0; index < FISH_COUNT; index += 1) {
      const group = new THREE.Group()
      const body = createBodyGeometry(createBodyPatches())
      this.addMesh(
        group,
        body.geometry,
        bodyMaterial,
        -BODY_HALF_LENGTH,
      )
      const dorsalFin = createDorsalFinGeometry()
      this.addMesh(
        group,
        dorsalFin.geometry,
        finMaterial,
        -BODY_HALF_LENGTH,
        0.01,
        0.06,
      )
      const finAttachments: FishFinAttachment[] = []
      for (const fin of sharedFins) {
        const mesh = this.addMesh(
          group,
          fin.geometry,
          finMaterial,
          fin.bodyX - BODY_HALF_LENGTH,
          fin.y,
          fin.z,
        )
        finAttachments.push({
          mesh,
          bodyX: fin.bodyX,
          y: fin.y,
          z: fin.z,
        })
      }

      const spawnAngle = (index / FISH_COUNT) * Math.PI * 2 + Math.random() * 0.5
      const spawnRadius = Math.sqrt(Math.random()) * pondRadius * 0.35
      const heading = Math.random() * Math.PI * 2
      const speed = THREE.MathUtils.lerp(
        MIN_FISH_SPEED,
        MAX_FISH_SPEED,
        Math.random(),
      )
      group.position.set(
        Math.cos(spawnAngle) * spawnRadius,
        FISH_DEPTH,
        Math.sin(spawnAngle) * spawnRadius,
      )
      group.rotation.y = heading
      const velocity = new THREE.Vector3(
        Math.cos(heading) * speed,
        0,
        -Math.sin(heading) * speed,
      )
      this.fish.push({
        group,
        velocity,
        acceleration: new THREE.Vector3(),
        speed,
        cruiseSpeed: speed,
        heading,
        wanderPhase: Math.random() * Math.PI * 2,
        wanderAngularSpeed: THREE.MathUtils.lerp(
          MIN_WANDER_ANGULAR_SPEED,
          MAX_WANDER_ANGULAR_SPEED,
          Math.random(),
        ),
        wanderAmplitude: THREE.MathUtils.lerp(0.45, WANDER_ANGLE, Math.random()),
        scatterSourceX: 0,
        scatterSourceZ: 0,
        scatterDirectionX: 0,
        scatterDirectionZ: 0,
        scatterTimeRemaining: 0,
        scatterStrength: 0,
        bodyGeometry: body.geometry,
        bodyPositionAttribute: body.positionAttribute,
        baseBodyPositions: body.basePositions,
        bodyCenterline: new Float32Array(BODY_RING_COUNT * 2),
        dorsalFinGeometry: dorsalFin.geometry,
        dorsalFinPositionAttribute: dorsalFin.positionAttribute,
        baseDorsalFinPositions: dorsalFin.basePositions,
        finAttachments,
        finPoseScratch: new Float32Array(4),
        positionHistory: createPositionHistory(group.position, velocity),
        historyWriteIndex: 0,
        historyCount: PATH_HISTORY_CAPACITY,
      })
      this.scene.add(group)
    }
  }

  setPondRadius(radius: number): void {
    this.pondRadius = Math.max(radius, BODY_HALF_LENGTH * 2 + 1)
  }

  scatterFromPoint(x: number, z: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      throw new RangeError('Scatter position must contain finite coordinates.')
    }

    for (let index = 0; index < this.fish.length; index += 1) {
      const fish = this.fish[index]
      const offsetX = fish.group.position.x - x
      const offsetZ = fish.group.position.z - z
      const distance = Math.hypot(offsetX, offsetZ)
      if (distance >= SCATTER_RADIUS) continue

      fish.scatterSourceX = x
      fish.scatterSourceZ = z

      if (distance > 0) {
        fish.scatterDirectionX = offsetX / distance
        fish.scatterDirectionZ = offsetZ / distance
      } else {
        const scatterAngle =
          fish.heading +
          Math.PI +
          (index - (this.fish.length - 1) / 2) * 0.45
        fish.scatterDirectionX = Math.cos(scatterAngle)
        fish.scatterDirectionZ = -Math.sin(scatterAngle)
      }

      fish.scatterStrength = Math.max(
        fish.scatterStrength,
        THREE.MathUtils.lerp(
          MIN_SCATTER_STRENGTH,
          1,
          1 - distance / SCATTER_RADIUS,
        ),
      )
      fish.scatterTimeRemaining = SCATTER_DURATION
    }
  }

  update(deltaSeconds: number): void {
    this.accumulatedTime += Math.min(deltaSeconds, MAX_FRAME_DELTA_SECONDS)

    while (this.accumulatedTime >= FIXED_STEP_SECONDS) {
      this.updateBoids(FIXED_STEP_SECONDS)
      this.accumulatedTime -= FIXED_STEP_SECONDS
    }
  }

  dispose(): void {
    if (this.disposed) return

    this.disposed = true
    for (const fish of this.fish) {
      this.scene.remove(fish.group)
    }

    for (const geometry of this.geometries) {
      geometry.dispose()
    }

    for (const material of this.materials) {
      material.dispose()
    }
  }

  private addMesh(
    parent: THREE.Group,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
  ): THREE.Mesh {
    if (!this.geometries.includes(geometry)) {
      this.geometries.push(geometry)
    }

    if (!this.materials.includes(material)) {
      this.materials.push(material)
    }

    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(x, y, z)
    parent.add(mesh)
    return mesh
  }

  private updateBoids(deltaSeconds: number): void {
    for (const fish of this.fish) {
      fish.wanderPhase =
        (fish.wanderPhase + fish.wanderAngularSpeed * deltaSeconds) %
        (Math.PI * 2)
      fish.acceleration.set(0, 0, 0)
      this.applyFlockSteering(fish)
      this.applyBoundarySteering(fish)
    }

    for (const fish of this.fish) {
      fish.velocity.addScaledVector(fish.acceleration, deltaSeconds)
      const desiredSpeed = fish.velocity.length()
      const scatterIntensity = this.getScatterIntensity(fish)
      const boundaryInfluence = this.getBoundaryInfluence(fish)
      let targetX = fish.velocity.x
      let targetZ = fish.velocity.z
      if (scatterIntensity > 0) {
        const awayX = fish.group.position.x - fish.scatterSourceX
        const awayZ = fish.group.position.z - fish.scatterSourceZ
        if (awayX !== 0 || awayZ !== 0) {
          targetX = awayX
          targetZ = awayZ
        } else {
          targetX = fish.scatterDirectionX
          targetZ = fish.scatterDirectionZ
        }
      }

      let targetLength = Math.hypot(targetX, targetZ)
      if (targetLength > 0) {
        targetX /= targetLength
        targetZ /= targetLength
      } else {
        targetX = Math.cos(fish.heading)
        targetZ = -Math.sin(fish.heading)
      }

      if (boundaryInfluence > 0) {
        const distanceFromCenter = Math.hypot(
          fish.group.position.x,
          fish.group.position.z,
        )
        if (distanceFromCenter > 0) {
          targetX = THREE.MathUtils.lerp(
            targetX,
            -fish.group.position.x / distanceFromCenter,
            boundaryInfluence,
          )
          targetZ = THREE.MathUtils.lerp(
            targetZ,
            -fish.group.position.z / distanceFromCenter,
            boundaryInfluence,
          )
          targetLength = Math.hypot(targetX, targetZ)
          if (targetLength > 0) {
            targetX /= targetLength
            targetZ /= targetLength
          } else {
            targetX = -fish.group.position.x / distanceFromCenter
            targetZ = -fish.group.position.z / distanceFromCenter
          }
        }
      }

      if (desiredSpeed > 0 || scatterIntensity > 0 || boundaryInfluence > 0) {
        const desiredHeading = Math.atan2(-targetZ, targetX)
        const headingDifference = Math.atan2(
          Math.sin(desiredHeading - fish.heading),
          Math.cos(desiredHeading - fish.heading),
        )
        const turnInfluence = Math.max(scatterIntensity, boundaryInfluence)
        const maxTurnRate =
          THREE.MathUtils.lerp(
            MAX_FISH_TURN_RATE,
            SCATTER_TURN_RATE,
            turnInfluence,
          )
        const maxHeadingChange = maxTurnRate * deltaSeconds
        fish.heading += THREE.MathUtils.clamp(
          headingDifference,
          -maxHeadingChange,
          maxHeadingChange,
        )
      }
      const targetSpeed =
        fish.cruiseSpeed + SCATTER_SPEED_BOOST * scatterIntensity
      fish.speed = THREE.MathUtils.damp(
        fish.speed,
        targetSpeed,
        targetSpeed > fish.speed
          ? SCATTER_SPEED_RESPONSE
          : CRUISE_SPEED_RECOVERY,
        deltaSeconds,
      )
      fish.velocity.set(
        Math.cos(fish.heading) * fish.speed,
        0,
        -Math.sin(fish.heading) * fish.speed,
      )
      fish.group.position.addScaledVector(fish.velocity, deltaSeconds)
      fish.group.position.y = FISH_DEPTH
      fish.group.rotation.y = fish.heading
      this.recordPosition(fish)
      this.updateBodyGeometry(fish)
      fish.scatterTimeRemaining = Math.max(
        0,
        fish.scatterTimeRemaining - deltaSeconds,
      )
      if (fish.scatterTimeRemaining === 0) fish.scatterStrength = 0
    }
  }

  private updateBodyGeometry(fish: FishAgent): void {
    const heading = fish.group.rotation.y
    const headingCos = Math.cos(heading)
    const headingSin = Math.sin(heading)
    const centerline = fish.bodyCenterline

    for (let ringIndex = 0; ringIndex < BODY_RING_COUNT; ringIndex += 1) {
      const centerlineOffset = ringIndex * 2
      const positionOffset =
        ringIndex * BODY_VERTICES_PER_RING * 3
      const localX = fish.baseBodyPositions[positionOffset]
      const distanceBehindHead = BODY_HALF_LENGTH - localX

      if (distanceBehindHead > 0) {
        this.samplePastCenterline(
          fish,
          distanceBehindHead,
          centerlineOffset,
          headingCos,
          headingSin,
        )
      } else {
        centerline[centerlineOffset] = BODY_HALF_LENGTH
        centerline[centerlineOffset + 1] = 0
      }
    }

    for (let ringIndex = 0; ringIndex < BODY_RING_COUNT; ringIndex += 1) {
      const previousRing = Math.max(0, ringIndex - 1)
      const nextRing = Math.min(BODY_RING_COUNT - 1, ringIndex + 1)
      const previousOffset = previousRing * 2
      const nextOffset = nextRing * 2
      let tangentX = centerline[nextOffset] - centerline[previousOffset]
      let tangentZ = centerline[nextOffset + 1] - centerline[previousOffset + 1]
      const tangentLength = Math.hypot(tangentX, tangentZ)

      if (tangentLength > 0) {
        tangentX /= tangentLength
        tangentZ /= tangentLength
      } else {
        tangentX = 1
        tangentZ = 0
      }

      const sideX = -tangentZ
      const sideZ = tangentX
      const centerlineOffset = ringIndex * 2
      const centerX = centerline[centerlineOffset]
      const centerZ = centerline[centerlineOffset + 1]
      const firstVertex = ringIndex * BODY_VERTICES_PER_RING

      for (let radialIndex = 0; radialIndex < BODY_VERTICES_PER_RING; radialIndex += 1) {
        const vertexIndex = firstVertex + radialIndex
        const vertexOffset = vertexIndex * 3
        const baseSideOffset = fish.baseBodyPositions[vertexOffset + 2]
        fish.bodyPositionAttribute.setXYZ(
          vertexIndex,
          centerX + sideX * baseSideOffset,
          fish.baseBodyPositions[vertexOffset + 1],
          centerZ + sideZ * baseSideOffset,
        )
      }
    }

    fish.bodyPositionAttribute.needsUpdate = true
    fish.bodyGeometry.computeVertexNormals()
    this.updateDorsalFin(fish)

    for (const attachment of fish.finAttachments) {
      this.updateFinAttachment(fish, attachment)
    }
  }

  private updateDorsalFin(fish: FishAgent): void {
    const positionAttribute = fish.dorsalFinPositionAttribute

    for (let vertexIndex = 0; vertexIndex < positionAttribute.count; vertexIndex += 1) {
      const offset = vertexIndex * 3
      this.sampleBodyCenterline(
        fish,
        fish.baseDorsalFinPositions[offset],
      )
      positionAttribute.setXYZ(
        vertexIndex,
        fish.finPoseScratch[0],
        fish.baseDorsalFinPositions[offset + 1],
        fish.finPoseScratch[1] + fish.baseDorsalFinPositions[offset + 2] - 0.06,
      )
    }

    positionAttribute.needsUpdate = true
    fish.dorsalFinGeometry.computeVertexNormals()
  }

  private updateFinAttachment(
    fish: FishAgent,
    attachment: FishFinAttachment,
  ): void {
    this.sampleBodyCenterline(fish, attachment.bodyX)
    const tangentX = fish.finPoseScratch[2]
    const tangentZ = fish.finPoseScratch[3]
    const sideX = -tangentZ
    const sideZ = tangentX

    attachment.mesh.position.set(
      fish.finPoseScratch[0] - BODY_HALF_LENGTH + sideX * attachment.z,
      attachment.y,
      fish.finPoseScratch[1] + sideZ * attachment.z,
    )
    attachment.mesh.rotation.y = Math.atan2(-tangentZ, tangentX)
  }

  private sampleBodyCenterline(fish: FishAgent, bodyX: number): void {
    const ringProgress = THREE.MathUtils.clamp(
      ((bodyX + BODY_HALF_LENGTH) / (BODY_HALF_LENGTH * 2)) *
        BODY_LONGITUDINAL_SEGMENTS,
      0,
      BODY_LONGITUDINAL_SEGMENTS,
    )
    const lowerRing = Math.floor(ringProgress)
    const upperRing = Math.min(lowerRing + 1, BODY_LONGITUDINAL_SEGMENTS)
    const progress = ringProgress - lowerRing
    const lowerOffset = lowerRing * 2
    const upperOffset = upperRing * 2
    const centerline = fish.bodyCenterline
    const previousRing = Math.max(0, lowerRing - 1)
    const nextRing = Math.min(BODY_LONGITUDINAL_SEGMENTS, upperRing + 1)
    const previousOffset = previousRing * 2
    const nextOffset = nextRing * 2
    let tangentX = centerline[nextOffset] - centerline[previousOffset]
    let tangentZ = centerline[nextOffset + 1] - centerline[previousOffset + 1]
    const tangentLength = Math.hypot(tangentX, tangentZ)

    if (tangentLength > 0) {
      tangentX /= tangentLength
      tangentZ /= tangentLength
    } else {
      tangentX = 1
      tangentZ = 0
    }

    fish.finPoseScratch[0] = THREE.MathUtils.lerp(
      centerline[lowerOffset],
      centerline[upperOffset],
      progress,
    )
    fish.finPoseScratch[1] = THREE.MathUtils.lerp(
      centerline[lowerOffset + 1],
      centerline[upperOffset + 1],
      progress,
    )
    fish.finPoseScratch[2] = tangentX
    fish.finPoseScratch[3] = tangentZ
  }

  private samplePastCenterline(
    fish: FishAgent,
    targetDistance: number,
    centerlineOffset: number,
    headingCos: number,
    headingSin: number,
  ): void {
    const history = fish.positionHistory
    let newerIndex =
      (fish.historyWriteIndex + PATH_HISTORY_CAPACITY - 1) %
      PATH_HISTORY_CAPACITY
    let newerX = history[newerIndex * 2]
    let newerZ = history[newerIndex * 2 + 1]
    let traveledDistance = 0
    let pastDirectionX = -headingCos
    let pastDirectionZ = headingSin

    for (let age = 1; age < fish.historyCount; age += 1) {
      const olderIndex =
        (newerIndex + PATH_HISTORY_CAPACITY - 1) % PATH_HISTORY_CAPACITY
      const olderX = history[olderIndex * 2]
      const olderZ = history[olderIndex * 2 + 1]
      const segmentX = olderX - newerX
      const segmentZ = olderZ - newerZ
      const segmentLength = Math.hypot(segmentX, segmentZ)

      if (segmentLength > 0) {
        pastDirectionX = segmentX / segmentLength
        pastDirectionZ = segmentZ / segmentLength

        if (traveledDistance + segmentLength >= targetDistance) {
          const progress = (targetDistance - traveledDistance) / segmentLength
          const worldX = THREE.MathUtils.lerp(newerX, olderX, progress)
          const worldZ = THREE.MathUtils.lerp(newerZ, olderZ, progress)
          this.setLocalCenterlinePoint(
            fish,
            worldX,
            worldZ,
            centerlineOffset,
            headingCos,
            headingSin,
          )
          return
        }

        traveledDistance += segmentLength
      }

      newerIndex = olderIndex
      newerX = olderX
      newerZ = olderZ
    }

    const remainingDistance = targetDistance - traveledDistance
    this.setLocalCenterlinePoint(
      fish,
      newerX + pastDirectionX * remainingDistance,
      newerZ + pastDirectionZ * remainingDistance,
      centerlineOffset,
      headingCos,
      headingSin,
    )
  }

  private setLocalCenterlinePoint(
    fish: FishAgent,
    worldX: number,
    worldZ: number,
    centerlineOffset: number,
    headingCos: number,
    headingSin: number,
  ): void {
    const offsetX = worldX - fish.group.position.x
    const offsetZ = worldZ - fish.group.position.z
    fish.bodyCenterline[centerlineOffset] =
      BODY_HALF_LENGTH + headingCos * offsetX - headingSin * offsetZ
    fish.bodyCenterline[centerlineOffset + 1] =
      headingSin * offsetX + headingCos * offsetZ
  }

  private recordPosition(fish: FishAgent): void {
    const offset = fish.historyWriteIndex * 2
    fish.positionHistory[offset] = fish.group.position.x
    fish.positionHistory[offset + 1] = fish.group.position.z
    fish.historyWriteIndex =
      (fish.historyWriteIndex + 1) % PATH_HISTORY_CAPACITY
    fish.historyCount = Math.min(fish.historyCount + 1, PATH_HISTORY_CAPACITY)
  }

  private applyFlockSteering(fish: FishAgent): void {
    let neighborCount = 0
    let separationCount = 0
    let alignmentX = 0
    let alignmentZ = 0
    let cohesionX = 0
    let cohesionZ = 0
    let separationX = 0
    let separationZ = 0

    for (const other of this.fish) {
      if (other === fish) continue

      const offsetX = other.group.position.x - fish.group.position.x
      const offsetZ = other.group.position.z - fish.group.position.z
      const distanceSquared = offsetX * offsetX + offsetZ * offsetZ
      if (distanceSquared === 0) continue

      if (distanceSquared < SEPARATION_RADIUS ** 2) {
        const inverseDistanceSquared = 1 / distanceSquared
        separationX -= offsetX * inverseDistanceSquared
        separationZ -= offsetZ * inverseDistanceSquared
        separationCount += 1
      }

      if (distanceSquared > NEIGHBOR_RADIUS ** 2) continue

      neighborCount += 1
      alignmentX += other.velocity.x
      alignmentZ += other.velocity.z
      cohesionX += other.group.position.x
      cohesionZ += other.group.position.z
    }

    if (separationCount > 0) {
      this.addSteering(
        fish,
        separationX / separationCount,
        separationZ / separationCount,
        SEPARATION_WEIGHT,
      )
    }

    if (neighborCount > 0) {
      this.addSteering(
        fish,
        alignmentX / neighborCount,
        alignmentZ / neighborCount,
        ALIGNMENT_WEIGHT,
      )
      this.addSteering(
        fish,
        cohesionX / neighborCount - fish.group.position.x,
        cohesionZ / neighborCount - fish.group.position.z,
        COHESION_WEIGHT,
      )
    }

    const scatterIntensity = this.getScatterIntensity(fish)
    if (scatterIntensity > 0) {
      const offsetX = fish.group.position.x - fish.scatterSourceX
      const offsetZ = fish.group.position.z - fish.scatterSourceZ
      const distance = Math.hypot(offsetX, offsetZ)
      const scatterDirectionX =
        distance > 0 ? offsetX / distance : fish.scatterDirectionX
      const scatterDirectionZ =
        distance > 0 ? offsetZ / distance : fish.scatterDirectionZ

      this.addSteering(
        fish,
        scatterDirectionX,
        scatterDirectionZ,
        SCATTER_STEERING_WEIGHT * scatterIntensity,
        fish.cruiseSpeed + SCATTER_SPEED_BOOST * scatterIntensity,
      )
    }

    const wanderHeading =
      fish.heading + Math.sin(fish.wanderPhase) * fish.wanderAmplitude
    this.addSteering(
      fish,
      Math.cos(wanderHeading),
      -Math.sin(wanderHeading),
      WANDER_WEIGHT,
    )
  }

  private applyBoundarySteering(fish: FishAgent): void {
    const position = fish.group.position
    const boundaryInfluence = this.getBoundaryInfluence(fish)
    if (boundaryInfluence === 0) return

    this.addSteering(
      fish,
      -position.x,
      -position.z,
      BOUNDARY_WEIGHT * boundaryInfluence,
    )
  }

  private getBoundaryInfluence(fish: FishAgent): number {
    const position = fish.group.position
    const distanceFromCenter = Math.hypot(position.x, position.z)
    if (distanceFromCenter === 0) return 0

    const safeRadius = this.getSafePondRadius()
    const steeringStart = Math.max(
      safeRadius -
        Math.min(BOUNDARY_MARGIN, safeRadius * BOUNDARY_STEERING_FRACTION),
      0,
    )
    const radialX = position.x / distanceFromCenter
    const radialZ = position.z / distanceFromCenter
    const outwardSpeed = Math.max(
      0,
      fish.velocity.x * radialX + fish.velocity.z * radialZ,
    )
    const predictedDistance =
      distanceFromCenter + outwardSpeed * BOUNDARY_LOOKAHEAD_SECONDS

    return THREE.MathUtils.smoothstep(
      predictedDistance,
      steeringStart,
      safeRadius,
    )
  }

  private getSafePondRadius(): number {
    return Math.max(this.pondRadius - BODY_HALF_LENGTH * 2 - 0.5, 0)
  }

  private addSteering(
    fish: FishAgent,
    targetX: number,
    targetZ: number,
    weight: number,
    targetSpeed = MAX_FISH_SPEED,
  ): void {
    const targetLength = Math.hypot(targetX, targetZ)
    if (targetLength === 0) return

    const steeringX = (targetX / targetLength) * targetSpeed - fish.velocity.x
    const steeringZ = (targetZ / targetLength) * targetSpeed - fish.velocity.z
    this.steering.set(steeringX, 0, steeringZ).clampLength(0, MAX_FISH_FORCE)
    fish.acceleration.addScaledVector(this.steering, weight)
  }

  private getScatterIntensity(fish: FishAgent): number {
    return fish.scatterStrength * (fish.scatterTimeRemaining / SCATTER_DURATION)
  }
}
