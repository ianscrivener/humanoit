import test from 'node:test'
import assert from 'node:assert/strict'
import {Group,Matrix4,Vector3,MultiplyBlending,NormalBlending} from 'three'
import {attachments} from '../../src/portrait/attachment.js'
import {browStyle,createBrows} from '../../src/portrait/brows.js'
import {createAccents} from '../../src/portrait/accents.js'
import {photoGrids} from '../../src/portrait/photo-field.js'
import {groomVisibility} from '../../src/portrait/fiber-visibility.js'
import {bakeFaceGroom} from '../../src/studio/fiber-maps.js'

// Synthetic forehead sampled every 2 mm. Nothing in this fixture requires a
// head package, a saved character, UV charts, a renderer or private geometry.
function setup(curve=true){
  const xyz=[],tri=[]
  for(let y=0;y<=56;y+=2)for(let x=-72;x<=72;x+=2){
    const i=xyz.length/3
    xyz.push(x*.001,1.6+y*.001,.114-(curve?x*x/165000+(y-24)**2/144000:0))
    if(y&&x>-72)tri.push(i-74,i-73,i,i-74,i,i-1)
  }
  const anchor=new Float32Array(xyz),triangles=new Uint16Array(tri)
  const group=new Group()
  createBrows(group)
  group.add(Object.assign(new Group(),{name:'Hair'}))
  const attach=attachments({anchor,triangles},group)
  function make(options={},anatomy={}){
    attach({anchor,scale:1},browStyle({faceFidelity:true,...options},.5,anatomy),undefined,anchor)
    const mesh=group.getObjectByName('Fitted brow fibers')
    return {mesh,...mesh?.userData.faceFibers}
  }
  return {anchor,triangles,group,attach,make}
}
function center(g,i,k=0){
  return new Vector3().fromArray(g.points,3*((g.segments+1)*i+k))
}
function paths(g){
  const map=new Map(),stride=3*(g.segments+1)
  g.roots.forEach(({id},i)=>map.set(id,g.points.slice(i*stride,(i+1)*stride)))
  return map
}

test('fitted brows thin by stable identity, grow in opposing rows and preserve the unedited side',()=>{
  const {make}=setup()
  const g=make(),all=paths(g),thin=paths(make({browDensity:24}))
  assert.ok(thin.size>0&&thin.size<all.size*.5)
  for(const [id,path] of thin)assert.deepEqual(path,all.get(id))
  const edit=paths(make({},{left:{hairTuft:88,hairFan:70,hairDip:-41,hairGauge:55,hairPeak:23,hairBrush:60}}))
  let same=0,changed=0,rising=0,falling=0
  for(const [id,path] of all){
    const x=Math.abs(path[0])
    assert.ok(x>.01)
    if(path[0]<0){assert.deepEqual(edit.get(id),path);same++}
    else if(edit.has(id)&&edit.get(id).some((v,k)=>v!==path[k]))changed++
    if(x<.016&&path.at(-2)>path[1]+.0015)rising++
    if(x>.025&&x<.04&&path.at(-2)<path[1]-.001)falling++
  }
  assert.ok(rising>25&&falling>15&&same>200&&changed>200)
  assert.deepEqual(paths(make()),all)
})

test('rotated and independently raised roots follow the final welded skin and normals in reused buffers',()=>{
  const {make,anchor,attach,group}=setup()
  const g=make({browLengthMm:7}),original=g.points.slice()
  const pose=new Matrix4().makeRotationY(1.2).setPosition(.04,-.2,.19)
  const positions=anchor.slice(),p=new Vector3()
  function move(transform){
    for(let i=0;i<anchor.length;i+=3){
      p.fromArray(anchor,i)
      if(p.x>0)p.y+=.004
      p.applyMatrix4(transform).toArray(positions,i)
    }
    attach.moveBrows({anchor},positions)
  }
  move(pose)
  for(let i=0;i<original.length;i+=3){
    p.fromArray(original,i)
    if(p.x>0)p.y+=.004
    assert.ok(p.applyMatrix4(pose).distanceTo(new Vector3().fromArray(g.points,i))<5e-7)
  }
  group.matrix.copy(pose)
  move(pose)
  for(let i=0;i<g.roots.length;i++){
    const {j,k,l,u,v}=g.roots[i]
    p.fromArray(positions,j).multiplyScalar(1-u-v)
      .addScaledVector(new Vector3().fromArray(positions,k),u)
      .addScaledVector(new Vector3().fromArray(positions,l),v)
    assert.ok(center(g,i).applyMatrix4(pose).distanceTo(p)<3e-7)
    const attribute=g.mesh.geometry.attributes.position,first=g.verticesPerStrand*i
    p.fromBufferAttribute(attribute,first).lerp(new Vector3().fromBufferAttribute(attribute,first+1),.5)
    assert.ok(p.distanceTo(center(g,i))<2e-7)
  }
  group.matrix.identity()
  attach.moveBrows({anchor},anchor)
  assert.deepEqual(g.points,original)
})

