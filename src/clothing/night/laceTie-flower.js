// One continuous piece of embroidered tulle. Draw the ground and then work
// up from the open connecting bars to the much heavier clusters of buds.
import {CanvasTexture,RepeatWrapping,Texture} from 'three'

const repeat=7
let rose,placeholder,users=0
function floralNet(){
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=1152
  const g=canvas.getContext('2d',{willReadFrequently:true})
  g.scale(8,8)
  g.fillStyle='black'
  g.fillRect(0,0,144,144)
  g.lineJoin=g.lineCap='round'
  function stitch(path,width,tone='white',fill){
    const shape=new Path2D(path)
    if(fill){g.fillStyle=fill;g.fill(shape)}
    g.lineWidth=width
    g.strokeStyle=tone
    g.stroke(shape)
  }
  // Pairs of crossed strands twist together at the corners of each mesh.
  const ground=document.createElement('canvas')
  ground.width=ground.height=144
  const thread=ground.getContext('2d')
  thread.scale(8,8)
  thread.beginPath()
  for(let x=-18;x<=18;x+=1.5)for(const dir of [-1,1]){
    let u=dir===1?x:x+18
    thread.moveTo(u,0)
    for(let y=0;y<18;y+=1.5){
      thread.lineTo(u,y+.16)
      thread.lineTo(u+dir*.75,y+.75)
      thread.lineTo(u+dir*.75,y+.91)
      u+=dir*1.5
      thread.lineTo(u,y+1.5)
    }
  }
  thread.lineWidth=.163
  thread.strokeStyle='#dedede'
  thread.stroke()
  g.save()
  g.resetTransform()
  g.fillStyle=g.createPattern(ground,'repeat')
  g.fillRect(0,0,canvas.width,canvas.height)
  g.restore()

  function motif(x,y,a,s,draw){
    g.save()
    g.translate(x,y)
    g.rotate(a)
    g.scale(s,s)
    draw()
    g.restore()
  }
  function leaf(x,y,a,s){
    motif(x,y,a,s,()=>{
      stitch('M0 0Q4 -5 7 -4L8 -6L9 -4Q15 -7 20 -1Q16 2 16 5L14 4Q8 10 0 0Z',1.6,'white','#b6b6b6')
      stitch('M1 0Q7 -2 18 -1M4 0L6 -4M8 -1L12 -4M12 -2L15 -4M5 0L10 5M9 -1L13 4M13 -1L16 3',1.26)
      stitch('M3 1Q9 -1 17 -1M8 2L10 4M12 2L14 3',.8,'#151515')
      stitch('M11 -5q3 -3 4 1M4 -2q1 -4 3 -2M8 5q0 3 2 0M17 1q3 2 2 -1',.74)
    })
  }
  function blossom(x,y,a,s){
    motif(x,y,a,s,()=>{
      for(let i=0;i<6;i++){
        g.rotate(Math.PI/3)
        motif(0,0,.08*Math.cos(i+a),.96+.13*Math.sin(3.7*i+a),()=>{
          stitch('M2 -1C4 -7 9 -7 11 -6Q16 -11 18 -6C23 -5 19 -2 22 -1Q26 2 19 4C19 10 13 8 12 6Q7 7 2 1Z',2.1,'white','#aaa')
          stitch('M2 0Q7 -6 13 -4L15 -6M5 -2Q7 5 13 4L16 6M5 0Q10 -2 17 1T20 -3M13 1L16 -4M14 2L17 4',2.45)
          stitch('M7 0Q9 -1 12 1Q9 4 7 0Z',1,'#111','#111')
          stitch('M11 -4L12 -2M14 -6L15 -3M17 -5L18 -2M13 2L15 4M16 2L17 3',.64,'#333')
          stitch('M11 -6q-1 -4 -3 0M16 -7q2 -4 3 1M20 -4q4 -2 2 2M21 2q5 2 0 3M16 7q-2 5 -4 0',.93)
        })
      }
      stitch('M-5 0a5 5 0 1 0 10 0a5 5 0 1 0 -10 0',2.36,'white','#686868')
      stitch('M-4 -2l6 6M-1 4L3 -3M-4 1L3 -3M-2 -4L4 2',1.65)
    })
  }
  function spray(){
    // The twin branches leave a large, lightly worked lozenge between
    // sprays. Three finer, parallel bars oppose the single scalloped stem.
    for(const side of [-1,1]){
      g.save()
      g.scale(side,1)
      stitch('M-2 3Q22 11 23 27Q27 34 36 37Q47 41 50 52Q53 62 72 72M10 -5Q12 -23 43 -36M28 33Q30 16 43 21M15 8C29 7 36 5 37 -6',1.84)
      stitch('M0 -2Q16 1 24 18T42 35Q51 39 55 49T71 63M20 12Q35 17 38 28M5 5Q23 12 17 23Q14 29 11 24Q11 21 15 22',.92)
      stitch('M51 50q8 -4 8 -13q0 -8 -7 -6q-6 2 -1 7q6 4 5 -4M28 -11Q31 -5 39 -8Q44 -11 39 -13Q36 -14 36 -11',1.33)
      stitch('M35 -9Q45 -17 50 -11Q55 -2 64 -1M33 21Q43 28 53 25Q58 22 58 17M18 24Q15 34 20 41Q24 48 21 52',.88)
      leaf(46,-12,-1.09,.34)
      leaf(51,-8,-.16,.41)
      leaf(53,25,-1.21,.39)
      if(side===1){
        stitch('M0 11Q14 15 17 30Q18 36 31 40T46 55Q53 73 72 80M-1 19Q11 22 12 32T25 46Q39 49 41 60T66 85',1.07)
        stitch('M21 36L26 32M34 42L37 38M44 48L48 46M40 57L46 55M46 67L52 63M52 73L55 69M28 47L31 40',.69)
      }else{
        stitch('M-5 5Q18 6 20 22T37 40Q46 46 48 51Q48 64 72 77',1.45)
      }
      leaf(9,4,-.36,.76)
      leaf(13,11,.68,.63)
      leaf(9,9,1.57,.55)
      leaf(27,34,-1.06,.58)
      leaf(30,32,.42,.5)
      leaf(49,48,-1.65,.52)
      leaf(55,59,-1.07,.58)
      leaf(42,53,1.85,.52)
      leaf(25,-24,-2.64,.51)
      leaf(35,21,.72,.48)
      leaf(36,21,-.25,.39)
      leaf(36,21,-1.15,.5)
      g.restore()
    }
    blossom(4,-7,.24,.65)
    blossom(-13,4,.96,.397)
    blossom(-4,14,1.7,.46)
    blossom(12,8,1.26,.34)
    blossom(29,30,1.21,.27)
    blossom(-40,37,.34,.34)
  }
  for(const x of [0,144])for(const y of [0,144])motif(x,y,0,1,spray)
  motif(72,72,0,1,spray)
  // Alpha is also the shadow and export mask. Leave the albedo neutral,
  // so that the garment can be dyed without replacing the embroidery.
  g.resetTransform()
  const pixels=g.getImageData(0,0,canvas.width,canvas.height)
  const rgba=pixels.data
  let seed=13711
  for(let i=0;i<rgba.length;i+=4){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    rgba[i+3]=rgba[i]*(.9+.2*(seed/4294967296))
    rgba[i]=rgba[i+1]=rgba[i+2]=255
  }
  g.putImageData(pixels,0,0)
  const map=new CanvasTexture(canvas)
  map.wrapS=map.wrapT=RepeatWrapping
  map.repeat.set(repeat,repeat)
  map.anisotropy=4
  return map
}

