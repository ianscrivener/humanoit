import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {beds,nailBeds} from '../../src/epic/digits.js'
import {digitControls,fingers,controlsFor} from '../../src/extremities/controls.js'
import {fingerBeds} from '../../src/extremities/finger-nail-fit.js'
import {fingerPlate} from '../../src/extremities/finger-nail-plate.js'
import {createFingerNails,syncFingerNails,disposeFingerNails,fingerNailGroup} from '../../src/extremities/finger-nails.js'
import {fingerNailOverlaps} from '../../src/extremities/finger-nail-overlap.js'
import {checkFingerNails} from '../../src/app/finger-nail-check.js'

// Synthetic dorsal strips, including a little unpainted tissue at each side.
// No character archive, pose or reference picture is needed by these tests.
function fixture(ids=fingers){
  const jointNames=[],jointBase=[],jointRotation=[],offsets=[],jointIds=[]
  const anchor=[],nailMask=[],triangles=[]
  for(const sign of [1,-1])for(const [j,id] of ids.entries()){
    const joint=jointNames.length
    jointNames.push(id+'_03_'+(sign===1?'l':'r'))
    jointBase.push(20*sign,80,j*3)
    jointRotation.push(0,0,0,1)
    const [lo,hi,mid,radius]=beds[id+'_03']
    for(let y=-2;y<=10;y++)for(let x=-6;x<=6;x++){
      const i=nailMask.length,u=x/4,t=y/10
      const h=4-1.5*u*u-.75*(t-.4)**2
      anchor.push(sign*(.2+.001*(lo+(hi-lo)*t)),.8-sign*h*.001,j*.03+.001*(sign*mid-radius*u))
      nailMask.push(t>=0&&Math.abs(u)<=1?.75:0)
      offsets.push(jointIds.length)
      jointIds.push(joint)
      if(x>-6&&y>-2)triangles.push(i-14,i-13,i,i-14,i,i-1)
    }
  }
  // An unrelated masked surface must survive both activation and disposal.
  offsets.push(jointIds.length)
  jointIds.push(jointNames.length)
  jointNames.push('bigtoe_02_l')
  anchor.push(.11,.01,.02)
  nailMask.push(.6)
  const rest=Float32Array.from(anchor)
  const body={nailBeds,engine:'epic',jointNames,jointBase,jointRotation,offsets,jointIds,anchor:rest,nailMask,triangles}
  const mesh=new T.Mesh()
  const features=new T.Float32BufferAttribute(new Float32Array(4*nailMask.length),4)
  nailMask.forEach((v,i)=>features.setW(i,v))
  mesh.geometry.setAttribute('features',features)
  const sync=(digits,look={},positions=rest,restPositions=rest)=>{
    syncFingerNails({body,mesh,m:{digits,positions,restPositions},look})
    return mesh.children[0]?.children
  }
  return {body,mesh,features,rest,sync}
}

const enabled={fingerPlates:100,fingerPlateEdge:5,fingerPlateTaper:40}
const color=p=>p.geometry.attributes.color.array
const xyz=p=>p.geometry.attributes.position.array
const differs=(a,b)=>a.some((x,i)=>x!==b[i])

test('painted bed registration only moves the plate while contour fitting is on',t=>{
  const {body,mesh,sync}=fixture(['index'])
  t.after(()=>disposeFingerNails(mesh))
  // Offset the painted edge on both sides while keeping the fitted pad fixed.
  for(let i=0;i<body.nailMask.length-1;i++){
    const x=i%13,y=Math.floor(i/13)%13
    body.nailMask[i]=x>=4&&x<=11&&y>=2&&y<=11?.75:0
  }
  const maps=fingerBeds(body),before=sync(enabled).map(p=>xyz(p).slice())
  const masks=maps.map(m=>m.maskValues)
  for(const map of maps)map.maskValues=undefined
  disposeFingerNails(mesh)
  const legacy=sync(enabled)
  legacy.forEach((p,i)=>assert.deepEqual(xyz(p),before[i]))
  maps.forEach((m,i)=>m.maskValues=masks[i])
  const fitted=sync({...enabled,fingerPlateContourFit:100})
  fitted.forEach((p,i)=>assert.ok(differs(xyz(p),before[i])))
  sync({...enabled,fingerPlateContourFit:0}).forEach((p,i)=>assert.deepEqual(xyz(p),before[i]))
})

