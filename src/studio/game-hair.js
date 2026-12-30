import {BufferAttribute,BufferGeometry,Color,DoubleSide,Matrix4,MeshStandardMaterial,SkinnedMesh,Vector3} from 'three'
import {N,stride} from '../hair-studio/curves.js'
import {guideWidth} from '../hair-studio/guide-width.js'
import {classicShell,groomShell} from '../hair-studio/locks/game-shell.js'
import {fiberState} from '../portrait/fiber-light.js'
import {lids} from '../portrait/cornea.js'

// One opaque strip per fitted render strand. No coverage texture, guide
// retessellation or motion solver. Carry the lateral direction through bends.
function strandGeometry({out,ids,widths},groom){
  const vertices=out.length/3*2,position=new Float32Array(vertices*3)
  const indices=new Uint32Array(ids.length*(N-1)*6)
  const p=new Vector3(),q=p.clone(),tangent=p.clone(),side=p.clone(),prev=p.clone()
  for(let i=0,k=0;i<ids.length;i++){
    const radius=.00000048*groom.width*guideWidth(groom,ids[i])
    for(let j=0;j<N;j++){
      const a=i*stride+3*j,v=a/3*2
      p.fromArray(out,a)
      tangent.fromArray(out,j===N-1?a:a+3).sub(q.fromArray(out,j?a-3:a)).normalize()
      side.crossVectors(tangent,q.set(p.x,Math.max(0,p.y-1.61),p.z-.01))
      if(side.lengthSq()<1e-10)side.crossVectors(tangent,Math.abs(tangent.y)<.8?q.set(0,1,0):q.set(1,0,0))
      side.normalize()
      if(j&&prev.dot(side)<0)side.negate()
      prev.copy(side)
      const r=radius*(1-.92*(j/(N-1))**4)*(widths?widths[a/3]/255:1)
      q.copy(p).addScaledVector(side,-r).toArray(position,v*3)
      q.copy(p).addScaledVector(side,r).toArray(position,v*3+3)
      if(j){indices.set([v-2,v-1,v,v,v-1,v+1],k);k+=6}
    }
  }
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(position,3))
  geometry.setIndex(new BufferAttribute(indices,1))
  geometry.computeVertexNormals()
  return geometry
}

// The game rig retains only a single skull joint. Export explicit skin
// weights so an importer doesn't need a separate parent/attachment step.
function headMesh(geometry,name,color,skeleton,head){
  const count=geometry.attributes.position.count
  const ids=new Uint16Array(4*count),weights=new Float32Array(4*count)
  for(let i=0;i<count;i++){ids[i*4]=head;weights[i*4]=1}
  geometry.setAttribute('skinIndex',new BufferAttribute(ids,4))
  geometry.setAttribute('skinWeight',new BufferAttribute(weights,4))
  const mat=new MeshStandardMaterial({name,color,roughness:.75})
  const mesh=new SkinnedMesh(geometry,mat)
  mesh.name=name
  mesh.bind(skeleton,new Matrix4())
  return mesh
}

const sides=10
// Collect fitted ribbon centres in portrait space. Keep both eyes and
// both margins separate, even on an asymmetric face or a lowered brow.
function tracks(obj,brow){
  const data=obj.userData.faceFibers
  if(data?.shaved)return []
  fiberState(obj)?.pose?.sync()
  const {position}=obj.geometry.attributes
  const segments=data?.segments??(brow?6:10),step=2*(segments+1)
  const groups=Array.from({length:brow?2:4},()=>[])
  const middle=i=>new Vector3().fromBufferAttribute(position,i).lerp(new Vector3().fromBufferAttribute(position,i+1),.5)
  const count=data?.roots.length??position.count/step
  for(let i=0;i<count;i++){
    const start=i*step,root=middle(start),tip=middle(start+step-2)
    const side=+(root.x>0)
    if(brow){
      for(let j=0;j<=segments;j++)groups[side].push(middle(start+2*j))
    }else if(root.distanceToSquared(tip)>1e-8){
      const top=data?.roots[i].top??obj.lashRows[i]
      groups[side*2+(top?0:1)].push({...root,tip})
    }
  }
  return groups
}