test('calibre, taper and pigments do not steer paths, while length, lift and direction preserve roots',()=>{
  const {make}=setup(false)
  const base=make(),points=base.points.slice(),colors=base.colors.slice()
  const blunt=make({browDiameterMm:.14,browTaper:0,browGray:100})
  assert.deepEqual(blunt.points,points)
  assert.notDeepEqual(blunt.colors,colors)
  assert.ok(blunt.widths[0]>base.widths[0])
  assert.equal(blunt.widths[0],blunt.widths[blunt.segments])
  assert.ok(base.widths[base.segments]<base.widths[0]*.4)
  const short=make({browLengthMm:3}),high=make({browLift:89}),turn=make({browDirection:-56})
  for(const g of [short,high,turn]){
    assert.deepEqual(g.roots,base.roots)
    assert.notDeepEqual(g.points,points)
    assert.ok(g.mesh.geometry.attributes.position.array.every(Number.isFinite))
  }
  const count=g=>g.roots.reduce((sum,_,i)=>sum+center(g,i).distanceTo(center(g,i,3)),0)
  assert.ok(Math.abs(count(short)/count(base)-.5)<.01)
  assert.ok(center(high,5,3).z>center(base,5,3).z)
  for(const shaderAttr of ['fiberOffset','fiberTangent'])
    assert.equal(turn.mesh.geometry.attributes[shaderAttr].count,turn.roots.length*turn.verticesPerStrand)
})

test('unrelated layer edits and recoloring reuse posed paths, including when editing a guide',()=>{
  const {make}=setup(false)
  const first=make(),point=center(first,40).toArray()
  const [x,y,z]=point
  const faceGroom=[{region:'brows',tool:'guide',radius:2,strength:1,
    points:[point,[x,y+.003,z],[x+.003,y+.003,z]]}]
  const groom=make({faceGroom}),i=groom.roots.findIndex(root=>root.guide)
  assert.ok(i>=0)
  assert.ok(center(groom,i,groom.segments/2).y-y>.0023)
  assert.ok(center(groom,i,groom.segments).x-x>.0023)
  const {position,color}=groom.mesh.geometry.attributes
  const p=position.version,c=color.version
  const other=make({faceGroom:[...faceGroom,{...faceGroom[0],region:'beard'}],
    beardDensity:100,beardLengthMm:4,browFill:100})
  assert.equal(other.points,groom.points)
  assert.equal(position.version,p)
  assert.equal(color.version,c)
  const tint=make({faceGroom,browColor:'#ad4026',browRoughness:74})
  assert.equal(tint.points,groom.points)
  assert.equal(position.version,p)
  assert.ok(color.version>c)
  assert.equal(tint.mesh.material.roughness,.74)
})

test('long free tips keep their orientation beyond the edge of the forehead patch',()=>{
  const {make,anchor,attach}=setup()
  const wide={hairInnerWidth:100,hairMidWidth:100,hairOuterWidth:100,hairFan:100,hairSpread:100,
    hairBodyY:100,hairTuft:100,hairBrush:100,hairPeak:100,hairEnd:100}
  const g=make({browVariation:100,browLengthMm:20,browLength:100,browSoftness:100,
    browDirection:70,browCurl:100,browLift:100},{left:wide,right:wide})
  const src=g.points.slice(),moved=anchor.slice(),v=new Vector3(),q=new Vector3()
  const rotation=new Matrix4().makeRotationY(-1.8).setPosition(.7,.3,.2)
  for(let i=0;i<moved.length;i+=3)v.fromArray(anchor,i).applyMatrix4(rotation).toArray(moved,i)
  attach.moveBrows({anchor},moved)
  let outside=0
  for(let i=0;i<src.length;i+=3){
    if(src[i+1]>1.65||Math.abs(src[i])>.07)outside++
    assert.ok(v.fromArray(src,i).applyMatrix4(rotation).distanceTo(q.fromArray(g.points,i))<5e-7)
  }
  assert.ok(outside>0)
  for(const attr of Object.values(g.mesh.geometry.attributes))assert.ok(attr.array.every(Number.isFinite))
})