test('the overlap check skips the supporting finger but detects other digits and the palm',t=>{
  const {mesh,sync}=fixture(['index'])
  const [plate,other]=sync(enabled)
  t.after(()=>disposeFingerNails(mesh))
  other.visible=false
  const group=fingerNailGroup(mesh)
  const body={jointNames:['index_03_l','index_02_l','index_01_l','index_metacarpal_l','index_03_r','middle_03_l'],
    triangles:[0,1,2],jointIds:[0,0,0],offsets:[0,1,2]}
  const points=new T.Float32BufferAttribute([-.002,.006,-.01,.002,.006,.01,0,.008,.01],3)
  points.applyMatrix4(plate.matrix)
  const check=()=>fingerNailOverlaps(body,points.array,group)
  for(const joint of [0,1,2]){
    body.jointIds.fill(joint)
    assert.deepEqual(check(),[])
  }
  for(const joint of [3,4,5]){
    body.jointIds.fill(joint)
    assert.deepEqual(check(),['index_03_l'])
  }
  points.array.fill(.5)
  assert.deepEqual(check(),[])
  plate.visible=false
  assert.equal(check(),null)
})

test('a pose check reports both moving nails once and clears on the next figure update',t=>{
  const {mesh,sync,body,rest}=fixture(['index'])
  const geometry=new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(rest.slice(),3))
  t.after(()=>{disposeFingerNails(mesh);geometry.dispose()})
  const stage={figure:{body,mesh,geometry},onUpdate:new Set()}
  const output={textContent:'',classList:{toggle(){},remove(){}}}
  const check=()=>{checkFingerNails(stage,output);return output.textContent}
  assert.match(check(),/Enable raised fingernails/)
  const [left,right]=sync(enabled)
  const indices=left.geometry.index.array.slice()
  const original=right.matrix.clone()
  assert.match(check(),/No nail overlaps/)
  right.matrix.copy(left.matrix).multiply(new T.Matrix4().makeRotationY(.2))
  assert.match(check(),/Left index.*Right index/)
  assert.equal(stage.onUpdate.size,1)
  assert.deepEqual(left.geometry.index.array,indices)
  assert.deepEqual(geometry.attributes.position.array,rest)
  right.matrix.copy(original)
  for(const update of stage.onUpdate)assert.equal(update(),undefined)
  assert.equal(output.textContent,'')
  assert.equal(stage.onUpdate.size,0)
  assert.match(check(),/No nail overlaps/)
})

test('fingernails stay opt-in, respect an explicit zero and restore only their own mask',()=>{
  const {mesh,sync,features,body}=fixture()
  const before=features.array.slice()
  assert.equal(sync({}),undefined)
  assert.equal(sync({toePlates:100,fingerPlateEdge:4}),undefined)
  assert.equal(controlsFor(enabled,'left','shape'),null)
  assert.equal(controlsFor(enabled,'left','plates'),null)
  assert.deepEqual(features.array,before)
  const half=sync({...enabled,left:{fingerPlates:0}})
  assert.equal(half.length,5)
  assert.ok(half.every(p=>p.userData.fingerJoint.endsWith('_r')))
  for(const {mask,side} of fingerBeds(body))
    for(const i of mask)assert.equal(features.getW(i),side==='left'?before[4*i+3]:0)
  assert.equal(features.array.at(-1),before.at(-1))
  assert.equal(sync(enabled,{shade:'wire'}),undefined)
  assert.deepEqual(features.array,before)
  delete body.nailBeds
  assert.equal(sync(enabled),undefined)
  assert.equal(mesh.children.length,0)
})

