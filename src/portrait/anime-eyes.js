import {lashColor} from './lash-color.js'
import * as T from 'three'
import {lerp,sat} from './surface.js'

// Head-local dimensions, expressed in head heights. Each eye has its own
// curved aperture. Gaze moves the iris behind the lid, without stretching
// the pupil or changing the shape of its reflections as the lid closes.
const center=.1855,level=.409,radius=.0905
const steps=48,bands=12
function eyeMaterial(side){
  return new T.ShaderMaterial({
    name:'Violet iris and sclera',
    uniforms:{gaze:{value:new T.Vector2()},side:{value:side}},
    side:T.DoubleSide,toneMapped:false,
    vertexShader:`
      attribute float opening;
      varying vec2 localEye;
      varying float lid;
      varying float profile;
      void main(){
        lid=opening;
        vec3 axis=vec3(modelViewMatrix[0][2],modelViewMatrix[1][2],modelViewMatrix[2][2]);
        profile=smoothstep(.4,.98,abs(normalize(axis).x));
        localEye=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      uniform vec2 gaze;
      uniform float side;
      varying vec2 localEye;
      varying float lid;
      varying float profile;
      float oval(vec2 uv,vec2 size){
        float r=length(uv/size);
        float aa=max(.015,.55*fwidth(r));
        return 1.-smoothstep(1.-aa,1.+aa,r);
      }
      void main(){
        vec2 p=(localEye-vec2(-.096,.011)-gaze)/vec2(.6,.798);
        float r=length(p);
        float light=smoothstep(-.21,1.04,-p.y);
        vec3 iris=mix(vec3(.073,.034,.085),vec3(.82,.475,.80),light);
        iris+=vec3(.016,.008,.09)*smoothstep(.15,.65,abs(p.x));
        float pupil=oval(p+vec2(.089,.143),vec2(.28,.292));
        iris=mix(iris,vec3(.024,.008,.04),pupil*.795);
        // Soft lower crescent, dark limbal ring and a cool upper lid shadow.
        iris+=vec3(.108,.083,.071)*exp(-85.*pow(abs(r-.69),2.))*smoothstep(.36,.78,-p.y);
        vec3 ring=mix(vec3(.040,.015,.029),vec3(.19,.079,.09),light);
        iris=mix(ring,iris,oval(p,vec2(.852,.872)));
        vec3 white=mix(vec3(.99,.91,.92),vec3(.59,.48,.54),smoothstep(.40,1.,lid));
        vec3 color=mix(white,iris,oval(p,vec2(1.)));
        color*=1.-.42*smoothstep(.79,1.,lid);
        // The reflection moves and dims toward grazing angles.
        // Both eyes catch the key on the same side of the face.
        vec2 glint=vec2(p.x*side,p.y);
        float key=oval(glint-vec2(-.581+profile*.235,.254),vec2(.208,.154));
        float fill=oval(glint-vec2(.462,-.476),vec2(.075,.055));
        color=mix(color,vec3(1.,.966,1.),max(key,.56*fill)*(1.-profile*.57));
        gl_FragColor=vec4(color,1.);
        #include <colorspace_fragment>
      }`
  })
}

function grid(count,bands,material,name){
  const geometry=new T.BufferGeometry(),indices=[]
  const stride=bands+1
  const position=new T.BufferAttribute(new Float32Array((count+1)*stride*3),3)
  position.setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('position',position)
  for(let i=0;i<count;i++)for(let j=0;j<bands;j++){
    const k=i*stride+j
    indices.push(k,k+stride,k+1,k+1,k+stride,k+stride+1)
  }
  geometry.setIndex(indices)
  const mesh=new T.Mesh(geometry,material)
  mesh.name=name
  return mesh
}

