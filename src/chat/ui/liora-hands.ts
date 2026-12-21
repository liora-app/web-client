import {
  BufferAttribute, BufferGeometry, Color, Float32BufferAttribute, LatheGeometry,
  MathUtils, Mesh, MeshStandardMaterial, type Object3D, Vector2,
} from 'three'
import { MarchingCubes } from 'three/addons/objects/MarchingCubes.js'

// Model a single continuous hand in millimetres around the wrist, then mirror it.
// Smooth unions blend the knuckles into the palm without separate floating joints.
function sculptHand(material: MeshStandardMaterial) {
  const grid = new MarchingCubes(60, material, false, false, 25000)
  grid.isolation = 0
  grid.field.fill(-120)
  const size = grid.size, step = 300 / size
  function pad(x: number, y: number, z: number, w: number, h: number, d: number, blend: number) {
    const start = (a:number) => Math.max(0, Math.floor((a-15)/step))
    const end = (a:number) => Math.min(size, Math.ceil((a+15)/step))
    x += 150; y += 85; z += 150
    for (let k = start(z-d); k < end(z+d); k++) {
      for (let j = start(y-h); j < end(y+h); j++) {
        const yz = ((j*step-y)/h)**2 + ((k*step-z)/d)**2
        for (let i = start(x-w); i < end(x+w); i++) {
          const index = i + size*(j+k*size)
          const depth = d * (1 - Math.sqrt(((i*step-x)/w)**2 + yz))
          const prior = grid.field[index]
          const join = Math.max(0, blend - Math.abs(depth-prior))
          grid.field[index] = Math.max(prior, depth) + join*join/(4*blend)
        }
      }
    }
  }

  pad(0, 0, 0, 58, 65, 50, 12)
  pad(0, 54, 2, 73, 62, 38, 20)
  pad(0, 80, 7, 77, 39, 33, 16)
  for (const [x, length, radius, curl] of [
    [54, 94, 17, 39], [17, 101, 17, 45], [-20, 95, 16, 43], [-55, 78, 15, 38],
  ]) {
    pad(x, 94, 10, radius+5, 34, 24, 13)
    for (let j = 1; j <= 8; j++) {
      const t = j/8, r = radius + 3 - 5*t
      pad(x*(1+.025*t), 84 + length*t, 11 - curl*t*t, r, r+1, r+2, 6)
    }
  }
  // Opposable thumb curves around the inner side of the knee.
  pad(56, 50, -10, 33, 43, 30, 14)
  pad(80, 72, -17, 24, 37, 23, 12)
  pad(88, 99, -24, 18, 29, 19, 10)
  grid.update()
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(grid.positionArray.slice(0, grid.count*3), 3))
  geometry.setAttribute('normal', new BufferAttribute(grid.normalArray.slice(0, grid.count*3), 3))
  geometry.scale(.15,.15,.15).translate(0,.065,0)
  geometry.normalizeNormals()
  const base = new Color('#efab86'), rose = new Color('#cd6845'), color = new Color()
  const tint = new Float32Array(grid.count*3)
  const curl = new Float32Array(grid.count*3), normals = new Float32Array(grid.count*3)
  const p = geometry.attributes.position
  for (let i=0; i<p.count; i++) {
    const y = p.getY(i), z = p.getZ(i)
    // Flex the two finger joints separately. The index meets the thumb while
    // the other three fingers tuck progressively towards the palm.
    const x = p.getX(i)
    const thumb = MathUtils.smoothstep(x, .058, .079) * MathUtils.smoothstep(y, .04, .092)
      * (1 - MathUtils.smoothstep(y, .119, .144))
    const tuck = 1 - MathUtils.smoothstep(x, .023, .051)
    const bend = (.38 + tuck*(.36 - 1.8*x)) * MathUtils.smoothstep(y, .078, .115)
    const tip = (.56 + .27*tuck) * MathUtils.smoothstep(y, .12, .15)
    const midY = .137 + (y-.137)*Math.cos(tip) + (z+.003)*Math.sin(tip)
    const midZ = -.003 + (z+.003)*Math.cos(tip) - (y-.137)*Math.sin(tip)
    const c = Math.cos(bend), s = Math.sin(bend)
    const dy = .09 + (midY-.09)*c + (midZ-.01)*s - y
    const dz = .01 + (midZ-.01)*c - (midY-.09)*s - z
    curl[3*i] = -.021*thumb - .002*tuck*MathUtils.smoothstep(y,.12,.16)
    curl[3*i+1] = MathUtils.lerp(dy, .006, thumb)
    curl[3*i+2] = MathUtils.lerp(dz, -.043, thumb)
    const ny = geometry.attributes.normal.getY(i), nz = geometry.attributes.normal.getZ(i)
    const angle = (bend+tip)*(1-thumb) + .4*thumb
    normals[3*i+1] = ny*(Math.cos(angle)-1) + nz*Math.sin(angle)
    normals[3*i+2] = nz*(Math.cos(angle)-1) - ny*Math.sin(angle)
    const warm = .3*Math.max(0,1-Math.abs(y-.1)*20) + Math.max(0,y-.135)*6
    const groove = Math.min(1,Math.max(0,(y-.092)*20)) * Math.abs(geometry.attributes.normal.getX(i))
    const shade = Math.min(1,.74 + 5*z + 1.4*y) * Math.min(1,.62 + 6*y) * (1-.42*groove)
    color.copy(base).lerp(rose,warm).multiplyScalar(shade).toArray(tint,i*3)
  }
  geometry.setAttribute('color',new Float32BufferAttribute(tint,3))
  geometry.morphTargetsRelative = true
  geometry.morphAttributes.position = [new Float32BufferAttribute(curl,3)]
  geometry.morphAttributes.normal = [new Float32BufferAttribute(normals,3)]
  grid.geometry.dispose()
  return geometry
}

