import {BufferGeometry,Matrix4,DoubleSide,DynamicDrawUsage,Float32BufferAttribute,Mesh,MeshStandardMaterial,Vector3} from 'three'
import {facialFibers} from './facial-fibers.js'
import {lipBounds} from './pigment.js'
import {random,sat,smooth} from './surface.js'

// Sample once on the welded neutral head, in millimetres. Preserve follicle
// IDs across trims, density changes and expressions. Reject cavity walls.
function follicles({anchor,triangles}){
  const roots=[],rng=random(8319)
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),normal=new Vector3()
  for(let i=0;i<triangles.length;i+=3){
    const j=3*triangles[i],k=3*triangles[i+1],l=3*triangles[i+2]
    if(Math.max(j,k,l)>=24049*3||anchor[j+1]>1.61||anchor[j+1]<1.482||anchor[j+2]<.02)continue
    a.fromArray(anchor,j)
    b.fromArray(anchor,k).sub(a)
    c.fromArray(anchor,l).sub(a)
    normal.crossVectors(b,c)
    const count=Math.min(1024,Math.floor(normal.length()*1.25e6+rng()))
    normal.normalize()
    if(normal.z+.8*Math.sign(a.x)*normal.x<.16)continue
    for(let n=0;n<count;n++){
      let u=rng(),v=rng()
      if(u+v>1){u=1-u;v=1-v}
      const X=1000*(a.x+b.x*u+c.x*v),x=Math.abs(X)
      const y=1000*(a.y+b.y*u+c.y*v)-1600,z=1000*(a.z+b.z*u+c.z*v)
      if(y>0||y< -113||z<Math.max(32,99-.014*x*x)||x>75)continue
      const [top,bottom]=x<28?lipBounds(anchor,x):[-62,-65]
      const mustache=y>top&&x<29
      const chin=smooth(bottom-1,bottom-6,y)
      const weight=mustache
        ?smooth(top+1,top+4,y)*smooth(-40,-47,y)*smooth(29,21,x)
        :chin+(1-chin)*smooth(27,37,x)
      const edge=smooth(-108,-95,y)*smooth(74,65,x)*smooth(38,54,z)*
        smooth(-36+Math.max(0,x-38)*1.14,-52+Math.max(0,x-38)*1.14,y)
      if(!(rng()<weight*edge))continue
      // A small tapered patch below the lower lip. Anchor its feathered
      // border to the neutral lip contour so opening the jaw cannot reseed it.
      const below=bottom-y
      const patch=!mustache&&x<13&&below>1&&below<15
        ?smooth(1,4,below)*smooth(15,9,below)*smooth(13,7,x+Math.max(0,below-5)*.54):0
      roots.push({j,k,l,u,v,mustache,patch,cheek:smooth(17,41,x),rank:rng(),
        length:.67+.56*rng(),sweep:(mustache?.85:-.16)*Math.sign(X)+rng()*.6-.3})
    }
  }
  return roots
}

export function createBeard(data,face,followerMatrix=new Matrix4()){
  const local=new Matrix4(),origin=new Vector3()
  let detailed
  let roots,mesh
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),normal=new Vector3(),side=new Vector3(),tip=new Vector3()
  return function update(head,options,positions=head?.anchor){
    if(options.faceFidelity===true){
      if(mesh)mesh.visible=false
      detailed??=facialFibers(data,face,followerMatrix)
      detailed.update(head,options,positions)
      return
    }
    if(detailed){detailed.dispose();detailed=null}
    const density=sat((options.beardDensity??0)*.01)
    // Older projects multiply beard density by mustache coverage. Preserve
    // that setting while an absolute override is active so relinking is exact.
    const override=options.beardMustacheDensity??-1
    const mustache=override<0?density*sat((options.beardMustache??85)*.01):sat(override*.01)
    const patch=options.beardSoulPatchDensity??-1
    if(mesh)mesh.visible=false
    if(!head||(!density&&!mustache&&patch<=0)||options.mode==='wire')return
    if(!mesh){
      roots=follicles(data)
      const geometry=new BufferGeometry()
      geometry.setAttribute('position',new Float32BufferAttribute(roots.length*9,3).setUsage(DynamicDrawUsage))
      mesh=new Mesh(geometry,new MeshStandardMaterial({side:DoubleSide,roughness:.85,flatShading:true}))
      mesh.name='Facial hair'
      mesh.userData.portraitPreview=true
      mesh.frustumCulled=false
      face.add(mesh)
    }
    mesh.material.color.set(options.beardColor??'#392322')
    const position=mesh.geometry.attributes.position
    const scale=head.scale??1,length=sat((options.beardLength??0)*.01)
    const cheeks=sat((options.beardCheeks??80)*.01),chin=sat((options.beardChin??100)*.01)
    // Posed skin includes per-vertex weld corrections absent from head.anchor.
    // Work back in portrait space so growth still points down the local jaw.
    local.copy(followerMatrix).invert()
    let count=0,triangle
    for(const r of roots){
      const base=r.mustache?mustache:density*(chin-r.cheek*(chin-cheeks))
      const coverage=patch<0||!r.patch?base:base+r.patch*(sat(patch*.01)-base)
      if(r.rank>=coverage)continue
      // Adjacent roots share a triangle. Never cache across animation frames.
      if(!triangle||triangle.j!==r.j||triangle.k!==r.k||triangle.l!==r.l){
        origin.fromArray(positions,r.j).applyMatrix4(local)
        b.fromArray(positions,r.k).applyMatrix4(local).sub(origin)
        c.fromArray(positions,r.l).applyMatrix4(local).sub(origin)
        normal.crossVectors(b,c).normalize()
        triangle=r
      }
      a.copy(origin).addScaledVector(b,r.u).addScaledVector(c,r.v)
      tip.set(r.sweep,-1,0).projectOnPlane(normal).normalize()
      side.crossVectors(normal,tip).multiplyScalar(scale*(.000075+length*.00016))
      tip.multiplyScalar(scale*r.length*(.00042+length*(r.mustache?.005:.013)))
        .addScaledVector(normal,scale*r.length*(.00055+.003*length)).add(a)
      a.addScaledVector(normal,.000035)
      position.setXYZ(count++,a.x+side.x,a.y+side.y,a.z+side.z)
      position.setXYZ(count++,a.x-side.x,a.y-side.y,a.z-side.z)
      position.setXYZ(count++,tip.x,tip.y,tip.z)
    }
    mesh.visible=count>0
    mesh.geometry.setDrawRange(0,count)
    position.needsUpdate=true
  }
}