const embroidery=/* glsl */`
  if(g_kind==FAB_LACE){
    vec2 uv=clothUV+.0023*sin(clothUV.yx*155.+cos(clothUV.xy*83.))
      +.00079*sin(clothUV.xy*481.+sin(clothUV.yx*437.))
      +.00038*sin(clothUV.yx*1091.+sin(clothUV.xy*1723.));
    uv*=g_laceScale;
    float density=texture2D(map,uv).a;
    // The same strands determine coverage and relief. Sample across a
    // whole twist so the raised rim still catches light at outfit scale.
    vec2 stepUV=vec2(1.95/1152.,0.);
    vec2 ridge=vec2(
      texture2D(map,uv-stepUV).a-texture2D(map,uv+stepUV).a,
      texture2D(map,uv-stepUV.yx).a-texture2D(map,uv+stepUV.yx).a);
    if(!g_normalMapSet)slope+=ridge*1.57*relieved;
    if(!g_roughnessMapSet)roughnessFactor+=.19*(.58-density);
    float yarn=pow(max(.00001,density),exp2(1.-2.*g_laceDensity));
    float pathLength=1.+2.65*grazing*grazing;
    #ifdef LACE_CUFF
      pathLength*=.675+1.29*smoothstep(-.092,-.018,vFabricUV.y);
      yarn*=1.-.145*smoothstep(.5,.91,density);
    #endif
    #ifdef LACE_BODICE
      // The turned-back lower wings use two layers of net on slightly
      // different grains. Compensate for the extra path through the fold.
      vec2 bias=mat2(.96,.28,-.28,.96)*uv;
      float backing=pow(max(.00001,texture2D(map,bias+.34).a),exp2(1.-2.*g_laceDensity));
      float wing=smoothstep(.01,.154,.073-vFabricUV.x);
      float overlap=(1.-smoothstep(.064,.135,vFabricUV.y))*(.27+.45*wing);
      yarn+=backing*(1.-yarn)*overlap;
      float lining=smoothstep(.074,.129,vFabricUV.y)*(1.-smoothstep(.193,.235,vFabricUV.y));
      float raised=smoothstep(.38,.89,density);
      if(!g_roughnessMapSet)roughnessFactor-=.085*lining*raised;
      // Wrapped cords catch a broken line of light over the matte backing.
      float glint=dot(ridge,ridge);
      diffuseColor.rgb*=1.+lining*min(.86,1.45*glint);
      diffuseColor.rgb*=1.+.78*lining*raised;
      pathLength+=.37*overlap;
    #endif
    #ifdef LACE_ARM
      // The underside is folded into a French seam.
      pathLength+=.09+.78*(1.-smoothstep(-.086,-.007,vFabricUV.y));
      // The open centres in a large bloom transmit a little light.
      yarn*=1.-.073*smoothstep(.6,.94,density);
    #endif
    diffuseColor.a*=1.-pow(1.-min(1.,yarn),pathLength);
    diffuseColor.rgb*=mix(.64,1.02,density);
  }
`