test('overhang is measured from the pad in millimetres and stays rigid through a pose',()=>{
  const {body,mesh,rest,features}=fixture()
  const before=features.array.slice()
  const api=createFingerNails({body,mesh,rest,digits:{...enabled,indexNailEdge:1}})
  const plates=api.group.children
  assert.equal(plates.length,10)
  const original=plates.map(p=>p.matrix.clone())
  for(const [i,p] of plates.entries()){
    const {id,indices}=fingerBeds(body)[i]
    const growth=new T.Vector3().setFromMatrixColumn(p.matrix,1)
    const v=new T.Vector3()
    const extent=Math.max(...indices.map(k=>v.fromArray(rest,3*k).dot(growth)))
    let tip=-Infinity
    for(let j=0;j<xyz(p).length;j+=3)
      tip=Math.max(tip,v.fromArray(xyz(p),j).applyMatrix4(p.matrix).dot(growth))
    assert.ok(Math.abs(1000*(tip-extent)-(id==='index'?6:5))<.002,p.name)
  }
  const transform=new T.Matrix4().makeRotationFromEuler(new T.Euler(.38,-.7,.35)).setPosition(-.03,.1,.14)
  const posed=rest.slice()
  new T.BufferAttribute(posed,3).applyMatrix4(transform)
  api.update(posed)
  for(const [i,p] of plates.entries()){
    const expected=original[i].premultiply(transform)
    assert.ok(p.matrix.elements.every((v,j)=>Math.abs(v-expected.elements[j])<2e-5),p.name)
    assert.ok(Math.abs(p.matrix.determinant()-1)<1e-10)
  }
  api.dispose()
  assert.deepEqual(features.array,before)
})

function checkShell(g){
  for(const name of ['position','normal','color','uv'])assert.ok(g.attributes[name].array.every(Number.isFinite),name)
  assert.equal(g.groups.reduce((n,group)=>n+group.count,0),g.index.count)
  const edges=new Set(),V=g.attributes.position.count
  const vertices=Array.from({length:V},(_,i)=>new T.Vector3().fromBufferAttribute(g.attributes.position,i))
  const tri=new T.Triangle()
  let volume=0
  for(let i=0;i<g.index.count;i+=3){
    const a=g.index.getX(i),b=g.index.getX(i+1),c=g.index.getX(i+2)
    tri.set(vertices[a],vertices[b],vertices[c])
    assert.ok(tri.getArea()>1e-12,'collapsed face')
    volume+=tri.a.dot(tri.b.cross(tri.c))
    for(const edge of [a*V+b,b*V+c,c*V+a]){
      assert.ok(!edges.has(edge),'duplicate directed edge')
      edges.add(edge)
    }
  }
  for(const e of edges)assert.ok(edges.has((e%V)*V+Math.floor(e/V)),'open edge')
  assert.equal(V-edges.size/2+g.index.count/3,2)
  assert.ok(volume>0,'outward winding')
}

test('a rounded tip, narrow extension and cuticle form one closed shell across control limits',()=>{
  const {sync,mesh}=fixture(['index'])
  const limits=digitControls.filter(c=>c.fingerPlate&&c.id!=='fingerPlates')
  for(const opt of [{},...['min','max'].map(k=>Object.fromEntries(limits.map(c=>[c.id,c[k]])))]){
    const plates=sync({...enabled,...opt})
    for(const p of plates)checkShell(p.geometry)
  }
  disposeFingerNails(mesh)
})

const reachOf=p=>Math.max(...Array.from({length:p.geometry.attributes.position.count},
  (_,i)=>1000*p.geometry.attributes.position.getY(i)))

test('a negative shared length trims every nail short of the fingertip',()=>{
  const {sync,mesh}=fixture()
  const whole=sync({...enabled,fingerPlateEdge:0}).map(reachOf)
  const trimmed=sync({...enabled,fingerPlateEdge:-3})
  assert.equal(trimmed.length,10)
  for(const [i,p] of trimmed.entries()){
    checkShell(p.geometry)
    assert.ok(Math.abs(whole[i]-reachOf(p)-3)<.05,`${p.name} ends ${whole[i]-reachOf(p)} mm short`)
  }
  disposeFingerNails(mesh)
})

