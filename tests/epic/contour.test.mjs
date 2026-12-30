import test from 'node:test'
import assert from 'node:assert/strict'
import {project} from '../../src/app/models.js'
import {bundle,normalizeProject,readProject} from '../../src/app/storage.js'
import {shapeProportions} from '../../src/epic/proportions.js'
import {ageBody} from '../../src/character/age.js'
import {activeDetail} from '../../src/epic/breasts.js'
import {normals,topology} from '../../src/math/mesh.js'
import {checkContour,contourControls,contourField,contourGroups,contourProfiles,shapeContour} from '../../src/epic/contour.js'

// Two 250 mm segments per arm. The forearm turns towards the camera,
// so displacing its depth must move all three coordinates.
const skeleton={
  root:[0,1,.02],spine_05:[0,1.22,.02],neck_02:[0,1.48,.02],head:[0,1.56,.02],
  upperarm_l:[.20,1.36,0],lowerarm_l:[.35,1.16,0],hand_l:[.47,1,.15],index_l:[.494,.968,.18],
  thigh_l:[.10,.93,.02],calf_l:[.10,.50,.02],foot_l:[.10,.08,.02]
}
const mirror=([x,y,z])=>[-x,y,z]
for(const [key,p] of Object.entries(skeleton))if(key.endsWith('_l'))skeleton[key.slice(0,-1)+'r']=mirror(p)
const names=Object.keys(skeleton)
const waist=.844+(1.48-.844)*7/17
const add=(p,d,k=1)=>p.map((x,i)=>x+d[i]*k)
function close(a,b,tol=2e-7){
  assert.equal(a.length,b.length)
  for(let i=0;i<a.length;i++)assert.ok(Math.abs(a[i]-b[i])<tol,a[i]+' differs from '+b[i]+' at '+i)
}

function rig(points=[[.11,waist,.12],[-.11,waist,.12],[0,waist+.08,.14]],indices=[0,2,1]){
  const positions=new Float32Array(points.flat()),triangles=Uint32Array.from(indices)
  const data={jointNames:names,anchor:positions.slice(),triangles,topology:topology(points.length,triangles),
    contours:[{type:'Length'},{type:'Semantic',weights:[.5]}]}
  const samples=[[[0,0,0,1,0,0],[1,1,1,1,0,0]]]
  const rest={positions,joints:new Float32Array(Object.values(skeleton).flat()),samples,raw:[6],
    normals:normals(positions,triangles),values:[22,3],stature:1.7}
  return {data,rest}
}

function field(settings){
  const {data,rest}=rig()
  const warp=contourField(data,rest,settings)
  return (p,anchor=p)=>{
    const q=p.slice()
    warp(q,0,anchor)
    return q
  }
}

test('every contour is editable once, has a bounded default and validates at both limits',()=>{
  const ids=new Set(contourControls.map(c=>c.id))
  assert.equal(ids.size,contourControls.length)
  assert.deepEqual(Object.values(contourGroups).flat(),contourControls)
  for(const [group,items] of Object.entries(contourGroups)){
    assert.equal(new Set(items.map(c=>c.label)).size,items.length)
    for(const c of items){
      assert.equal(c.group,group)
      assert.equal(c.default,0)
      assert.ok(c.min<=0&&c.max>0)
      assert.equal(c.step,c.id==='backBlend'?1:.01)
      assert.equal(c.unit,c.id==='backBlend'?'%':'mm')
      for(const n of [c.min,0,c.max])checkContour({[c.id]:n})
      for(const n of [c.min-c.step,c.max+c.step])
        assert.throws(()=>checkContour({[c.id]:n}),/Invalid contour control/)
    }
  }
  for(const line of contourProfiles){
    assert.ok(line.length>2)
    assert.ok(line.every(c=>c.axis===line[0].axis&&ids.has(c.id)))
  }
  for(const bad of [null,undefined,[],1,'x',{bogus:1},{constructor:0},{rearArm:NaN},
    {Torsofront7:'5'},{rise:Infinity},{slope:null},{backBlend:-1}])
    assert.throws(()=>checkContour(bad),/Invalid contour/)
})

test('missing and zero edits preserve the rest object and leave every point unchanged',()=>{
  const {data,rest}=rig()
  const zero=Object.fromEntries(contourControls.map(c=>[c.id,0]))
  checkContour({})
  for(const settings of [undefined,null,{},zero])assert.equal(shapeContour(data,rest,settings),rest)
  const warp=field(zero)
  for(const p of Object.values(skeleton))assert.deepEqual(warp(p),p)
})

