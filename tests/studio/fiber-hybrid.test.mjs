import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {hybridRibbons} from '../../src/studio/fiber-hybrid.js'
import {facialHairExport,hybridPreviewMesh} from '../../src/studio/fiber-export.js'
import {bakeFaceGroom,groomMaps} from '../../src/studio/fiber-maps.js'
import {faceTier,faceTiers,applyFaceTier} from '../../src/studio/face-quality.js'
import {faceCapabilities} from '../../src/studio/face-capabilities.js'
import {fidelitySettings} from '../../src/portrait/fidelity-settings.js'

function row(layer='brows'){
  const body={baseIndex:[0,1,2,3],indices:[0,1,2,0,2,3],tileUV:[0,0,.5,0,.5,1,0,1]}
  const skin=new T.BufferGeometry()
  skin.setIndex(body.indices)
  skin.setAttribute('position',new T.Float32BufferAttribute([0,0,0,.008,0,0,.008,.008,0,0,.008,0],3))
  skin.setAttribute('uv',new T.Float32BufferAttribute(body.tileUV,2))
  skin.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,0,0,0,1,0,0,0,2,0,0,0,3,0,0,0],4))
  skin.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0],4))
  const geometry=new T.BufferGeometry()
  const positions=[],colors=[],normals=[],uv=[],indices=[],roots=[],points=[],widths=[]
  // Seven separated rows. Two lifted hairs, one explicit guide and four
  // nearly flat hairs. The guide is as short and flat as its neighbors.
  for(let i=0;i<7;i++){
    const y=(i+1)*.001,height=i===1?.0015:i===6?.0018:.00001
    roots.push({id:i,guide:i===3,j:0,k:6,l:9,u:1/16,v:y/.008-1/16})
    for(let k=0;k<2;k++){
      const x=.0005+.002*k,z=k*height,r=.00005-.00003*k
      points.push(x,y,z)
      widths.push(2*r)
      positions.push(x,y-r,z,x,y+r,z)
      colors.push(i/8,0,k,1,i/8,0,k,1)
      normals.push(0,0,1,0,0,1)
      uv.push(0,k,1,k)
    }
    indices.push(...[0,1,2,2,1,3].map(k=>4*i+k))
  }
  geometry.setIndex(indices)
  for(const [key,array,size] of [['position',positions,3],['normal',normals,3],['color',colors,4],['uv',uv,2]])
    geometry.setAttribute(key,new T.Float32BufferAttribute(array,size))
  const source=new T.Mesh(geometry,new T.MeshStandardMaterial())
  source.userData.faceFibers={layer,segments:1,verticesPerStrand:4,roots,points,widths,colors:new Float32Array(21)}
  const group=new T.Group(),face=new T.Group()
  group.add(face);face.add(source)
  const look={faceFidelity:true,fiberOutput:'hybrid',fiberRootSize:512,fiberBakePadding:0}
  const stage={figure:{body,portrait:{group,face}},look}
  const skeleton=new T.Skeleton(body.baseIndex.map(()=>new T.Bone()))
  function collect(rig=skeleton){
    const plan=facialHairExport(look,body,skin,rig,'posed')
    const mesh=plan.collect(source,new T.Matrix4())
    return {mesh,info:plan.manifest.layers[0]}
  }
  return {source,skin,look,stage,collect}
}

test('the portable profile selects Hybrid and keeps the existing flat projection available',()=>{
  const look={faceFidelity:true}
  applyFaceTier(look,faceTiers.find(t=>t.label==='Portable'))
  assert.equal(faceTier(look).label,'Portable')
  assert.equal(fidelitySettings(look).fiberOutput,'hybrid')
  assert.match(faceCapabilities(look,'faceMaps').limitations.join(' '),/Keep the matching Hybrid/)
  look.fiberOutput='bake'
  assert.equal(faceTier(look),undefined)
  assert.equal(fidelitySettings(look).fiberOutput,'bake')
  assert.equal(fidelitySettings({}).fiberOutput,'strands')
})

test('hybrid skin and geometry partition exposed shafts while preserving the complete follicle map',()=>{
  const {source,skin,stage,look,collect}=row()
  const {info}=collect()
  assert.deepEqual(info.curveIndices,[1,3,6])
  assert.deepEqual(hybridRibbons(source),info.curveIndices)
  assert.equal(info.projected+info.ribbons,info.count)
  const groom=bakeFaceGroom(stage,skin,128)
  const glb=bakeFaceGroom(stage,skin,128,true)
  assert.deepEqual(groom.descriptor.layers,glb.descriptor.layers)
  assert.equal(groom.hairs.length,info.projected)
  assert.equal(groom.contacts.length,info.ribbons)
  const covered=new Set()
  groom.atlas.each((tile,j,x,y)=>{
    if(tile.coverage[j]>0)covered.add(Math.round((127.5-y)/16)-1)
  })
  assert.deepEqual([...covered].sort(),[0,2,4,5])
  const rootMap=groomMaps(groom).next().value.png
  look.fiberOutput='bake'
  const flat=bakeFaceGroom(stage,skin,128)
  assert.equal(flat.hairs.length,info.count)
  assert.deepEqual(groomMaps(flat).next().value.png,rootMap)
  assert.equal(collect().mesh,undefined)
  assert.equal(hybridPreviewMesh(source,look),null)
})

