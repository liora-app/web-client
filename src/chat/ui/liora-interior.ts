import {
  BufferGeometry, CanvasTexture, CatmullRomCurve3, Float32BufferAttribute, Mesh,
  MeshPhysicalMaterial, RepeatWrapping, Vector3, type Scene,
} from 'three'

const tau = Math.PI * 2

function weave(random: () => number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const c = canvas.getContext('2d')!
  const pixels = c.createImageData(256,256)
  const { data } = pixels
  for (let i=0;i<data.length;i+=4) {
    const grain = (random()+random()-1)*39
    data[i] = data[i+1] = data[i+2] = 201+grain
    data[i+3] = 255
  }
  c.putImageData(pixels,0,0)
  const nap = new CanvasTexture(canvas)
  nap.wrapS = nap.wrapT = RepeatWrapping
  nap.repeat.set(3,2)
  return nap
}

// Closed upholstery surface. A low saddle under the hips opens at the knees.
export function furnish(scene: Scene) {
  let seed = 4529
  const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296)
  const velvet = weave(random)
  const fabric = new MeshPhysicalMaterial({
    color:'#929453', roughness:.97, sheen:.42, sheenColor:'#d3be83', sheenRoughness:.9,
    map:velvet, bumpMap:velvet, bumpScale:.10, vertexColors:true,
  })
  const sections = 224, rows = 64
  const positions:number[]=[], uv:number[]=[], faces:number[]=[]
  const colours:number[]=[]
  for (let i=0;i<=sections;i++) {
    const a=tau*i/sections, x=Math.sin(a), z=Math.cos(a)
    const back=(1-z)/2
    const crown=.366+.816*back**1.71+.048*x*x
    const gather=.006*Math.cos(a*7)+.003*Math.sin(a*11)
    const point=(width:number,depth:number,y:number)=>new Vector3(width*x,y,depth*z-.167)
    const curve = new CatmullRomCurve3([
      point(0,0,-.018),point(.39,.271,-.018),point(.552,.364,-.007),
      point(.656+gather,.417,.063),point(.709+gather,.44+.07*back,crown*.43),
      point(.641+gather,.416+.145*back,crown*.82),
      point(.524+gather+.042*back,.359+.125*back,crown),
      point(.414+gather,.302+.05*back,.268+(crown-.268)*.76),
      point(.346,.245,.26+(crown-.26)*.31),
      point(.263,.181,.256),point(.133,.108,.246),point(0,0,.241),
    ])
    for (let j=0;j<=rows;j++) {
      const t=j/rows
      const p=curve.getPoint(t)
      // Compressed fabric gathers around the hips, relaxing at the outer edge.
      const pull = Math.exp(-((t-.611)**2)/.0088) * x*x
      const phase = 32*a + 1.8*Math.sin(5*a) + x*6.6*t + .65*Math.sin(11*a) + .4*Math.cos(9*a)
      const fold = ((1+Math.cos(phase))/2)**3 * pull * (.84+.23*Math.sin(17*a))
      const depth = .043*fold + .011*pull*Math.sin(13*a-4*t)
      p.y -= depth
      p.z -= depth*.72
      p.x += .004*x*Math.sin(14*a+4*t)*Math.sin(Math.PI*t)**2
      positions.push(p.x,p.y,p.z)
      // Soft occlusion at the base and inside the seat folds.
      const floor=1-.91*Math.exp(-Math.max(p.y,0)*16)
      const seat=1-.86*Math.exp(-5.4*p.x*p.x-.24*p.y)
      const underHip=1-.56*Math.exp(-18*p.x*p.x-100*(p.y-.34)**2)
      const light=floor*seat*underHip*(1-.55*fold)
      colours.push(light,light,light)
      uv.push(i/sections,t)
      if(i<sections && j<rows) {
        const k=i*(rows+1)+j, n=k+rows+1
        faces.push(k,n,k+1,n,n+1,k+1)
      }
    }
  }
  const shell=new BufferGeometry()
  shell.setAttribute('position',new Float32BufferAttribute(positions,3))
  shell.setAttribute('color',new Float32BufferAttribute(colours,3))
  shell.setAttribute('uv',new Float32BufferAttribute(uv,2))
  shell.setIndex(faces)
  shell.computeVertexNormals()
  const chair = new Mesh(shell,fabric)
  chair.scale.x = 1.17
  scene.add(chair)
  return chair
}