test('a trimmed edge lies close over the pad with its own pale margin',()=>{
  const pads=[
    [14,4,(x,y)=>y>14||Math.abs(x)>6?-Infinity:-1.5*(x/4)**2-.75*(y/14-.4)**2],
    [17,5,(x,y)=>y>17.3-.12*x*x?-Infinity:-.058*x*x-.012*(y-8.5)**2]
  ]
  for(const [tip,radius,surface] of pads)for(const id of fingers)for(const side of ['left','right']){
    const c=controlsFor({...enabled,fingerPlateEdge:-3},side,'fingerPlates')
    const bed={surface,local:(x,y)=>[x,y],tip,radius}
    const {geo,channels,thick}=fingerPlate({id,sign:side==='left'?1:-1},bed,c)
    const {position:p,normal}=geo.attributes
    let end=-Infinity,samples=0,pale=0
    for(let i=0;i<p.count;i++)end=Math.max(end,1000*p.getY(i))
    for(let i=0;i<p.count;i++){
      const x=1000*p.getX(i),y=1000*p.getY(i)
      if(y<end-1.5||normal.getZ(i)<.7||!Number.isFinite(surface(x,y)))continue
      const above=1000*p.getZ(i)-surface(x,y)
      assert.ok(above>.2&&above<thick+.5,`${side} ${id} stands ${above} mm above the pad`)
      pale=Math.max(pale,channels[4*i])
      samples++
    }
    assert.ok(samples>20)
    assert.ok(pale>.2)
    geo.dispose()
  }
})

test('saved projects without a shared trim ignore a negative finger adjustment',()=>{
  const {sync,mesh}=fixture()
  const adjust=Object.fromEntries(fingers.map(id=>[id+'NailEdge',-4]))
  const plain=sync({...enabled,fingerPlateEdge:0}).map(p=>xyz(p).slice())
  for(const [i,p] of sync({...enabled,fingerPlateEdge:0,...adjust}).entries())
    assert.ok(!differs(xyz(p),plain[i]),p.name)
  disposeFingerNails(mesh)
})

test('a negative adjustment cannot snap a nail shorter when the shared edge crosses zero',()=>{
  const {sync,mesh}=fixture(['thumb'])
  const reach=edge=>reachOf(sync({...enabled,fingerPlateEdge:edge,thumbNailEdge:-4})[0])
  const flush=reach(0),start=reach(-.1)
  assert.ok(flush>start&&flush-start<.31,`first step trimmed ${flush-start} mm`)
  assert.ok(reach(-2)<start)
  disposeFingerNails(mesh)
})

test('trimming starts gradually below a flush edge',()=>{
  const {sync,mesh}=fixture()
  const flush=sync({...enabled,fingerPlateEdge:0}).map(p=>xyz(p).slice())
  for(const [i,p] of sync({...enabled,fingerPlateEdge:-.1}).entries()){
    const a=xyz(p)
    assert.ok(differs(a,flush[i]),p.name)
    assert.ok(a.every((v,j)=>Math.abs(v-flush[i][j])<.0002),p.name)
  }
  disposeFingerNails(mesh)
})

test('plate width follows each fitted bed without moving the finger or steering either pole',()=>{
  const {sync,mesh,rest}=fixture(['pinky'])
  const original=rest.slice()
  const [base,other]=sync(enabled)
  const baseline=xyz(base).slice(),opposite=xyz(other).slice()
  const frame=base.matrix.clone()
  // The fitted centerline need not coincide with the mesh's local Y.
  let tip=0
  for(let k=3;k<baseline.length;k+=3)if(baseline[k+1]>baseline[tip+1])tip=k
  const dx=baseline[tip]-baseline[0],dy=baseline[tip+1]-baseline[1]
  const span=Math.hypot(dx,dy)
  assert.ok(span>.001)
  const lateral=(p,k)=>((p[k]-baseline[0])*dy-(p[k+1]-baseline[1])*dx)/span
  const controls=digitControls.find(v=>v.id==='pinkyNailShoulder')
  for(const adjustment of [controls.min,controls.max]){
    const digits={...enabled,left:{pinkyNailShoulder:adjustment}}
    assert.equal(controlsFor(digits,'left','shape'),null)
    const [local,mirror]=sync(digits)
    checkShell(local.geometry)
    assert.deepEqual(rest,original)
    assert.deepEqual(xyz(mirror),opposite)
    assert.deepEqual(local.matrix,frame)
    const a=xyz(local)
    for(let k=0;k<a.length;k+=3){
      const forward=((a[k]-baseline[k])*dx+(a[k+1]-baseline[k+1])*dy)/span
      assert.ok(Math.abs(forward)<1e-8)
      assert.ok(Math.abs(lateral(a,k)-lateral(baseline,k)*(1+.01*adjustment))<1e-8)
    }
  }
  disposeFingerNails(mesh)
})

