import { Euler, MathUtils, Quaternion, Vector2, Vector3, Mesh, MeshBasicMaterial, Shape, ShapeGeometry, type Object3D, type PerspectiveCamera } from 'three'

const smooth = MathUtils.smootherstep
const up = new Vector3(0, 1, 0)

// The arrow's narrow stem sits at the pinch point. Depth testing lets
// the fingertips cover it, just as they would a physical object.
function heldArrow() {
  const shape = new Shape()
  shape.moveTo(-.037,.082)
  shape.lineTo(.028,.033)
  shape.lineTo(-.001,.033)
  shape.lineTo(.013,.001)
  shape.lineTo(-.002,-.006)
  shape.lineTo(-.016,.026)
  shape.lineTo(-.037,.007)
  shape.closePath()
  const geometry = new ShapeGeometry(shape)
  const outline = new Mesh(geometry, new MeshBasicMaterial({ color: 0xfffcf7 }))
  const face = new Mesh(geometry, new MeshBasicMaterial({ color: 0x19332f }))
  face.scale.setScalar(.78)
  face.position.set(-.002,.008,.001)
  outline.add(face)
  outline.visible = false
  return outline
}

// The upper arm and forearm rotate around the shoulder and elbow. Keep their
// lengths fixed, bend the elbow outwards and share the bend with the sleeve.
function arm(root: Object3D, side: 'L' | 'R') {
  const sign = side === 'L' ? 1 : -1
  const [upper, lower, sleeve, hand] = ['upper_arm', 'forearm', 'elbow', 'hand'].map(name => root.getObjectByName(name + side)!)
  const joints = [upper, lower, sleeve, hand]
  const fingers = hand.getObjectByName('Liora_Palm') as Mesh
  const palmOffset = fingers.quaternion.clone().invert()
  const handAxis = new Vector3()
  const sampled = joints.map(() => new Quaternion())
  const a = lower.position.length(), b = hand.position.length()
  const shoulder = new Vector3(), direction = new Vector3(), pole = new Vector3(), elbow = new Vector3()
  const wrist = new Vector3(), palm = new Vector3(), axis = new Vector3()
  const base = new Quaternion(), upperWorld = new Quaternion(), lowerWorld = new Quaternion()
  const identity = new Quaternion()
  const rotation = new Quaternion(), handWorld = new Quaternion(), angles = new Euler()
  let applied = false

  return {
    reset() {
      if (applied) joints.forEach((joint,i) => joint.quaternion.copy(sampled[i]))
      fingers.morphTargetInfluences![0] = 0
      applied = false
    },
    reach(target: Vector3, weight: number, wave: number, lift: number, grip: number) {
      if (weight <= 0) return
      joints.forEach((joint,i) => sampled[i].copy(joint.quaternion))
      applied = true
      upper.getWorldPosition(shoulder)
      upper.parent!.getWorldQuaternion(base)
      // Cup the cursor with thumbs up. Mirror the roll around each hand's
      // finger axis, then turn just the waving palm towards the viewer.
      fingers.morphTargetInfluences![0] = weight * grip
      handWorld.setFromEuler(angles.set(MathUtils.lerp(1.12, .22, lift), sign*MathUtils.lerp(1.04, 2.98, lift),
        sign*.62*(1-lift) + .12*lift + wave*.25, 'ZXY'))
      const outward = smooth(sign*target.x, .15, .9) * (1-lift)
      handWorld.premultiply(rotation.setFromAxisAngle(up, sign*1.25*outward))
      handAxis.copy(up).applyQuaternion(handWorld)
      wrist.copy(target).addScaledVector(handAxis, -.094)
      direction.subVectors(wrist, shoulder)
      // Ease into full extension so the elbow never locks or snaps straight.
      const limit = a + b - .012
      const distance = Math.max(direction.length(), .19)
      const ease = MathUtils.clamp((limit+.1-distance)/.2, 0, 1)
      const d = distance <= limit-.1 ? distance : limit-.1*ease*ease
      direction.normalize()
      const along = (a*a - b*b + d*d) / (2*d)
      pole.set(sign * .54, -1, -.12)
      pole.addScaledVector(direction, -pole.dot(direction)).normalize()
      elbow.copy(direction).multiplyScalar(along).addScaledVector(pole, Math.sqrt(Math.max(0, a*a - along*along)))
      wrist.copy(direction).multiplyScalar(d).sub(elbow)
      upper.getWorldQuaternion(upperWorld)
      axis.copy(up).applyQuaternion(upperWorld)
      upperWorld.premultiply(rotation.setFromUnitVectors(axis, elbow.normalize()))
      // Hinge the forearm from the posed upper arm. Independently aligning
      // both bones can rotate the knit around the elbow as the target moves.
      wrist.normalize()
      axis.copy(up).applyQuaternion(upperWorld)
      lowerWorld.setFromUnitVectors(axis, wrist).multiply(upperWorld)
      // Keep the palm inside the natural bend of the wrist, even at the reach limit.
      const bend = handAxis.angleTo(wrist)
      if (bend > 1.05) {
        rotation.setFromUnitVectors(handAxis, wrist).slerp(identity, 1.05 / bend)
        handWorld.premultiply(rotation)
      }
      handWorld.multiply(palmOffset)
      upper.quaternion.slerp(rotation.copy(base).invert().multiply(upperWorld), weight)
      rotation.copy(upperWorld).invert().multiply(lowerWorld)
      lower.quaternion.slerp(rotation, weight)
      sleeve.quaternion.slerp(base.copy(identity).slerp(rotation, .5), weight)
      hand.quaternion.slerp(rotation.copy(lowerWorld).invert().multiply(handWorld), weight)
    },
    pinch() { return fingers.localToWorld(palm.set(.061, .116, -.068)) },
  }
}

