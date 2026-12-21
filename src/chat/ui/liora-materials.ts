import { MeshStandardMaterial, SkinnedMesh, Vector3, type Object3D } from 'three'

// The body uses a painted atlas, sleeves use yarn colors. Rest coordinates keep the
// weave locked to the clothing, even when the elbow and knee joints bend.
const fibres = /* glsl */ `
varying vec3 rest;
varying vec3 pose;
uniform vec3 palmL;
uniform vec3 palmR;
float yarnNoise(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(.1031, .11369, .13787));
  q += dot(q, q.yzx + 19.19);
  return fract((q.x + q.y) * q.z) - .5;
}
float thread(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = smoothstep(0., 1., fract(p));
  return mix(mix(yarnNoise(cell), yarnNoise(cell + vec2(1.,0.)), f.x),
             mix(yarnNoise(cell + vec2(0.,1.)), yarnNoise(cell + 1.), f.x), f.y);
}
`

// Relax the trouser cut below the knees and gather fabric above the boots.
const tailoring = /* glsl */ `
  rest = position;
  float h = position.y;
  float side = abs(position.x);
  float leg = smoothstep(.15,.22,h) * (1. - smoothstep(.49,.68,h));
  float hem = 1. - smoothstep(.02,.10,abs(h-.26));
  float crease = sin(h*94. + 12.*side + 4.*position.z);
  transformed += normal * leg * (.009 + hem * .006 * crease);
  transformed.x += (position.x - sign(position.x)*.145) * .105 * (1. - smoothstep(.10,.22,h));
`

const finish = /* glsl */ `
  vec3 p = rest;
  float side = abs(p.x);
  #ifdef LIORA_YARN
    float knit = 1.;
    float twill = 0.;
  #else
    float knit = smoothstep(.65,.72,p.y) * (1. - smoothstep(1.28,1.32,p.y));
    float twill = smoothstep(.16,.23,p.y) * (1. - smoothstep(.64,.72,p.y));
  #endif
  float boot = 1. - smoothstep(.14,.21,p.y);
  float cloth = knit + .74*twill;
  float hair = smoothstep(1.66,1.75,p.y) * (1. - smoothstep(1.92,1.98,p.y));
  float iris = (1. - smoothstep(.033,.053,length(vec2(side-.12,p.y-1.588)))) * smoothstep(.195,.24,p.z);
  float skin = (1. - cloth) * (1. - boot) * (1. - hair);
  vec2 grainUV = p.xy + vec2(.47,-.32)*p.z;
  float scale = length(fwidth(grainUV));
  float detail = 1. - smoothstep(.006, .018, scale);
  float nap = thread(grainUV * 188.) + .6 * thread(grainUV * 349.);
  vec2 stitch = vec2(side + p.z*.41, p.y - p.z*.18 + .85*max(0.,side-.28));
  float spun = thread(stitch*vec2(345.,88.) + vec2(sin(171.*stitch.y),0.));
  float strands = thread(vec2(p.x+p.z*.24,p.y + p.x*p.x*1.5)*vec2(70.,300.));
  float fibre = detail * (cloth*(.145*nap + .16*spun) + .125*hair*strands + .12*boot*nap + .02*skin*nap);
  // Deeper dyed recesses in the knit; fine, diffuse suede on the shoes.
  diffuseColor.rgb *= (1. + fibre) * mix(vec3(1.),vec3(1.,.93,.86),cloth);
  float cheek = 1. - smoothstep(.014,.106,length(vec2(side-.175,p.y-1.504)));
  diffuseColor.rgb *= mix(vec3(1.),vec3(1.07,.87,.82),cheek*smoothstep(.12,.21,p.z));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.52,.31,.18), twill*.27);
  // Knit heart brooch. Use the raised front of the badge in the bind pose.
  vec2 pin = (p.xy - vec2(.119,1.11)) / .062;
  float lobes = length(vec2(abs(pin.x)-.43,pin.y-.37))-.51;
  float point = max(abs(pin.x)*1.08-pin.y-.96,pin.y-.35);
  float badge = (1.-smoothstep(-.06,.035,min(lobes,point))) * smoothstep(.220,.227,p.z+.17*(p.x-.12));
  diffuseColor.rgb *= mix(vec3(1.), vec3(.48,.94,.57),badge);
  // Fine merino loops follow the rest mesh. Fade individual stitches below
  // pixel resolution so that moving arms do not shimmer.
  float wool = knit * (1. - badge);
  vec2 loops = stitch * vec2(85., 126.);
  float stitchFade = 1. - smoothstep(.28, .88, length(fwidth(loops)));
  float yarn = cos(6.28318 * (loops.y + .84 * abs(fract(loops.x)-.5)));
  float lint = detail * (.11*nap + .046*spun) + .052*yarn*stitchFade;
  float grazing = 1. - clamp(dot(normal, normalize(vViewPosition)), 0., 1.);
  vec3 oat = vec3(.76, .438, .253);
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb, oat, .17) * (1. + lint), wool);
  diffuseColor.rgb += wool * grazing * grazing * vec3(.138,.103,.082);
  // Contact occlusion follows the moving palms, including on the lap.
  float nearHand = min(length(pose-palmL),length(pose-palmR));
  diffuseColor.rgb *= .46 + .54*smoothstep(.048,.17,nearHand);
  diffuseColor.rgb *= 1. - .48*twill*exp(-abs(pose.x)*12.);
  diffuseColor.rgb *= 1. + .15*iris;
  diffuseColor.rgb *= 1. - .12*hair - .13*boot;
  roughnessFactor = mix(clamp(roughnessFactor + .14*fibre - .18*hair,.5,1.), .24, iris);
  normal = normalize(normal + vec3(dFdx(fibre),dFdy(fibre),0.) * .62);
`

export function dressAvatar(root: Object3D) {
  const palmL = new Vector3(), palmR = new Vector3()
  const left = root.getObjectByName('handL')!, right = root.getObjectByName('handR')!
  root.traverse(object => {
    if (!(object instanceof SkinnedMesh) || !(object.material instanceof MeshStandardMaterial)) return
    const { material } = object
    const yarn = object.name.startsWith('Liora_Sleeve')
    material.customProgramCacheKey = () => yarn ? 'liora-yarn' : 'liora-body'
    if (material.map) material.map.anisotropy = 4
    material.onBeforeCompile = shader => {
      shader.uniforms.palmL = { value: palmL }
      shader.uniforms.palmR = { value: palmR }
      shader.vertexShader = 'varying vec3 rest; varying vec3 pose;\n' + shader.vertexShader
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + (yarn ? 'rest = position;' : tailoring))
        .replace('#include <skinning_vertex>', '#include <skinning_vertex>\npose = transformed;')
      shader.fragmentShader = (yarn ? '#define LIORA_YARN\n' : '') + fibres + shader.fragmentShader.replace(
        '#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + finish)
    }
  })
  return () => {
    root.worldToLocal(left.localToWorld(palmL.set(0,.092,0)))
    root.worldToLocal(right.localToWorld(palmR.set(0,.092,0)))
  }
}