test('cuticle reach moves the proximal arc in millimetres without steering a tilted free edge',()=>{
  const {sync,mesh}=fixture(['ring'])
  function profile(reach){
    const [p,other]=sync({...enabled,ringNailTilt:9,left:{ringNailRoot:reach}})
    const v=p.geometry.attributes.position
    let root=0,tip=0
    for(let i=1;i<v.count;i++){
      if(v.getY(i)<v.getY(root))root=i
      if(v.getY(i)>v.getY(tip))tip=i
    }
    return {root:v.getY(root)*1000,tip:new T.Vector3().fromBufferAttribute(v,tip),other:xyz(other)}
  }
  const initial=profile(0)
  for(const reach of [-2,2.8,3.2]){
    const changed=profile(reach)
    assert.ok(Math.abs(initial.root-changed.root-reach)<.002)
    assert.ok(changed.tip.distanceTo(initial.tip)<1e-6)
    assert.ok(!differs(initial.other,changed.other))
  }
  disposeFingerNails(mesh)
})

test('the fitted sidewalls set the growth axis even on an oblique, rotated fingertip',()=>{
  const {body,mesh,rest}=fixture(['index'])
  const fitted=rest.slice(),rotation=new T.Quaternion().setFromEuler(new T.Euler(.41,.16,-.57))
  const restRotations=[...rotation.toArray(),...rotation.toArray()]
  const [start,,offset]=beds.index_03
  const slope=.061
  for(const {sign,indices} of fingerBeds(body))for(const i of indices){
    const t=1000*(sign*fitted[3*i]-.2)-start
    fitted[3*i+2]+=.001*(.72-slope*t)
  }
  new T.BufferAttribute(fitted,3).applyMatrix4(new T.Matrix4().makeRotationFromQuaternion(rotation))
  for(const tilt of [-12,0,12]){
    const digits={...enabled,indexNailTilt:tilt,indexNailRoot:1.3,fingerPlateEdge:15}
    const api=createFingerNails({body,mesh,rest:fitted,restRotations,digits})
    assert.equal(api.changed(fitted,restRotations.slice()),false)
    assert.equal(api.changed(fitted,body.jointRotation),true)
    for(const p of api.group.children){
      const sign=p.userData.fingerJoint.endsWith('_l')?1:-1
      const pos=p.geometry.attributes.position
      const v=new T.Vector3(),inverse=rotation.clone().invert()
      let tip=-Infinity,drift=Infinity
      for(let i=0;i<pos.count;i++){
        v.fromBufferAttribute(pos,i).applyMatrix4(p.matrix).applyQuaternion(inverse)
        const t=1000*(sign*v.x-.2)-start
        if(t>tip){
          tip=t
          drift=1000*v.z-(sign*offset+.72-slope*t)
        }
      }
      assert.ok(tip>27)
      assert.ok(Math.abs(drift)<.08,`${p.name} drifts ${drift} mm at ${tilt}°`)
    }
    api.dispose()
  }
})

test('side-to-side tilt and lengthwise curvature never steer the tip across a straight finger',()=>{
  const {sync,mesh}=fixture()
  for(const amount of [-1,1]){
    const tilt=Object.fromEntries(fingers.map(id=>[id+'NailTilt',12*amount]))
    const options={...enabled,...tilt,fingerPlateCurve:amount*70,fingerPlateEdge:15,fingerPlateTaper:90}
    for(const p of sync(options)){
      const pos=p.geometry.attributes.position
      let base=0,tip=0
      for(let i=1;i<pos.count;i++){
        if(pos.getY(i)<pos.getY(base))base=i
        if(pos.getY(i)>pos.getY(tip))tip=i
      }
      assert.ok(Math.abs(pos.getX(tip)-pos.getX(base))<.00001,p.name)
    }
  }
  disposeFingerNails(mesh)
})