test('brush masks, single guides, photo coverage and shaving keep distinct export data',()=>{
  const {make}=setup(false)
  const full=make(),p=center(full,6).toArray()
  const stroke={region:'brows',radius:4,strength:1,points:[p],tool:'density',value:0}
  const erased=make({faceGroom:[stroke]})
  assert.ok(erased.roots.length<full.roots.length)
  for(let i=0;i<erased.roots.length;i++)assert.ok(center(erased,i).distanceTo(center(full,6))>.00139)
  const trim=make({faceGroom:[{...stroke,tool:'length'}]})
  assert.ok(trim.shavedRoots.length>0)
  assert.equal(trim.roots.length+trim.shavedRoots.length,full.roots.length)
  const guide={...stroke,tool:'guide',points:[p,[p[0],p[1]+.003,p[2]]]}
  const drawn=make({faceGroom:[guide]})
  const i=drawn.roots.findIndex(root=>root.guide)
  assert.equal(drawn.roots.filter(root=>root.guide).length,1)
  assert.ok(center(drawn,i,drawn.segments).y-center(drawn,i).y>.0026)
  const {width,height}=photoGrids.brow
  const field={brow:[Array(3*width*height).fill(0),null]}
  const single=make({faceGroomPhoto:field})
  assert.ok(single.roots.length>0)
  single.roots.forEach((_,j)=>assert.ok(center(single,j).x>0))
  const shaved=make({browLengthMm:0,faceGroom:[guide]})
  assert.equal(shaved.shaved,true)
  assert.equal(shaved.shavedRoots.length,full.roots.length)
  assert.equal(shaved.shavedColors.length,3*shaved.shavedRoots.length)
  assert.equal(shaved.mesh.geometry.drawRange.count,0)
  const bare=make({browDensity:0,faceGroom:[guide]})
  assert.equal(bare.mesh.visible,false)
  assert.equal(bare.roots.length+bare.shavedRoots.length,0)
})

test('shaved brow contacts match baked roots and pigment, including a one-sided lift on a reused buffer',()=>{
  const {make,group,anchor,triangles,attach}=setup()
  const look={faceFidelity:true,browLengthMm:0,browDiameterMm:.084,browRootShadow:70}
  const exposed=make({...look,browLengthMm:4})
  const id=exposed.roots[6].id,gauge=exposed.widths[6*(exposed.segments+1)]*1000
  look.faceGroom=[{region:'brows',tool:'diameter',radius:4,strength:1,points:[center(exposed,6).toArray()],value:.1}]
  const cut=make(look),marks=group.getObjectByName('Brow follicles')
  assert.ok(Math.abs(cut.shavedRoots.find(r=>r.id===id).diameter-gauge*.1)<1e-7)
  assert.ok(cut.shaved&&marks.visible&&marks.userData.portraitPreview)
  assert.equal(marks.material.blending,MultiplyBlending)
  const {position,attenuation}=marks.geometry.attributes
  const uv=[],baseIndex=[]
  for(let i=0;i<anchor.length;i+=3){
    uv.push((anchor[i]+.073)/.146,(anchor[i+1]-1.599)/.058)
    baseIndex.push(i/3)
  }
  const body={baseIndex,indices:triangles,uv},figure={body,portrait:{group,face:group}}
  const tex=uv.map((v,i)=>i%2?v:v*.5)
  const g={attributes:{uv:{array:tex},position:{array:anchor}},index:{array:triangles}}
  const {retained}=bakeFaceGroom({figure,look},g,32,true)
  assert.equal(retained.length,cut.shavedRoots.length)
  assert.equal(marks.geometry.drawRange.count,6*retained.length)
  const current=anchor.slice(),p=new Vector3(),q=new Vector3()
  for(const raise of [0,.005,0]){
    for(let i=0;i<anchor.length;i+=3)current[i+1]=anchor[i+1]+(anchor[i]>0?raise:0)
    attach.moveBrows({anchor},current)
    retained.forEach(({uv,color,shadow,diameter},i)=>{
      const {j,k,l,u,v}=cut.shavedRoots[i]
      assert.equal(diameter,cut.shavedRoots[i].diameter)
      p.fromArray(current,j).multiplyScalar(1-u-v)
        .addScaledVector(q.fromArray(current,k),u).addScaledVector(q.fromArray(current,l),v)
      q.fromBufferAttribute(position,i*4).lerp(new Vector3().fromBufferAttribute(position,i*4+3),.5)
      assert.ok(p.distanceTo(q)<2e-7)
      assert.ok(Math.abs((q.x+.073)/.146-uv.u)<2e-6)
      assert.equal(marks.material.uniforms.rootStrength.value,shadow)
      assert.equal(marks.material.uniforms.stubbleShade.value,0)
      const ink=1.32*Math.min(1.32,diameter/.09)*(1-Math.sqrt(color[0]))
      assert.ok(Math.abs(ink-attenuation.getX(4*i))<2e-7)
    })
  }
})

