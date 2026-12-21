import { modelBytes } from './liora-assets'
import {
  AnimationMixer, CanvasTexture, DirectionalLight,
  SkinnedMesh, HemisphereLight, LoopOnce, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  MathUtils, PerspectiveCamera, PlaneGeometry, Quaternion, Scene, Vector3,
  type AnimationClip, type BufferGeometry,
  WebGLRenderer, type Material, type Object3D,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'

import { sleepingCat } from './liora-cat'
import { dressAvatar } from './liora-materials'
import { fitHands } from './liora-hands'
import { furnish } from './liora-interior'
import { expressions } from './liora-expression'
import { interact } from './liora-interact'

type VoiceClock = { level(): number; elapsed(): number }
export type LioraScene = {
  listen(on: boolean): void
  speak(text: string, clock: VoiceClock, duration?: number): void
  silence(): void
  approach(): void
  dispose(): void
}
const up = new Vector3(0, 1, 0)

// Local elbow offsets for the seated pose. Bake them into the resting
// tracks once so the mixer can still crossfade to every authored gesture.
function fitPoses(idle: AnimationClip, walk: AnimationClip) {
  // Blender shares equal samplers across clips. Clone only the tracks we adjust.
  for (const clip of [idle, walk]) {
    const seated = clip !== walk
    for (const track of clip.tracks) {
      const sign = track.name.endsWith('L.position') ? 1 : -1
      const chest = track.name === 'chest.position'
      const shift = chest && seated ? .042
        : track.name.startsWith('clavicle') && track.name.endsWith('.position') ? sign * (seated ? .012 : .03)
        : seated && track.name.startsWith('thigh') && track.name.endsWith('.position') ? sign * .046 : 0
      if (!shift) continue
      track.values = track.values.slice()
      for (let i = chest ? 1 : 0; i < track.values.length; i+=3) track.values[i] += shift
      if (seated && track.name.startsWith('clavicle')) {
        for (let i = 1; i < track.values.length; i+=3) track.values[i] -= .024
      }
    }
  }
  for (const side of ['L', 'R']) {
    const bend = side === 'L'
      ? new Quaternion(.188, .124, -.214, .942).normalize()
      : new Quaternion(.164, -.119, .203, .95).normalize()
    const rotation = new Quaternion()
    const sign = side === 'L' ? 1 : -1
    const pose = new Map([
      ['elbow', new Quaternion().slerp(bend,.5)],
      ['forearm', bend],
      ['hand', new Quaternion().setFromAxisAngle(up, sign*.64)],
    ])
    const roll = new Quaternion().setFromAxisAngle(up, sign*.55)
    for (const [joint, correction] of pose) {
      const track = idle.tracks.find(t=>t.name===joint+side+'.quaternion')
      if (!track) continue
      track.values = track.values.slice()
      for (let i=0; i<track.values.length; i+=4) {
        rotation.fromArray(track.values,i).premultiply(correction)
        if (joint === 'forearm') rotation.multiply(roll)
        rotation.toArray(track.values,i)
      }
    }
  }
}

function free(tree: Object3D) {
  const geometries = new Set<BufferGeometry>()
  const materials = new Set<Material>()
  tree.traverse((object) => {
    if (!(object instanceof Mesh)) return
    if (object instanceof SkinnedMesh) object.skeleton.dispose()
    geometries.add(object.geometry)
    for (const mat of Array.isArray(object.material) ? object.material : [object.material]) materials.add(mat)
  })
  for (const geometry of geometries) geometry.dispose()
  for (const mat of materials) {
    if (mat instanceof MeshStandardMaterial || mat instanceof MeshBasicMaterial) {
      if (typeof ImageBitmap !== 'undefined' && mat.map?.image instanceof ImageBitmap) mat.map.image.close()
      mat.map?.dispose()
    }
    if (mat instanceof MeshStandardMaterial) {
      for (const map of [mat.bumpMap, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap, mat.emissiveMap]) map?.dispose()
    }
    mat.dispose()
  }
}

function frameRoom(camera: PerspectiveCamera, aspect: number, walk: number) {
  const half = Math.tan(camera.fov * Math.PI / 360)
  // The rug centre is at 87% in both studio plates. Keep the seat there
  // when a narrow screen needs the extra distance for a raised hand.
  const span = Math.max(1.25, 1.04 / aspect)
  const distance = span / half + walk * .94
  const height = .71*span + .19*walk
  camera.aspect = aspect
  camera.position.set(0, height+.119*distance, distance+.12)
  camera.lookAt(0, height, .08)
  camera.updateProjectionMatrix()
}

export async function createLioraScene(host: HTMLElement, signal: AbortSignal, motionEnabled: () => boolean, roomIdle: () => boolean): Promise<LioraScene | null> {
  const canvas = document.createElement('canvas')
  let renderer: WebGLRenderer
  try {
    const context = canvas.getContext('webgl2', { antialias: true, alpha: true })
    if (!context) return null
    renderer = new WebGLRenderer({ canvas, context, antialias: true, alpha: true })
  } catch { return null }
  const scene = new Scene()
  const camera = new PerspectiveCamera(32, 1, .04, 40)
  const key = new DirectionalLight('#fff0dd', 2.08)
  key.position.set(-2.7, 4.8, 4.8)
  const rimLight = new DirectionalLight('#ffe4b7', 2.05)
  rimLight.position.set(2, 2.6, -2.8)
  scene.add(new HemisphereLight('#fffcf7', '#ffdfca', 1.72), key, rimLight)
  const cat = sleepingCat()
  renderer.autoClear = false
  const shadowMap = document.createElement('canvas')
  shadowMap.width = shadowMap.height = 64
  const ctx=shadowMap.getContext('2d')!
  const gradient=ctx.createRadialGradient(32,32,0,32,32,32)
  gradient.addColorStop(0,'rgba(50,26,13,.62)')
  gradient.addColorStop(.55,'rgba(61,32,16,.32)')
  gradient.addColorStop(1,'rgba(70,47,32,0)')
  ctx.fillStyle=gradient;ctx.fillRect(0,0,64,64)
  const shadowTexture=new CanvasTexture(shadowMap)
  const shadowMat=new MeshBasicMaterial({map:shadowTexture,transparent:true,depthWrite:false})
  const chair = furnish(scene)
  function shadow(x:number,z:number,w:number,d:number) {
    const m = new Mesh(new PlaneGeometry(w,d),shadowMat)
    m.position.set(x,-.017,z)
    scene.add(m)
    m.rotation.x=-Math.PI/2
    return m
  }
  shadow(0,-.17,1.91,1.46)
  shadow(.22,-.32,2.54,1.59)
  shadow(0,-.17,1.72,1.18)
  shadow(0,-.17,1.62,1.08)
  const soles=[shadow(-.15,.36,.42,.52),shadow(.15,.36,.42,.52)]
  shadow(0,.36,.86,.59)

  let disposed=false
  let mixer:AnimationMixer|null=null
  let observer:ResizeObserver|undefined
  const dispose=()=>{
    if(disposed)return
    disposed=true
    signal.removeEventListener('abort',dispose)
    observer?.disconnect()
    renderer.setAnimationLoop(null)
    mixer?.stopAllAction()
    if(mixer)mixer.uncacheRoot(mixer.getRoot())
    cat.dispose()
    free(scene)
    host.setAttribute("aria-hidden","true")
    renderer.dispose()
    renderer.domElement.remove()
  }
  signal.addEventListener('abort',dispose,{once:true})
  if(signal.aborted){dispose();return null}
  try{
    const bytes = await modelBytes('avatar', signal)
    if (disposed) return null
    const gltf=await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes,'/avatar/')
    if(disposed){free(gltf.scene);return null}
    // The floor sits at -20 mm. The measured soles are 0–4 mm above rig zero.
    gltf.scene.position.y=-.018
    const shadeHands = dressAvatar(gltf.scene)
    fitHands(gltf.scene)
    scene.add(gltf.scene)
    const [idleClip,walkClip]=['Idle','Walk'].map(n=>gltf.animations.find(a=>a.name.endsWith('_'+n)))
    const face=expressions(gltf.scene)
    if(!idleClip||!walkClip)throw new Error('Incomplete avatar')
    fitPoses(idleClip, walkClip)
    const anim=new AnimationMixer(gltf.scene)
    mixer=anim
    // Keep a single continuous breathing pose across utterances. The animation
    // export quantizes small rotations, so smooth the idle keys before sampling.
    for (const track of idleClip.tracks) {
      if (!track.name.endsWith('.quaternion') || track.times.length < 12) continue
      const source = track.values
      track.values = source.slice()
      const q = new Quaternion(), sample = new Quaternion()
      for (let i = 0; i < source.length; i += 4) {
        for (let k = -5; k <= 5; k++) {
          sample.fromArray(source, (i + k * 4 + source.length) % source.length)
          if (k === -5) q.copy(sample)
          else q.slerp(sample, 1 / (k + 6))
        }
        q.toArray(track.values, i)
      }
    }
    const idle = anim.clipAction(idleClip)
    const walk = anim.clipAction(walkClip).setLoop(LoopOnce,1)
    const feet=['footL','footR'].map(name=>gltf.scene.getObjectByName(name)!)
    walk.clampWhenFinished = true
    idle.play()
    anim.update(0)
    let active = idle, listening = false, previous = 0
    let voice: VoiceClock | undefined
    let stepAmount = 0
    anim.addEventListener('finished', ({action}) => {
      if (action !== walk) return
      active = idle
      idle.reset().play().crossFadeFrom(walk, .4, false)
    })
    host.append(canvas)
    const interactions = interact(canvas,gltf.scene,camera,signal,
      () => active === idle && !listening && !voice && motionEnabled() && roomIdle(), () => face.greet())
    const draw=()=>{
      shadeHands()
      renderer.clear()
      cat.draw(renderer)
      renderer.render(scene,camera)
    }
    const reframe=()=>frameRoom(camera,camera.aspect,stepAmount)
    const resize=()=>{
      const w=host.clientWidth,h=host.clientHeight
      if(!w||!h)return
      cat.resize(w,h)
      camera.aspect=w/h
      reframe()
      renderer.setPixelRatio(Math.min(devicePixelRatio,1.65))
      renderer.setSize(w,h,false)
      draw()
    }
    const foot=new Vector3()
    function staging(){
      const walkTime=active===walk?walk.time:0
      const ease=(t:number,span:number)=>MathUtils.smoothstep(t,0,span)
      const step=ease(walkTime,1.17)*ease(walk.getClip().duration-walkTime,1.17)
      if(step!==stepAmount){
        stepAmount=step
        reframe()
      }
      // The cushion relaxes as the companion stands and settles under his weight.
      chair.scale.y=1+.048*step
      for(let i=0;i<feet.length;i++){
        feet[i].getWorldPosition(foot)
        soles[i].position.set(foot.x,-.016,foot.z+.058)
        soles[i].scale.setScalar(MathUtils.clamp(1-(foot.y-.106)*5,.55,1))
      }
    }
    observer=new ResizeObserver(resize)
    host.removeAttribute('aria-hidden')
    observer.observe(host)
    resize()
    let paused=false
    renderer.setAnimationLoop((now)=>{
      const dt=previous?Math.min((now-previous)/1000,.06):0;previous=now
      if(document.hidden)return
      interactions.reset()
      face.reset()
      if(!motionEnabled()){
        if(!paused){
          anim.stopAllAction();idle.reset().play();active=idle
          interactions.stop()
          cat.reset();anim.update(0);staging();draw()
          paused=true
        }
        return
      }
      paused=false
      anim.update(dt)
      staging()
      interactions.update(dt)
      if (voice) face.energy(voice.level(), voice.elapsed())
      face.update(dt,listening,!!voice,interactions.gaze)
      cat.breathe(dt)
      draw()
    })
    return {
      listen(on){listening=on},
      speak(text, clock, duration){
        voice=clock
        face.startSpeech(text,duration)
      },
      silence(){
        voice=undefined
        face.stopSpeech()
      },
      approach(){
        if (active === idle && motionEnabled()) {
          active = walk
          walk.reset().play().crossFadeFrom(idle, .35, false)
        }
      },
      dispose,
    }
  }catch(error){dispose();throw error}
}