test('pale margin follows separation from the pad, including a narrow asymmetrical support',()=>{
  const c=controlsFor(enabled,'left','fingerPlates')
  const build=(release,reach)=>{
    const surface=(x,y)=>x>reach||x<-reach-.1||y>release?-Infinity:-.052*x*x
    return fingerPlate({id:'index',sign:1},{surface,local:(x,y)=>[x,y],tip:14,radius:5},c)
  }
  const early=build(11,7),late=build(14,7),narrow=build(12,2.4)
  checkShell(narrow.geo)
  const p=early.geo.attributes.position
  let checked=0
  for(let i=0;i<p.count;i++){
    if(Math.abs(p.getX(i))>.00015||p.getY(i)<.0115||p.getY(i)>.013)continue
    assert.ok(early.channels[4*i]>late.channels[4*i]+.3)
    checked++
  }
  assert.ok(checked>0)
  for(const p of [early,late,narrow])p.geo.dispose()
})

test('the curved pad stays under the enamel between vertices at the free margin',()=>{
  const c=controlsFor({...enabled,fingerPlateEdge:7,fingerPlateTaper:28,
    fingerPlateCurve:45,fingerPlateArch:10},'right','fingerPlates')
  const surface=(x,y)=>y>17.3-.12*x*x?-Infinity:-.058*x*x-.003*(y-8.7)**2
  const {geo}=fingerPlate({id:'ring',sign:-1},{surface,local:(x,y)=>[x,y],tip:17.3,radius:5},c)
  const {position:p,normal}=geo.attributes
  let samples=0
  for(let i=0;i<geo.index.count;i+=3)for(let k=0;k<3;k++){
    const a=geo.index.getX(i+k),b=geo.index.getX(i+(k+1)%3)
    if(normal.getZ(a)<.5||normal.getZ(b)<.5)continue
    const x=500*(p.getX(a)+p.getX(b)),y=500*(p.getY(a)+p.getY(b))
    if(y<13||!Number.isFinite(surface(x,y)))continue
    assert.ok(500*(p.getZ(a)+p.getZ(b))>surface(x,y))
    samples++
  }
  assert.ok(samples>100)
  geo.dispose()
})

test('free edge adjustments leave the living bed and opaque polish unchanged',()=>{
  const {sync,mesh}=fixture(['index'])
  const [p]=sync(enabled)
  const before=color(p).slice()
  const [cool]=sync({...enabled,fingerPlateCool:80,fingerPlateSheer:30})
  assert.equal(cool,p)
  assert.deepEqual(color(p).slice(0,3),before.slice(0,3))
  assert.ok(differs(before,color(p)))
  const paint={...enabled,fingerPlateTint:100,fingerPlateRed:200}
  const polished=color(sync(paint)[0]).slice()
  assert.ok(!differs(polished,color(sync({...paint,fingerPlateCool:85,fingerPlateSheer:91})[0])))
  disposeFingerNails(mesh)
})

test('each independent plate control has a visible effect on its own side',()=>{
  const {sync,mesh}=fixture()
  const settings={...enabled,fingerPlateTint:35,fingerPlateRed:199,fingerPlateGreen:140,fingerPlateBlue:138}
  const snapshot=p=>[xyz(p).slice(),color(p).slice(),p.material[0].clearcoatRoughness]
  const first=sync(settings).map(snapshot)
  const changed=(p,i)=>differs(xyz(p),first[i][0])||differs(color(p),first[i][1])||
    p.material[0].clearcoatRoughness!==first[i][2]
  for(const c of digitControls.filter(c=>c.fingerPlate&&c.id!=='fingerPlates')){
    assert.equal(c.area,'Hands')
    const plates=sync({...settings,left:{[c.id]:c.max}})
    for(const [i,p] of plates.entries()){
      const expected=i<5&&(c.id.startsWith('fingerPlate')||c.id.startsWith(fingers[i]+'Nail'))
      assert.equal(changed(p,i),expected,c.id+' / '+p.name)
    }
  }
  disposeFingerNails(mesh)
})