test('waist and knee profiles have separate mirrored edges and independent anterior and posterior radii',()=>{
  const warp=field({Torsooutside7:5,Torsofront7:8,Torsoback7:3,
    Legoutside8:7,Leginside8:4,Legfront8:6,Legback8:2})
  const points=[
    [[.11,waist,.12],[.115,waist,.128]],
    [[.11,waist,-.10],[.115,waist,-.103]],
    [[.145,.50,.10],[.152,.50,.106]],
    [[.055,.50,-.06],[.051,.50,-.062]]
  ]
  for(const [p,q] of points){
    close(warp(p),q)
    close(warp(mirror(p)),mirror(q))
  }
  const narrow=field({Torsooutside7:-5,Torsofront7:-8})
  close(narrow([.11,waist,.12]),[.105,waist,.112])
  close(narrow([.11,waist,-.10]),[.105,waist,-.10])
})

test('a local station tapers continuously into its neighbours',()=>{
  const warp=field({Torsooutside7:8})
  const width=t=>warp([.11,waist+t*(1.48-.844)/17,0])[0]
  close([-2,-1,-.5,0,.5,1,2].map(width),[.11,.11,.1145,.118,.1145,.11,.11])
  for(const t of [-1,0,1]){
    const d=1e-4
    const left=(width(t)-width(t-d))/d,right=(width(t+d)-width(t))/d
    assert.ok(Math.abs(left-right)<5e-6)
  }
})

test('arm depth follows the bent forearm normal, while unequal edges offset its centre',()=>{
  const center=[.422,1.064,.09],edge=[.8,.6,0],depth=[-.36,.48,.8]
  const edges=field({Armoutside8:6,Arminside8:4}),radius=field({Armdepth8:5})
  for(const [warp,axis,distance] of [[edges,edge,.036],[edges,edge,-.034],[radius,depth,.035],[radius,depth,-.035]]){
    const p=add(center,axis,Math.sign(distance)*.03),q=add(center,axis,distance)
    close(warp(p),q)
    close(warp(mirror(p)),mirror(q))
  }
  close(edges(center),add(center,edge,.001))
  close(radius(center),center)
  close(field({Armoutside8:6,Arminside8:6})(center),center)
})

test('arm length moves distal joints and skin together without scaling the hand',()=>{
  const points=['lowerarm_l','hand_l','index_l'].map(k=>skeleton[k])
  const {data,rest}=rig([...points,...points.map(mirror)],[])
  const shaped=shapeContour(data,rest,{upperArmLength:10,forearmLength:15})
  const result=name=>Array.from(shaped.joints.slice(3*names.indexOf(name),3*names.indexOf(name)+3))
  for(const side of ['l','r']){
    const sign=side==='l'?1:-1
    const arm=[.006*sign,-.008,0],fore=[.0072*sign,-.0096,.009]
    close(result('upperarm_'+side),skeleton['upperarm_'+side])
    for(const [i,bone] of ['lowerarm','hand','index'].entries()){
      const id=bone+'_'+side,offset=3*(i+(side==='l'?0:3))
      close(result(id),add(skeleton[id],i===0?arm:add(arm,fore)))
      close(shaped.positions.slice(offset,offset+3),result(id))
    }
  }
  for(const key of ['root','spine_05','neck_02','head','thigh_l','foot_r'])close(result(key),skeleton[key])
})

test('material anchors separate nearby arm and torso points, and rear fullness stays local',()=>{
  const p=[.20,waist,.12],rib=[.13,waist,.12],arm=[.35,waist,.12]
  const torso=field({Torsooutside7:10,Torsofront7:8})
  close(torso(p,rib),[.21,waist,.128])
  close(torso(p,arm),p)
  const arms=field({upperArmLength:15,Armdepth3:5,Armoutside3:6})
  close(arms(p,rib),p)
  assert.notDeepEqual(arms(p,arm),p)
  const rear=field({rearArm:6})
  const back=[.225,1.23,-.09],expected=[.219,1.23,-.093]
  close(rear(back),expected)
  close(rear(mirror(back)),mirror(expected))
  for(const q of [[.225,1.23,.09],[.11,1.23,-.09],[.39,1.23,-.09],[.225,1.04,-.09]])close(rear(q),q)
})

