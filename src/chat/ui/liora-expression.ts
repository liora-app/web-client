import { Mesh, MeshStandardMaterial, QuadraticBezierCurve3, Quaternion, TubeGeometry, Vector2, Vector3, type Object3D } from 'three'
import { articulation } from './liora-articulation'

// Secondary motion is additive. Restore the sampled pose before each mixer
// update, including for tracks Blender optimised out of the clip.
export function expressions(root: Object3D) {
  const bone = (name: string) => {
    const b = root.getObjectByName(name)
    if (!b) throw new Error('Missing facial control ' + name)
    return b
  }
  const head = bone('head'), neck = bone('neck'), jaw = bone('jaw')
  const speech = articulation(head)
  const leaves = [bone('leafL'), bone('leafR')]
  const lids = [bone('lidL'), bone('lidR')]
  // A curved lash preserves a readable eyelid when the iris closes to a pixel.
  const brown = new MeshStandardMaterial({color:'#5a2f21',roughness:1})
  const lashes = lids.map((lid,i) => {
    const outward = i===0 ? 1 : -1
    const curve = new QuadraticBezierCurve3(
      new Vector3(-.042*outward, -.004, .036),
      new Vector3(0, .021, .015),
      new Vector3(.042*outward, -.005, -.002),
    )
    const lash = new Mesh(new TubeGeometry(curve,16,.0046,6,false),brown)
    lash.position.copy(lid.position)
    lash.visible = false
    head.add(lash)
    return lash
  })
  const controls = [head, neck, jaw, ...leaves]
  const sampled = controls.map(() => new Quaternion())
  let elapsed = 0, blinkAt = 2.8, tilt = 0, velocity = 0, attention = 0
  let applied = false
  const look = new Vector2()
  let hello = 2, speaking = 0
  return {
    startSpeech: speech.startSpeech,
    stopSpeech: speech.stopSpeech,
    energy: speech.energy,
    greet() {
      if (hello > 1.15) hello = 0
    },
    reset() {
      if (!applied) return
      controls.forEach((b,i) => b.quaternion.copy(sampled[i]))
      for (const lid of lids) lid.scale.y = 1
      for (const lash of lashes) lash.visible = false
      speech.reset()
      applied = false
    },
    update(dt: number, listening: boolean, talking: boolean, gaze: Vector2) {
      controls.forEach((b,i) => sampled[i].copy(b.quaternion))
      applied = true
      elapsed += dt
      hello += dt
      look.lerp(gaze,1-Math.exp(-6*dt))
      const greeting = hello<1.15 ? Math.sin(hello*Math.PI/1.15)**2 : 0
      attention += (Number(listening) - attention) * (1 - Math.exp(-5 * dt))
      const blink = (elapsed - blinkAt) / .19
      if (blink > 1) blinkAt = elapsed + 2.7 + 1.7 * Math.abs(Math.sin(elapsed))
      if (greeting > .01) {
        const wink = Math.min(1, Math.max(0, (hello-.16)/.49))
        lids[0].scale.y = 1 - .945 * Math.sin(wink*Math.PI)**2
        lids[1].scale.y = 1 - .12*greeting
      } else if (blink >= 0 && blink <= 1) {
        for (const lid of lids) lid.scale.y = 1 - .91 * Math.sin(blink * Math.PI) ** 2
      }
      lashes.forEach((lash,i) => {
        lash.visible = lids[i].scale.y < .29
        lash.scale.y = Math.max(.1,1-lids[i].scale.y*2.9)
      })
      speaking += (Number(talking) - speaking) * (1 - Math.exp(-3 * dt))
      const nod = speaking * .032 * Math.sin(elapsed*2.68) + .026 * Math.sin(1.65 * elapsed) + attention * (.075 + .035 * Math.sin(3.4 * elapsed))
      neck.rotateX(nod - look.y*.22 + greeting*.18)
      head.rotateX(greeting*.105*Math.sin(hello*10))
      head.rotateZ(greeting*.125)
      head.rotateY(look.x*.38)
      head.rotateZ(-attention * .095 + .019 * Math.sin(1.4 * elapsed))
      head.rotateY(.066 * Math.sin(.86 * elapsed))
      if (!talking) speech.energy(0)
      speech.update(dt, jaw)
      const target = nod * .9 + .047 * Math.sin(2.1 * elapsed) + greeting*.32
      // Damped spring, substepped so a slow frame cannot fling a leaf.
      const steps = Math.max(1, Math.ceil(dt * 120))
      for(let i=0;i<steps;i++) {
        velocity += (132 * (target - tilt) - 10 * velocity) * dt / steps
        tilt += velocity * dt / steps
      }
      leaves[0].rotateX(tilt)
      leaves[1].rotateX(tilt * .77 + .022 * Math.sin(elapsed * 3))
    },
  }
}