test('polish, living folds and creator settings repaint in place, geometry and textures release once',()=>{
  const {sync,mesh,rest}=fixture(['index'])
  const [left,right]=sync(enabled,{nailColor:'#d67b80'})
  const prior=color(left).slice(),other=color(right).slice()
  const sheen=left.material[0].normalMap
  assert.equal(sheen,right.material[0].normalMap)
  let freed=0
  sheen.addEventListener('dispose',()=>freed++)
  const look={nailColor:'#d67b80',handDetail:{left:{cool:61,cuticleWarmth:92}}}
  assert.equal(sync(enabled,look)[0],left)
  assert.ok(differs(color(left),prior))
  assert.ok(!differs(color(right),other))
  const painted=sync({...enabled,left:{fingerPlateTint:100,fingerPlateBlue:255}},look)
  assert.equal(painted[0],left)
  assert.deepEqual([...color(left).slice(0,3)],[0,0,1])
  assert.ok(!differs(color(right),other))
  const creator={skinSource:'creator',creatorSkin:{Skin:{
    FingernailTintColor:[.25,.125,.375],FingernailTintIntensity:1,FingernailRoughness:.23,FingernailMetallic:.18
  }}}
  assert.equal(sync(enabled,creator)[0],left)
  assert.deepEqual([...color(left).slice(0,3)],[.25,.125,.375])
  assert.equal(left.material[0].metalness,.18)
  assert.equal(left.material[0].roughness,.23)
  assert.equal(sync(enabled,creator,rest,rest.slice())[0],left)
  const changed=rest.slice()
  changed[0]+=.0001
  assert.notEqual(sync(enabled,creator,changed,changed)[0],left)
  assert.equal(freed,1)
  const clay=sync(enabled,{clothing:false,shade:'clay'})
  assert.equal(clay[0].material[0],mesh.material)
  disposeFingerNails(mesh)
  disposeFingerNails(mesh)
  assert.equal(freed,1)
  assert.equal(mesh.children.length,0)
})

test('an enamel film keeps its own pigment and coverage when a catchlight comes and goes',()=>{
  const {mesh,sync}=fixture(['index'])
  const settings={...enabled,fingerPlateSheer:60,fingerPlateCool:58}
  const [a,b]=sync({...settings,right:{fingerPlateTint:100}})
  const [enamel]=a.material
  assert.equal(enamel.transparent,true)
  assert.equal(b.material[0].transparent,false)
  const gap=a.geometry.getAttribute('nailGap')
  assert.equal(gap.count,a.geometry.getAttribute('position').count)
  assert.ok(gap.array.every(Number.isFinite))
  assert.ok(gap.getX(0)<0&&gap.array.some((n,i)=>i%4===0&&n>0))
  const compile=()=>{
    const {vertexShader,fragmentShader}=T.ShaderLib.physical
    const shader={vertexShader,fragmentShader,uniforms:{}}
    enamel.onBeforeCompile(shader)
    return shader
  }
  const before=compile()
  assert.ok(before.uniforms.nailClarity.value>0)
  assert.equal(before.uniforms.skinDisc.value.w,0)
  const cards=before.uniforms.polishCards
  assert.equal(cards.value[0].w,0)
  const version=enamel.version
  assert.match(before.vertexShader,/vNailGap=nailGap/)
  assert.match(before.fragmentShader,/throughLight/)
  assert.equal(sync(settings,{polishPower:85})[0],a)
  const after=compile()
  assert.equal(after.uniforms.polishCards,cards)
  const power=cards.value[0].w
  assert.ok(power>0)
  sync(settings,{polishPower:0})
  assert.equal(cards.value[0].w,0)
  sync(settings,{polishPower:170})
  assert.equal(cards.value[0].w,power*2)
  assert.equal(enamel.version,version)
  assert.equal(after.uniforms.nailClarity,before.uniforms.nailClarity)
  assert.equal(sync({...settings,fingerPlateTint:100})[0],a)
  assert.equal(before.uniforms.nailClarity.value,0)
  assert.equal(enamel.transparent,false)
  assert.equal(compile().uniforms.polishCards.value[0].w,0)
  disposeFingerNails(mesh)
})