export function finish(material,region,{precompile}={}){
  if(!['sleeves','cuffs','panels'].includes(region)||typeof document==='undefined')return
  if(precompile)material.map=placeholder??=new Texture()
  else{
    rose??=floralNet()
    users++
    material.map=rose
    material.addEventListener('dispose',()=>{
      if(!--users){rose.dispose();rose=null}
    })
  }
  if(region==='panels')material.defines.LACE_BODICE=1
  if(region==='cuffs')material.defines.LACE_CUFF=1
  if(region==='sleeves')material.defines.LACE_ARM=1
  material.alphaTest=.44
  // Shadow passes see the cutouts via map alpha. The textile pass samples
  // with continuous coverage, retaining grain, repeat and density controls.
  const base=material.onBeforeCompile,key=material.customProgramCacheKey()
  material.customProgramCacheKey=()=>key+'-rose'
  material.onBeforeCompile=(shader,renderer)=>{
    base.call(material,shader,renderer)
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <map_fragment>','')
      .replace('#include <alphatest_fragment>','')
      .replace('if(g_kind==FAB_LACE)diffuseColor.a*=clothLace(clothUV);',embroidery)
      .replace('#include <lights_physical_fragment>',`#include <lights_physical_fragment>
        if(g_kind==FAB_LACE){
          #ifdef LACE_BODICE
            material.specularColor*=.43+.57*smoothstep(.087,.147,vFabricUV.y);
          #else
            material.specularColor*=.37;
          #endif
        }
      `)
  }
}