test('shaded, Roots, and solo views distinguish exposed, locally cut, and bare brow skin',()=>{
  const {make,group}=setup()
  const full=make(),marks=group.getObjectByName('Brow follicles')
  assert.equal(marks.visible,false)
  make({[groomVisibility]:{brow:false,folliclesOnly:true}})
  assert.ok(marks.visible)
  assert.equal(marks.geometry.drawRange.count,full.roots.length*6)
  const faceGroom=[{region:'brows',tool:'length',radius:4,strength:1,points:[center(full,6).toArray()],value:0}]
  const mixed=make({faceGroom})
  assert.ok(marks.visible&&mixed.roots.length&&mixed.shavedRoots.length)
  assert.deepEqual(marks.geometry.drawRange,{start:6*mixed.roots.length,count:6*mixed.shavedRoots.length})
  make({faceGroom,browRootShadow:0})
  assert.equal(marks.visible,false)
  make({faceGroom,browRootShadow:0,fiberDebug:'roots'})
  assert.ok(marks.visible&&marks.material.uniforms.inspect.value)
  assert.equal(marks.material.blending,NormalBlending)
  assert.equal(marks.geometry.drawRange.count,6*mixed.shavedRoots.length)
  for(const overrides of [{fiberDebug:'direction'},{fiberDebug:'density'},{[groomVisibility]:{brow:false}},
      {[groomVisibility]:{follicles:false}},{browDensity:0}]){
    make({browLengthMm:0,...overrides})
    assert.equal(marks.visible,false)
  }
  make({browLengthMm:0,fiberDebug:'roots'})
  assert.ok(marks.visible)
  assert.equal(marks.geometry.drawRange.count,6*full.roots.length)
  make({faceFidelity:false})
  assert.equal(group.getObjectByName('Brow follicles'),undefined)
})

test('cosmetic fill is independent of hair density in fidelity mode and legacy geometry restores exactly',()=>{
  const {make,group}=setup()
  const legacy=group.getObjectByName('Individual brow hairs')
  make({faceFidelity:false})
  const old=legacy.geometry.attributes.position.array.slice()
  make()
  assert.equal(legacy.visible,false)
  make({faceFidelity:false})
  assert.equal(legacy.visible,true)
  assert.equal(group.getObjectByName('Fitted brow fibers'),undefined)
  assert.deepEqual(legacy.geometry.attributes.position.array,old)
  const patch=new Float32Array(24049*3)
  patch.set([.03,1.627,.103])
  const accents=createAccents(patch,{tint:new Float32Array(patch.length).fill(1)})
  function red(browDensity,browFill,faceFidelity=true){
    const opts={browDensity,browFill,faceFidelity}
    accents.update(opts,false,browStyle(opts,.5))
    return accents.tint[0]
  }
  assert.equal(red(100,0),1)
  assert.equal(red(0,0),1)
  assert.ok(red(0,40)<1)
  assert.equal(red(100,40),red(0,40))
  assert.ok(red(100,0,false)<1)
  assert.equal(red(100,0),1)
})