export function interact(canvas: HTMLCanvasElement, root: Object3D, camera: PerspectiveCamera, signal: AbortSignal,
  available: () => boolean, greet: () => void) {
  const right = arm(root, 'R'), left = arm(root, 'L')
  const gaze = new Vector2(), pointer = new Vector2()
  const goal = new Vector3(), aim = new Vector3(), point = new Vector3()
  const releasePoint = new Vector3()
  const rightGoal = new Vector3(), leftGoal = new Vector3(), raised = new Vector3()
  const meeting = new Vector3(0, .99, .46), delta = new Vector3()
  const cursor = heldArrow()
  root.parent!.add(cursor)
  let inside = false, caught = false, armed = true, caughtLeft = false
  let reach = 0, held = 0, dwell = 0, still = 0

  function release() {
    caught = false
    cursor.visible = false
    canvas.style.cursor = ''
  }
  function leave() {
    inside = false
    gaze.set(0, 0)
    release()
  }
  function project(e: MouseEvent) {
    const rect = canvas.getBoundingClientRect()
    pointer.set((e.clientX-rect.left)/rect.width, (e.clientY-rect.top)/rect.height)
    point.set(2*pointer.x-1, 1-2*pointer.y, .5).unproject(camera).sub(camera.position)
    goal.copy(camera.position).addScaledVector(point, (.43-camera.position.z)/point.z)
    return Math.hypot(goal.x / .96, (goal.y-1.03) / .55)
  }
  canvas.setAttribute('role','button')
  canvas.setAttribute('aria-label','Привітати Liora')
  canvas.tabIndex = 0
  canvas.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || !available()) return leave()
    const near = project(e)
    if (near > 2.05) return leave()
    if (!inside && reach === 0) aim.copy(goal)
    inside = true
    if (caught && goal.distanceTo(aim) > .27) release()
    if (!caught) canvas.style.cursor = near < 1 ? 'pointer' : ''
  }, {signal})
  canvas.addEventListener('pointerleave', leave, {signal})
  canvas.addEventListener('pointercancel', leave, {signal})
  window.addEventListener('blur', leave, {signal})
  window.addEventListener('resize', leave, {signal})
  signal.addEventListener('abort', leave, {once:true})
  canvas.addEventListener('click', e => {
    if (available() && (!e.detail || project(e)<1.1)) greet()
    if (e.pointerType === 'touch') leave()
  }, {signal})
  canvas.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      if (!e.repeat && available()) greet()
    }
  }, {signal})

  return {
    gaze,
    reset() { right.reset(); left.reset() },
    stop() { leave(); caughtLeft = false; reach = held = dwell = still = 0; armed = true },
    update(dt: number) {
      if (!available()) leave()
      const near = inside && Math.hypot(goal.x / .96, (goal.y-1.03) / .55) < 1
      if (!near && !caught && !held) armed = true
      if (!caught && inside && !held) {
        delta.subVectors(goal, aim).multiplyScalar(1 - Math.exp(-6 * dt)).clampLength(0, 1.65 * dt)
        aim.add(delta)
        still = aim.distanceTo(goal) < .045 ? still + dt : 0
      }
      dwell = near && armed ? dwell + dt : 0
      const reaching = caught || dwell > .18
      reach = MathUtils.clamp(reach + dt * (reaching ? 1.05 : -1.35), 0, 1)
      if (inside) gaze.set(MathUtils.clamp(aim.x, -1.2, 1.2), MathUtils.clamp((aim.y-1.3)*1.6, -1, 1))
      if (reach === 0) { held = 0; caughtLeft = false; return }
      const gather = smooth(held, 0, .88)
      const transfer = smooth(held, .87, 1.7)
      const wave = Math.sin((held-1.7)*6.6) * smooth(held, 1.6, 1.99) * (1-smooth(held, 2.91, 3.3))
      // Leave space for the curled fingertips as the hands meet.
      const spread = .095 + .1 * (1-smooth(reach,.5,1))
      leftGoal.copy(aim).lerp(meeting, gather); leftGoal.x += spread
      rightGoal.copy(aim).lerp(meeting, gather); rightGoal.x -= spread
      leftGoal.x = Math.max(.068, leftGoal.x)
      rightGoal.x = Math.min(-.068, rightGoal.x)
      raised.set(-.51 + .062*wave, 1.28 + .022*wave, .435)
      rightGoal.lerp(raised, transfer)
      const grasp = (.28*smooth(reach,.67,1) + .72*smooth(held,0,.32)) * (1-smooth(held,3.02,3.43))
      const ready = smooth(reach,0,1)
      const receive = smooth(held,.43,.79)
      left.reach(leftGoal, ready * (1 - smooth(held,.89,1.73)), 0, 0,
        grasp * (caughtLeft ? 1 : .42) * (1-smooth(held,.78,1.2)))
      right.reach(rightGoal, ready, wave, transfer, grasp * (caughtLeft ? .36+.64*receive : 1))
      const palm = right.pinch(), other = left.pinch()
      if (!caught && near && armed && reach === 1 && still > .16 &&
          Math.min(palm.distanceTo(goal), other.distanceTo(goal)) < .18) {
        caught = true
        caughtLeft = other.distanceTo(goal) < palm.distanceTo(goal)
        armed = false
        held = 0
        canvas.style.cursor = 'none'
        cursor.visible = true
      }
      if (caught) {
        held += dt
        point.copy(palm)
        if (caughtLeft) point.lerp(other, 1 - smooth(held,.65,.9))
        const free = 1 - smooth(held,0,.28) + smooth(held,3.14,3.6)
        cursor.quaternion.copy(camera.quaternion)
        cursor.rotateZ(-wave*.32)
        // Put the arrow tip exactly on the real pointer on entry and release.
        releasePoint.copy(camera.position).lerp(goal, .93)
        delta.set(-.037,.082,0).applyQuaternion(cursor.quaternion)
        releasePoint.sub(delta)
        // Keep the arrow head above the knuckles as the wrist turns over.
        const turn = 4*transfer*(1-transfer)
        point.y += .019*turn
        point.z += .008 + .016*turn
        cursor.position.copy(point).lerp(releasePoint, free)
        gaze.x = MathUtils.lerp(aim.x * (1-gather), palm.x, transfer)
        gaze.y = MathUtils.lerp(gaze.y, (palm.y-1.3)*1.5, transfer)
        if (held >= 3.6) release()
      }
    },
  }
}