function eye(group,side,depth,inks){
  const label=side===1?'Left':'Right'
  const material=eyeMaterial(side)
  const iris=grid(steps,bands,material,label+' eye')
  group.add(iris)
  const vertices=iris.geometry.attributes.position
  const uv=new T.BufferAttribute(new Float32Array(vertices.count*2),2)
  const opening=new T.BufferAttribute(new Float32Array(vertices.count),1)
  iris.geometry.setAttribute('uv',uv)
  iris.geometry.setAttribute('opening',opening)
  for(let i=0;i<vertices.count;i++)opening.setX(i,(i%(bands+1))/bands)

  // Use the same depth function for lids and cornea. The latter recedes
  // into the outline so a lowered lid never cuts through the iris.
  function put(attr,k,u,v,offset){
    const x=side*(center+radius*u),y=level+radius*v
    attr.setXYZ(k,x,y,depth(x,y)+offset)
  }
  function commit(mesh){
    mesh.geometry.attributes.position.needsUpdate=true
    mesh.geometry.computeBoundingSphere()
  }
  function line(name,ink,offset,relief=0){
    // A tiny brow ridge prevents a flat stroke from vanishing as the
    // camera crosses the tangent of the forehead.
    const stride=relief?3:2
    const mesh=grid(steps,stride-1,ink,label+' '+name)
    group.add(mesh)
    const attr=mesh.geometry.attributes.position
    return curve=>{
      let prev=curve(0),p=prev
      for(let i=0;i<=steps;i++){
        const next=curve(Math.min(1,(i+1)/steps))
        const dx=next[0]-prev[0],dy=next[1]-prev[1]
        const scale=.5*p[2]/Math.max(1e-6,Math.hypot(dx,dy))
        const k=stride*i
        put(attr,k,p[0]+dy*scale,p[1]-dx*scale,offset)
        if(relief)put(attr,k+1,p[0],p[1],offset+relief*p[2])
        put(attr,k+stride-1,p[0]-dy*scale,p[1]+dx*scale,offset)
        prev=p;p=next
      }
      commit(mesh)
    }
  }
  const lid=line('upper lid',inks.lash,.0058)
  const wing=line('lash wing',inks.lash,.0056)
  const flick=line('outer lash',inks.lash,.0056)
  const fold=line('lid crease',inks.crease,.003)
  const brow=line('brow',inks.brow,.003,.037)
  let lastBlink,lastRaise,lastSmile,lastStyle
  return (channels,style)=>{
    const density=(style.browDensity??68)/68,length=(style.browLength??0)*.01
    const lashes=style.creatorLashes,upper=style.lashStyle==='none'?0:.5+(lashes?.UpperLength??.5)
    const thickness=upper>0?.5+(lashes?.FibreWidth??.5):0
    const key=[density,length,upper,thickness].join('/')
    const blink=sat(channels['blink'+label]??0)
    const raise=sat(channels['brow'+label]??0),smile=sat(channels.smile??0)
    const gaze=material.uniforms.gaze.value
    gaze.set(side*T.MathUtils.clamp(channels.lookX??0,-1,1)*.38,T.MathUtils.clamp(channels.lookY??0,-1,1)*.31)
    if(lastBlink===blink&&lastRaise===raise&&lastSmile===smile&&lastStyle===key)return
    lastStyle=key
    lastBlink=blink;lastRaise=raise;lastSmile=smile
    const arch=t=>Math.pow(Math.sin(Math.PI*t),.645)
    const corner=t=>(.16-.01*t)*(1-arch(t))
    const closed=t=>arch(t)*(-.285+smile*.52)
    const top=t=>corner(t)+lerp(arch(t)*(.611+.201*(t-.5)),closed(t),blink)
    const bottom=t=>corner(t)+lerp(arch(t)*(-.751+smile*.247),closed(t),blink)
    iris.visible=blink<.999
    if(iris.visible){
      for(let i=0;i<=steps;i++){
        const t=i/steps,u=2*t-1,low=bottom(t),high=top(t)
        for(let j=0;j<=bands;j++){
          const f=j/bands,k=i*(bands+1)+j,v=lerp(low,high,f)
          put(vertices,k,u,v,.0015+.0006*(1-u*u)*4*f*(1-f))
          uv.setXY(k,u,v)
        }
      }
      uv.needsUpdate=true
      commit(iris)
    }
    // Continue around the outer corner in one ribbon. The denser
    // samples near the turn give both edges a common tangent.
    lid(f=>{
      if(f>.75){
        const u=(f-.75)*4,t=u*u
        return [1-.254*t,bottom(1-.127*t),.274*(1-.25*blink)*(1-u)]
      }
      const t=1-(1-f/.75)**2
      const width=(.168+.178*t)*Math.min(1,t*5)*(1-.25*blink)
      return [2*t-1,top(t)+width*.28*(1-t*t*t),width]
    })
    const wingBase=top(.912)
    wing(t=>[.824+.483*t*upper,wingBase+.014-.264*t+.126*t*t,.216*thickness*(1-t)*(1-.35*blink)])
    const flickBase=top(.801)
    flick(t=>[.602+.461*t*upper,flickBase+.012+.158*t*t,.21*thickness*(1-t)])
    fold(t=>[1.21*t-.918,.768+.316*t-.241*t*t+.142*Math.sin(Math.PI*t)-.29*blink,.059*arch(t)])
    brow(t=>[-1.072+t*(2.26+.23*length),1.444+.242*Math.pow(Math.sin(Math.PI*t),.825)+raise*(.27-.08*t),
      .161*density*arch(t)*(1.42-1.108*t)])
  }
}

export function createAnimeEyes(depth){
  const group=new T.Group()
  group.name='Anime eyes'
  const ink=color=>new T.MeshBasicMaterial({color,side:T.DoubleSide,toneMapped:false})
  const inks={lash:ink(0x43252a),crease:ink(0xbd9282),brow:ink(0x674539)}
  const eyes=[eye(group,1,depth,inks),eye(group,-1,depth,inks)]
  function update(channels={},style={}){
    inks.brow.color.set(style.browColor??0x674539)
    if(style.creatorLashes)inks.lash.color.fromArray(lashColor(style.creatorLashes))
    else inks.lash.color.set(0x43252a)
    for(const apply of eyes)apply(channels,style)
  }
  function dispose(){
    const materials=new Set()
    for(const child of group.children){
      child.geometry.dispose()
      materials.add(child.material)
    }
    for(const material of materials)material.dispose()
    group.removeFromParent()
    group.clear()
  }
  update()
  return {group,update,dispose,level}
}
