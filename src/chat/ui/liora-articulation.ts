import { Color, Float32BufferAttribute, MathUtils, Mesh, MeshBasicMaterial, PlaneGeometry, type Object3D } from 'three'

// The v5 face is one continuous knit mesh with a painted smile. This inset
// follows its curved lip seam while the weighted jaw lowers the chin.
function mouthInset() {
  const geometry = new PlaneGeometry(1, 1, 32, 12)
  const { position, uv } = geometry.attributes
  const open: number[] = [], rounded: number[] = [], colours: number[] = []
  const shadow = new Color('#441e1b'), tongue = new Color('#c77665')
  const colour = new Color()
  for (let i = 0; i < position.count; i++) {
    const x = 2 * uv.getX(i) - 1
    const depth = 1 - uv.getY(i)
    const arc = 1 - x * x
    const y = .166 - .019 * arc
    const z = .246 + .028 * arc
    position.setXYZ(i, .074 * x, y, z)
    const gap = (.015 - .047 * depth) * arc
    open.push(0, gap, gap * .26)
    const taper = gap * (.15 - .82 * x * x)
    rounded.push(0, taper, .002 * arc + taper * .26)
    const tip = MathUtils.smoothstep(depth - .54 * x * x, .58, .76)
    colour.copy(shadow).lerp(tongue, tip * (.93 - .5 * MathUtils.smoothstep(depth, .81, 1)))
    colours.push(colour.r, colour.g, colour.b)
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colours, 3))
  geometry.morphTargetsRelative = true
  geometry.morphAttributes.position = [new Float32BufferAttribute(open, 3), new Float32BufferAttribute(rounded, 3)]
  geometry.computeBoundingSphere()
  const mouth = new Mesh(geometry, new MeshBasicMaterial({ vertexColors: true }))
  mouth.visible = false
  return mouth
}

export function articulation(head: Object3D) {
  const mouth = mouthInset()
  head.add(mouth)
  let target = 0, aperture = 0, emphasis = 0
  let speaking = false, question = false
  let elapsed = 0, phraseDuration = 0, roundness = 0
  let playbackTime: number | undefined
  let vowels: string[] = []
  return {
    startSpeech(text: string, duration?: number) {
      target = 0
      speaking = true
      question = /\?\s*$/u.test(text)
      elapsed = 0
      playbackTime = undefined
      phraseDuration = duration && Number.isFinite(duration) && duration > 0 ? duration : 0
      // The synthesizer doesn't supply phoneme markers. Use an approximate
      // vowel order only for shaping short, fully timed utterances.
      vowels = phraseDuration ? text.toLowerCase().match(/[аеєиіїоуюя]/gu) ?? [] : []
    },
    stopSpeech() {
      target = aperture = emphasis = roundness = 0
      mouth.visible = false
      speaking = false
      vowels = []
    },
    energy(level: number, elapsedSeconds?: number) {
      target = speaking && Number.isFinite(level) ? MathUtils.clamp(level, 0, 1) : 0
      playbackTime = elapsedSeconds !== undefined && Number.isFinite(elapsedSeconds) ? Math.max(elapsedSeconds, 0) : undefined
    },
    reset() {
      mouth.visible = false
    },
    update(dt: number, jaw: Object3D) {
      // Follow playback, never a free-running timer. A slightly longer
      // release smooths consonants but still closes the lips between words.
      const goal = Math.max(0, target - .015) ** .7
      aperture = MathUtils.damp(aperture, goal, goal > aperture ? 24 : 25, dt)
      emphasis = MathUtils.damp(emphasis, goal, 3.2, dt)
      elapsed = playbackTime ?? elapsed + dt
      const vowel = vowels.length && vowels[Math.floor(elapsed * vowels.length / phraseDuration)]
      const rounded = vowel === 'о' || vowel === 'у' || vowel === 'ю'
      roundness = MathUtils.damp(roundness, rounded ? 1 : 0, 20, dt)
      mouth.visible = aperture > .04
      mouth.morphTargetInfluences![0] = aperture
      mouth.morphTargetInfluences![1] = roundness * aperture
      jaw.rotateX(.124 * aperture)
      head.rotateX(.019 * emphasis)
      head.rotateZ((question ? .019 : -.012) * emphasis)
    },
  }
}