test('retained brows have four sides, centered tapered rings and complete root weights',()=>{
  const {source,look,collect}=row()
  const {mesh,info}=collect()
  const {points,widths}=source.userData.faceFibers
  const preview=hybridPreviewMesh(source,look)
  const {position,normal,color,skinWeight}=mesh.geometry.attributes
  assert.equal(mesh.material.side,T.FrontSide)
  assert.equal(info.ringSize,4)
  assert.equal(info.stride,8)
  assert.equal(position.count,8*info.ribbons)
  assert.equal(mesh.geometry.index.count,info.ribbons*24)
  for(let i=0;i<mesh.geometry.index.count;i+=3){
    const corner=j=>new T.Vector3().fromBufferAttribute(position,mesh.geometry.index.getX(i+j))
    const face=new T.Triangle(corner(0),corner(1),corner(2))
    const expected=new T.Vector3().fromBufferAttribute(normal,mesh.geometry.index.getX(i))
    assert.ok(face.getNormal(new T.Vector3()).dot(expected)>0)
  }
  assert.deepEqual(preview.geometry.attributes.position.array,position.array)
  assert.notEqual(preview.geometry.attributes.position.array,position.array)
  info.curveIndices.forEach((src,out)=>{
    for(let s=0;s<2;s++){
      const center=new T.Vector3().fromArray(points,3*(2*src+s)),mean=new T.Vector3()
      for(let k=0;k<4;k++){
        const i=out*8+s*4+k,p=new T.Vector3().fromBufferAttribute(position,i)
        mean.add(p)
        assert.ok(Math.abs(p.distanceTo(center)-widths[2*src+s]*.5)<1e-9)
        assert.ok(p.sub(center).normalize().dot(new T.Vector3().fromBufferAttribute(normal,i))>.9999)
        assert.equal(color.getX(i),src/8)
        assert.equal(skinWeight.getX(i)+skinWeight.getY(i)+skinWeight.getZ(i),1)
      }
      assert.ok(mean.multiplyScalar(.25).distanceTo(center)<1e-9)
    }
  })
  assert.equal(hybridPreviewMesh(source,{...look,fiberBakeGroup:'beard'}),null)
  assert.equal(collect(null).mesh.geometry.attributes.position.count,source.geometry.attributes.position.count)
})

test('partial ribbons are compact and correctly reindexed, lashes remain whole, shaved layers have no mesh',()=>{
  for(const layer of ['beard','mustache','vellus','lashes']){
    const {source,look,collect}=row(layer)
    const {mesh,info}=collect()
    assert.equal(info.ringSize,2)
    if(layer==='lashes')assert.equal(info.ribbons,7)
    else assert.ok(info.ribbons>0&&info.ribbons<7)
    for(let i=0;i<info.ribbons;i++){
      const a=mesh.geometry.index.array.slice(6*i,6*i+6)
      assert.deepEqual([...a],[0,1,2,2,1,3].map(j=>4*i+j))
      assert.equal(mesh.geometry.attributes.color.getX(4*i),(info.curveIndices?.[i]??i)/8)
    }
    source.userData.faceFibers.shaved=true
    assert.equal(hybridPreviewMesh(source,look),null)
    assert.equal(collect().mesh,undefined)
  }
})

test('hybrid favors outer brow and cheek silhouettes within a bounded geometry budget',()=>{
  for(const layer of ['brows','beard']){
    const {source}=row(layer)
    const data=source.userData.faceFibers
    const roots=[],normals=[],points=[]
    for(let i=0;i<200;i++){
      roots.push({id:i})
      // Equal-length hairs at equal lift. The second half of the cheek
      // faces sideways and eyebrow roots extend toward the temples.
      const edge=layer==='beard'&&i>=100,x=i*.0004
      points.push(x,0,0,x+(edge?.0004:0),.001,edge?0:.0004)
      for(let j=0;j<4;j++)normals.push(...(edge?[1,0,0]:[0,0,1]))
    }
    Object.assign(data,{roots,points})
    source.geometry.setAttribute('normal',new T.Float32BufferAttribute(normals,3))
    const selected=hybridRibbons(source)
    assert.ok(selected.length<(layer==='beard'?40:60))
    const end=selected.filter(i=>i>=160).length
    const start=selected.filter(i=>i<40).length
    assert.ok(end>start,'expected more geometry on outer '+layer+' than inner')
    assert.deepEqual(hybridRibbons(source),selected)
  }
})