// Close the wrist opening with a rolled rib-knit edge. It follows the sleeve
// rather than twisting with the palm when Liora lifts his hand.
function cuff() {
  const profile = [[0,-.094],[.093,-.09],[.119,-.075],[.125,-.06],[.126,-.044],[.124,-.028],[.118,-.013],
    [.108,-.003],[.096,.004],[.083,.007],[.068,.006],[.058,0],[.05,-.01],[0,-.024]]
  const geometry = new LatheGeometry(profile.map(([x,y])=>new Vector2(x,y)),160)
  const p = geometry.attributes.position
  const color = new Color('#d9a477'), tintColor = new Color()
  const tint = new Float32Array(p.count * 3)
  for(let i=0; i<p.count; i++) {
    const angle = Math.atan2(p.getX(i),p.getZ(i))
    const ridge = Math.cos(26*angle + 5*p.getY(i))
    const rib = 1 + .015*ridge
    const inside = Math.max(0,Math.min(1,(profile[i%profile.length][0]-.05)*24))
    const shade = (.54 + .46*inside) * (.87+.08*ridge+.02*Math.sin(i*251))
    tintColor.copy(color).multiplyScalar(shade).toArray(tint,i*3)
    p.setXYZ(i,p.getX(i)*rib,p.getY(i)+.0025*ridge,p.getZ(i)*rib)
  }
  geometry.setAttribute('color',new Float32BufferAttribute(tint,3))
  geometry.computeVertexNormals()
  return geometry
}

export function fitHands(root: Object3D) {
  const left = root.getObjectByName('handL'), right = root.getObjectByName('handR')
  if (!left?.parent || !right?.parent) return
  const skin = new MeshStandardMaterial({ vertexColors:true, roughness:.83 })
  const edge = cuff(), yarn = new MeshStandardMaterial({vertexColors:true,roughness:1})
  const geometry = sculptHand(skin)
  for (const hand of [left,right]) {
    const sign = hand===left ? 1 : -1
    const mesh = new Mesh(geometry, skin)
    mesh.name = 'Liora_Palm'
    mesh.scale.x = sign
    mesh.rotation.set(-.012, -.50 * sign, -.165 * sign, 'YZX')
    hand.add(mesh)
    const trim = new Mesh(edge,yarn)
    trim.scale.set(.91,1,.91)
    trim.position.copy(hand.position)
    hand.parent!.add(trim)
  }
}
