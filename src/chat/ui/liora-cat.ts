import {
  CanvasTexture, Float32BufferAttribute, MathUtils, Mesh, MeshBasicMaterial,
  OrthographicCamera, PlaneGeometry, SRGBColorSpace, type WebGLRenderer,
} from 'three'

// Upper rib cage, between the ear and the haunch. Project the matching
// portion of the room onto the curved surface, leaving head and paws fixed.
const width = 88, height = 60
const landscape = { src: '/avatar/liora-studio.png', x: 1593, y: 556, w: 1922, h: 818 }
const portrait = { src: '/avatar/liora-studio-portrait.png', x: 1006, y: 978, w: 1086, h: 1448 }

function ribs() {
  const shell = new PlaneGeometry(1, 1, 32, 16)
  const { position, uv } = shell.attributes
  const inhale: number[] = []
  for (let i = 0; i < position.count; i++) {
    const u = uv.getX(i)
    const angle = (1 - uv.getY(i)) * Math.PI / 2
    const x = u * width
    const arch = 9 + .008 * (x - 18) ** 2
    const radius = height - arch
    const rise = Math.cos(angle)
    const y = height - radius * rise
    const z = radius * Math.sin(angle)
    position.setXYZ(i, x, -y, z)
    uv.setXY(i, u, 1 - y / height)
    // Expansion peaks just behind the shoulders and tapers before the hip.
    const lift = 5.9 * Math.sin(Math.PI * u) ** 2 * (1.42 - u) * rise ** 3
    inhale.push(.15 * lift, lift * rise, lift * Math.sin(angle))
  }
  shell.morphTargetsRelative = true
  shell.morphAttributes.position = [new Float32BufferAttribute(inhale, 3)]
  return shell
}

export function sleepingCat() {
  const patch = document.createElement('canvas')
  patch.width = width
  patch.height = height
  const texture = new CanvasTexture(patch)
  texture.colorSpace = SRGBColorSpace
  const back = new Mesh(ribs(), new MeshBasicMaterial({
    map: texture, depthWrite: false, toneMapped: false, transparent: true, opacity: 0,
  }))
  const camera = new OrthographicCamera(0, 1, 0, -1, 0, 200)
  camera.position.z = 100
  let source: typeof landscape | undefined
  let elapsed = 0
  const image = new Image()
  image.onload = () => {
    const context = patch.getContext('2d')
    if (!source || !context || image.naturalWidth !== source.w) return
    context.drawImage(image, source.x, source.y, width, height, 0, 0, width, height)
    texture.needsUpdate = true
    back.visible = true
  }

  return {
    resize(w: number, h: number) {
      // Match the stage's container query, background-size and anchor.
      const narrow = w / h < 1.25
      const plate = narrow ? portrait : landscape
      if (plate !== source) {
        back.visible = false
        source = plate
        image.src = plate.src
      }
      const pw = narrow ? w : MathUtils.clamp(2.06 * h, w, 1.39 * w)
      const ph = narrow ? Math.max(h, 1.07 * w) : h
      const sx = pw / plate.w, sy = ph / plate.h
      back.scale.set(sx, sy, 1)
      back.position.set((w - pw) * .5 + plate.x * sx, (ph - h) * .87 - plate.y * sy, 0)
      camera.right = w
      camera.bottom = -h
      camera.updateProjectionMatrix()
    },
    breathe(dt: number) {
      elapsed = (elapsed + dt) % 3.6
      const phase = elapsed < 1.4 ? elapsed / 1.4 : (3.6 - elapsed) / 2.2
      const expansion = .5 - .5 * Math.cos(Math.PI * phase)
      back.morphTargetInfluences![0] = expansion
      // Blend into the backdrop near rest to avoid a subpixel pop on small screens.
      back.material.opacity = MathUtils.smoothstep(expansion, 0, .08)
    },
    reset() {
      elapsed = 0
      back.morphTargetInfluences![0] = 0
      back.material.opacity = 0
    },
    draw(renderer: WebGLRenderer) {
      if (back.visible && back.material.opacity > 0) renderer.render(back, camera)
    },
    dispose() {
      image.onload = null
      texture.dispose()
      back.geometry.dispose()
      back.material.dispose()
    },
  }
}