test('collar, shoulder cap and inseam remain separate and edits preserve head and sole support',()=>{
  const warp=field({slope:5,cap:-7,rise:10})
  close(warp([.09,1.40,0]),[.09,1.405,0])
  close(warp([.245,1.40,0]),[.245,1.393,0])
  close(warp([0,.844,0]),[0,.854,0])
  for(const key of ['neck_02','lowerarm_l','thigh_l','thigh_r'])close(warp(skeleton[key]),skeleton[key])
  const settings=Object.fromEntries(contourControls.map(c=>[c.id,c.max]))
  const points=[[.10,0,-.06],[.10,0,.16],[.12,.08,.03],[.08,.114,.01],[.04,1.60,.09],[0,1.70,0]]
  const {data,rest}=rig([...points,...points.map(mirror)],[])
  const result=shapeContour(data,rest,settings)
  assert.deepEqual(result.positions,rest.positions)
  assert.equal(result.stature,rest.stature)
  assert.ok(result.joints.every(Number.isFinite))
})

test('shapeContour recomputes normals and centimetre tapes without mutating its source',()=>{
  const {data,rest}=rig(),before=structuredClone(rest)
  const next=shapeContour(data,rest,{Torsooutside7:5,Torsofront7:8})
  assert.deepEqual(rest,before)
  assert.notEqual(next.positions,rest.positions)
  assert.notEqual(next.joints,rest.joints)
  assert.equal(next.samples,rest.samples)
  close(next.values,[23,3],1e-5)
  assert.notDeepEqual(next.normals,rest.normals)
  for(let i=0;i<next.normals.length;i+=3){
    const [x,y,z]=next.normals.subarray(i,i+3)
    close([Math.hypot(x,y,z)],[1])
    assert.ok(z>0)
  }
})

test('back smoothing relaxes a rear peak while protecting the central chest and joints',()=>{
  const patch=[[.04,1.38,-.114],[.01,1.38,-.08],[.04,1.35,-.08],[.07,1.38,-.08],[.04,1.41,-.08]]
  const fan=[0,1,2,0,2,3,0,3,4,0,4,1]
  const {data,rest}=rig([...patch,...patch.map(([x,y,z])=>[x,y,-z])],[...fan,...fan.map(i=>i+5)])
  const next=shapeContour(data,rest,{backBlend:100})
  assert.ok(next.positions[2]>rest.positions[2]+.002)
  assert.deepEqual(next.positions.slice(15),rest.positions.slice(15))
  assert.deepEqual(next.joints,rest.joints)
})

test('local contours survive project reload independently of the legacy Reference contour slider',async()=>{
  const localContours={Torsooutside7:1.05,Armdepth8:-.12,rearArm:4,backBlend:87}
  for(const contour of [0,35]){
    const original=project('asian')
    original.custom=false
    original.detail={contour}
    const legacy=normalizeProject(structuredClone(original))
    assert.equal(legacy.detail.contour,contour)
    assert.equal(legacy.detail.localContours,undefined)
    original.detail.localContours=localContours
    const restored=await readProject(await bundle(original))
    assert.equal(restored.detail.contour,contour)
    for(const renderStyle of ['anime','realistic']){
      restored.look.renderStyle=renderStyle
      restored.custom=false
      assert.equal(activeDetail(restored).contour,undefined)
      assert.deepEqual(activeDetail(restored).localContours,localContours)
      restored.custom=true
      assert.equal(activeDetail(restored).contour,contour)
      assert.deepEqual(activeDetail(restored).localContours,localContours)
    }
    delete restored.detail.localContours
    assert.equal(activeDetail(restored).contour,contour)
  }
})

test('invalid local profile data is rejected before a project reaches the rig',()=>{
  for(const localContours of [[],35,{unknown:1},{Armdepth8:12},{backBlend:-1},{rise:'2'}]){
    const state=project('asian')
    state.detail.localContours=localContours
    assert.throws(()=>normalizeProject(state),/invalid contour/i)
  }
})

test('an inward profile cannot cross the midline, reverse point order or retreat as its setting increases',()=>{
  // Include a cubic overshoot half way between two saturated stations.
  const high=.5+6/7*(.844-.5),between=.5+5.5/7*(.844-.5)
  for(const size of [.75,1,1.15]){
    const {data,rest}=rig()
    rest.joints=rest.joints.map(x=>x*size)
    for(const [level,limit,settings] of [
      [high,12,d=>({Leginside14:d})],
      [between,12,d=>({Leginside12:-d,Leginside13:d,Leginside14:d,Leginside15:-d})],
      [waist,16,d=>({Torsooutside7:-d})]
    ]){
      const previous=[]
      for(let d=0;d<=limit;d+=.5){
        const values=settings(d)
        checkContour(values)
        const warp=contourField(data,rest,values)
        let last=-Infinity
        for(let j=0;j<=80;j++){
          const x=j*.0005,p=[x,level*size,0],other=mirror(p)
          warp(p,0)
          warp(other,0)
          assert.ok(p[0]>=0&&p[0]>last,'overlapping points at x='+x+' with '+JSON.stringify(values))
          if(d)assert.ok(p[0]<=previous[j]+1e-10,'a larger inward edit must leave equal or less space')
          close(mirror(p),other)
          last=previous[j]=p[0]
        }
      }
    }
  }
  // Outside the narrow transition the requested displacement is exact.
  close(field({Leginside14:12})([.045,high,.02]),[.033,high,.02])
})