test('the skin return uses the opposing palm and follows rigid poses in plate space',()=>{
  const {body,mesh,rest}=fixture(['index'])
  body.jointNames.push('hand_r','middle_01_r','index_01_r','pinky_01_r')
  const joints=new Float32Array(body.jointNames.length*3)
  joints.set([.14,.75,0,.2,.75,0,.2,.75,-.03,.2,.75,.03],joints.length-12)
  const api=createFingerNails({body,mesh,rest,digits:enabled})
  api.update(rest,joints)
  const read=(p)=>{
    const {vertexShader,fragmentShader}=T.ShaderLib.physical
    const shader={vertexShader,fragmentShader,uniforms:{}}
    p.material[0].onBeforeCompile(shader)
    return shader.uniforms.skinDisc.value
  }
  const [left,right]=api.group.children.map(read)
  assert.ok(Math.abs(.042-left.w)<1e-6)
  assert.equal(right.w,0)
  const first=left.clone()
  const translate=array=>array.map((v,i)=>v+[.1,-.05,.013][i%3])
  api.update(translate(rest),translate(joints))
  assert.ok(left.clone().sub(first).length()<1e-5)
  api.update(rest)
  assert.equal(left.w,0)
  disposeFingerNails(mesh)
})

test('the living fold uses a shared relief map and keeps its optical weights attached through repaint',()=>{
  const {mesh,sync}=fixture(['thumb','index'])
  const [thumb,index]=sync(enabled)
  const [enamel,fold]=thumb.material
  const geo=thumb.geometry,weights=geo.getAttribute('nailFold')
  assert.equal(weights.count,geo.getAttribute('position').count)
  assert.equal(weights.itemSize,2)
  assert.equal(weights.normalized,true)
  assert.ok(weights.array instanceof Uint8Array)
  assert.equal(weights.getX(0),0)
  assert.equal(weights.getY(0),0)
  assert.ok(weights.array.some((q,i)=>!(i%2)&&q>0&&q<255))
  assert.ok(weights.array.some((q,i)=>i%2&&q===255))
  assert.equal(fold,index.material[1])
  assert.equal(fold.transparent,true)
  assert.equal(fold.depthWrite,true)
  const compile=(material,kind)=>{
    const {vertexShader,fragmentShader}=T.ShaderLib[kind]
    const shader={uniforms:{},vertexShader,fragmentShader}
    material.onBeforeCompile(shader)
    return shader
  }
  const skin=compile(fold,'standard'),plate=compile(enamel,'physical')
  for(const shader of [skin,plate]){
    assert.match(shader.vertexShader,/attribute vec2 nailFold/)
    assert.match(shader.vertexShader,/vFold=vec4/)
    assert.match(shader.fragmentShader,/cuticleDirect/)
    assert.match(shader.fragmentShader,/handBlood/)
  }
  assert.equal(skin.uniforms.foldGrain.value,enamel.roughnessMap)
  assert.equal(plate.uniforms.foldGrain,undefined)
  assert.ok(plate.fragmentShader.indexOf('void plateDirect')<plate.fragmentShader.indexOf('void cuticleDirect'))
  const before=weights.array.slice(),positions=xyz(thumb).slice(),normals=geo.attributes.normal.array.slice()
  assert.equal(sync({...enabled,fingerPlateTint:100},{handDetail:{left:{cuticleWarmth:100}}})[0],thumb)
  assert.equal(enamel.transparent,false)
  assert.equal(fold.transparent,true)
  assert.deepEqual(weights.array,before)
  assert.deepEqual(xyz(thumb),positions)
  assert.deepEqual(geo.attributes.normal.array,normals)
  disposeFingerNails(mesh)
})