// A closed sweep for each arch or lid. Robust neighbourhoods reject stray
// ends. Each cross section has a single animated anchor on the fitted face.
function solidFeatures(obj,brow,matrix,body,skin){
  const xyz=[],triangles=[],anchors=[]
  const groups=tracks(obj,brow)
  const quantile=(sorted,t)=>sorted[Math.floor((sorted.length-1)*t)]
  const average=(pts,key)=>pts.reduce((sum,p)=>sum+p[key],0)/pts.length
  for(const [id,points] of groups.entries()){
    if(points.length<2)continue
    points.sort((a,b)=>a.x-b.x)
    const x0=quantile(points,.005).x,x1=quantile(points,.995).x,span=x1-x0
    if(span<1e-5)continue
    const steps=brow?36:28,reach=span*1.65/steps
    const first=xyz.length/3
    for(let j=0;j<=steps;j++){
      const x=x0+span*j/steps
      const near=points.filter(p=>Math.abs(x-p.x)<reach)
      if(!near.length)near.push(points.reduce((p,q)=>Math.abs(p.x-x)<Math.abs(q.x-x)?p:q))
      let y=average(near,'y'),z=average(near,'z'),ry,rz,depth
      if(brow){
        const ys=near.map(p=>p.y).sort((a,b)=>a-b)
        const lo=quantile(ys,.035),hi=quantile(ys,.965)
        y=(lo+hi)/2
        ry=Math.max(.00016,(hi-lo)/2)
        const slope=near.reduce((s,p)=>s+(p.y-y)*(p.z-z),0)/(.0000001+near.reduce((s,p)=>s+(p.y-y)**2,0))
        rz=ry*Math.max(-1,Math.min(1,slope))
        depth=.00078
      }else{
        const tips=near.map(p=>p.tip)
        ry=(average(tips,'y')-y)*.48
        rz=Math.max(.00016,(average(tips,'z')-z)*.48)
        depth=id%2?.00021:.00036
      }
      anchors.push({point:new Vector3(x,y,z).applyMatrix4(matrix),row:brow?null:lids[id>>1][id%2]})
      const taper=.17+.83*Math.min(1,j/3,(steps-j)/3),radius=Math.hypot(ry,rz)
      for(let k=0;k<sides;k++){
        const theta=k*2*Math.PI/sides,along=taper*Math.cos(theta)+(brow?0:taper)
        const cross=taper*depth*Math.sin(theta)/radius
        const v=xyz.length/3,w=v+(k===sides-1?1-sides:1)
        xyz.push(x,y+along*ry-cross*rz,z+along*rz+cross*ry)
        if(j)triangles.push(v-sides,w-sides,v,v,w-sides,w)
      }
    }
    const last=xyz.length/3-sides
    for(let j=1;j<sides-1;j++)triangles.push(first,first+j+1,first+j,last,last+j,last+j+1)
  }
  if(!xyz.length)return
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(Float32Array.from(xyz),3))
  geometry.setIndex(triangles)
  geometry.applyMatrix4(matrix)
  geometry.computeVertexNormals()
  // Keep all vertices on the same ring together through a blink. Interpolate
  // the three nearest surface deltas, restricting eyelids to their own edge.
  if(skin.morphAttributes.position?.length){
    const split=[]
    body.baseIndex.forEach((id,i)=>{split[id]??=i})
    const skinPoint=new Vector3()
    const weights=anchors.map(({point,row})=>{
      const best=[]
      for(const id of row??split.keys()){
        const i=split[id]
        if(i==null)continue
        const d=point.distanceToSquared(skinPoint.fromBufferAttribute(skin.attributes.position,i))
        if(best.length===3&&d>=best[2].d)continue
        best.push({i,d,w:1/(d+1e-8)})
        best.sort((a,b)=>a.d-b.d)
        if(best.length>3)best.pop()
      }
      if(!best.length)throw Error('Missing facial attachments for solid brows or lashes.')
      const sum=best.reduce((s,p)=>s+p.w,0)
      for(const p of best)p.w/=sum
      return best
    })
    geometry.morphTargetsRelative=true
    geometry.morphAttributes.position=skin.morphAttributes.position.map(target=>{
      const attr=new BufferAttribute(new Float32Array(xyz.length),3)
      attr.name=target.name
      const delta=new Vector3()
      weights.forEach((row,j)=>{
        delta.set(0,0,0)
        for(const {i,w} of row)delta.addScaledVector(skinPoint.fromBufferAttribute(target,i),w)
        for(let k=0;k<sides;k++)delta.toArray(attr.array,3*(j*sides+k))
      })
      return attr
    })
  }
  return geometry
}

// Called only for explicit game choices. Consume whole hair subtrees before
// the ordinary accessory walk sees preview meshes, guides or reference wigs.
export function gameHair({hair,cards},figure,look,skin,skeleton,local,add){
  const skip=new WeakSet(),face=new WeakSet(),head=skeleton.bones.findIndex(b=>b.name==='head')
  if(head<0)throw Error('The game skeleton has no head joint.')
  return obj=>{
    if(skip.has(obj.parent)){skip.add(obj);return true}
    const studio=obj===figure.studio?.root,classic=obj===figure.portrait?.creatorHair
    if(hair&&(studio||classic)&&!(classic&&hair==='strands')){
      skip.add(obj)
      if(hair==='none')return true
      if(studio&&(look.groom?.pending||!figure.studio.view?.fibers?.out.length))throw Error('Finish fitting the hairstyle before exporting hair geometry.')
      const fibers=figure.studio?.view?.fibers
      const geometry=classic?classicShell(obj):hair==='shell'?groomShell(fibers):strandGeometry(fibers,look.groom)
      if(geometry){
        geometry.applyMatrix4(new Matrix4().multiplyMatrices(local,obj.matrixWorld))
        const mesh=headMesh(geometry,hair==='shell'?'Hair shell':'Hair strands',look.hairColor,skeleton,head)
        if(hair==='strands')mesh.material.side=DoubleSide
        add(mesh)
      }
      return true
    }
    // An imported garment may have the same name as a portrait mesh.
    if(!cards)return false
    if(obj===figure.portrait?.face||face.has(obj.parent))face.add(obj)
    if(!obj.isMesh||!face.has(obj))return false
    const layer=obj.userData.faceFibers?.layer
    const brow=layer==='brows'||obj.name==='Individual brow hairs'
    const lash=layer==='lashes'||obj.name==='Articulated lashes'||obj.name==='Eyelash cards'
    if(!brow&&!lash)return false
    if(cards==='omit'||look.faceFidelity&&look.fiberOutput==='none')return true
    if(obj.name==='Eyelash cards')throw Error('Fit the eyelash groom before exporting solid lashes.')
    const matrix=new Matrix4().multiplyMatrices(local,obj.matrixWorld)
    const geometry=solidFeatures(obj,brow,matrix,figure.body,skin)
    if(geometry){
      const colors=obj.userData.faceFibers?.colors
      const color=brow?look.browColor??look.hairColor:colors?.length?new Color().fromArray(colors):obj.material.color
      const mesh=headMesh(geometry,brow?'Solid brows':'Solid lashes',color,skeleton,head)
      mesh.userData.faceHair={layer:brow?'brows':'lashes',representation:'solid'}
      add(mesh)
    }
    return true
  }
}