test('draft nested contours migrate once and explicit local controls take priority',()=>{
  const draft=project('asian')
  draft.detail.contour={slope:2.5}
  const migrated=normalizeProject(structuredClone(draft))
  assert.deepEqual(migrated.detail.localContours,{slope:2.5})
  assert.equal(migrated.detail.contour,undefined)
  assert.deepEqual(normalizeProject(migrated).detail.localContours,{slope:2.5})
  draft.detail.localContours={cap:-1}
  assert.deepEqual(normalizeProject(draft).detail.localContours,{cap:-1})
})

test('each arm matches its own bilateral fit through proportions, contours and bind joints',()=>{
  const points=[skeleton.lowerarm_l,skeleton.hand_l,skeleton.index_l,[.321,1.26,.02],[.40,1.07,.12]]
  const {data,rest}=rig([...points,...points.map(mirror)],[])
  data.jointBase=Float32Array.from(rest.joints,n=>n*100)
  const proportions={arm:12,upper:-10,lower:20,hand:10,waist:5}
  const contours={upperArmLength:11,forearmLength:-7,Armdepth8:8,Armoutside3:4}
  const other={...proportions,arm:-9,upper:0,lower:-8,hand:-12}
  const edges={...contours,upperArmLength:0,forearmLength:13,Armdepth8:-4,Armoutside3:8}
  const split=(base,side)=>({...base,...Object.fromEntries(Object.keys(base)
    .filter(k=>base[k]!==side[k]).map(k=>['left.'+k,side[k]]))})
  for(const version of [1,2]){
    const fit=(p,c)=>shapeContour(data,shapeProportions(data,rest,p,version),c)
    const left=fit(other,edges),right=fit(proportions,contours)
    const combined=fit(split(proportions,other),split(contours,edges))
    assert.notDeepEqual(left.positions,right.positions)
    for(const key of ['positions','joints']){
      assert.ok(combined[key].every(Number.isFinite))
      for(let i=0;i<rest[key].length;i+=3){
        const expected=rest[key][i]<0?right:left
        assert.deepEqual(combined[key].slice(i,i+3),expected[key].slice(i,i+3))
      }
    }
  }
})

test('independent segment lengths move only the selected bind chain and its surface',()=>{
  const points=[skeleton.lowerarm_l,skeleton.hand_l,skeleton.index_l]
  const {data,rest}=rig([...points,...points.map(mirror)],[])
  const model=shapeContour(data,rest,{'left.upperArmLength':10,'right.forearmLength':-15})
  const pos=name=>model.joints.slice(3*names.indexOf(name),3*names.indexOf(name)+3)
  close(pos('lowerarm_l'),add(points[0],[.006,-.008,0]))
  close(pos('lowerarm_r'),mirror(points[0]))
  close(pos('hand_l'),add(points[1],[.006,-.008,0]))
  close(pos('hand_r'),add(mirror(points[1]),[.0072,.0096,-.009]))
  for(const [i,name] of ['lowerarm_l','hand_l','index_l','lowerarm_r','hand_r','index_r'].entries())
    close(model.positions.slice(i*3,i*3+3),pos(name))
})

test('arm overrides round trip, age in parallel and accept only valid side fields',async()=>{
  const original=project('asian')
  const proportions={upper:15,'left.upper':0,'right.arm':5}
  const localContours={Armdepth8:4,'right.Armdepth8':0,'left.upperArmLength':-7.25}
  Object.assign(original.detail,{proportions,proportionVersion:2,localContours})
  const saved=await readProject(await bundle(original))
  assert.deepEqual(saved.detail.proportions,proportions)
  assert.deepEqual(saved.detail.localContours,localContours)
  const aged=ageBody(saved.detail,80)
  assert.equal(aged.proportions['left.upper'],-3)
  assert.equal(aged.proportions.upper,12)
  for(const bad of [{proportions:{'left.hip':2}},{proportions:{'left.left.arm':2}},
    {proportions:{'right.upper':31}},{localContours:{'right.Armdepth11':1}},
    {localContours:{'left.forearmLength':21}},{localContours:{'left.rise':2}}]){
    const malformed=structuredClone(original)
    Object.assign(malformed.detail,bad)
    assert.throws(()=>normalizeProject(malformed),/invalid (body proportion|contour)/i)
  }
})