// Signed distance in mm to the plane of the synthetic skin under each
// sample. The quadratic is separable, so each 2 mm quad is coplanar.
function clearanceMm(p){
  const x=p.x*1000,y=p.y*1000-1624
  const a=2*Math.floor(x/2),b=2*Math.floor(y/2)
  const dx=(2*a+2)/165,dy=(2*b+2)/144
  const skin=114-a*a/165-b*b/144-dx*(x-a)-dy*(y-b)
  return (p.z*1000-skin)/Math.hypot(1,dx,dy)
}

test('brow lift creates layered volume with attached roots and clear shafts on curved skin',()=>{
  const {make}=setup()
  function measure(settings){
    const g=make(settings),peaks=[],tips=[]
    g.roots.forEach((root,i)=>{
      let p=center(g,i),peak=0
      assert.ok(Math.abs(clearanceMm(p))<.001)
      for(let k=1;k<=g.segments;k++){
        const q=center(g,i,k)
        const gap=clearanceMm(q)
        assert.ok(gap>0&&clearanceMm(p.lerp(q,.5))>0)
        peak=Math.max(peak,gap)
        p=q
      }
      peaks.push(peak)
      tips.push(clearanceMm(p))
    })
    const median=Math.floor(peaks.length/2)
    peaks.sort((a,b)=>a-b)
    tips.sort((a,b)=>a-b)
    return {peak:peaks[median],tip:tips[median],high:peaks[Math.floor(peaks.length*.95)]}
  }
  const low=measure({browLift:0}),regular=measure({}),high=measure({browLift:90})
  const older=measure({browDensity:96,browLift:15,browVariation:24,browLengthMm:6.5,browDiameterMm:.096})
  assert.ok(low.peak<.2&&older.peak>.7)
  assert.ok(regular.peak>.85&&regular.peak<1.45&&regular.tip>.7)
  assert.ok(regular.high>regular.peak+.32&&regular.high<2.35)
  assert.ok(high.peak>1.7*regular.peak)
})

test('secondary guides, local clumping, dye and seeded variation preserve root placement',()=>{
  const {make}=setup(false)
  const base=make(),original=paths(base)
  const selected=base.roots.findIndex((_,i)=>Math.abs(center(base,i).x-.03)<.0005)
  const [x,y,z]=center(base,selected).toArray()
  const stroke={region:'brows',strength:1,radius:4,softness:0,points:[[x-.003,y,z],[x+.003,y,z]]}
  const clump={...stroke,tool:'clump',value:1}
  const gather=make({faceGroom:[clump]})
  assert.deepEqual(gather.roots,base.roots)
  const gathered=paths(gather)
  let before=0,after=0
  base.roots.forEach(({id},i)=>{
    const p=center(base,i)
    if(p.x<0)assert.deepEqual(original.get(id),gathered.get(id))
    if(Math.abs(p.x-x)<.003&&Math.abs(p.y-y)<.004){
      before+=Math.abs(center(base,i,base.segments).y-y)
      after+=Math.abs(center(gather,i,gather.segments).y-y)
    }
  })
  assert.ok(after<before*.6)
  const dye={...stroke,tool:'dye',dyeColor:'#ff0000',tipColor:'#0000ff'}
  const colored=make({faceGroom:[clump,dye]})
  assert.deepEqual(colored.points,gather.points)
  assert.deepEqual(Array.from(colored.colors.slice(3*selected,3*selected+3)),[1,0,0])
  const tip=(selected+1)*colored.verticesPerStrand-2
  assert.equal(colored.mesh.geometry.attributes.color.getZ(tip),1)
  const seeded=make({fiberSeed:77})
  assert.notDeepEqual(seeded.points,base.points)
  assert.deepEqual(seeded.roots.map(r=>r.id),base.roots.map(r=>r.id))
  for(let i=0;i<base.roots.length;i++)assert.deepEqual(center(seeded,i),center(base,i))
  assert.deepEqual(make().points,base.points)
  assert.deepEqual(make({fiberSeed:77}).points,seeded.points)
})
