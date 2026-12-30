import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Mesh,Vector3,Matrix4,Float32BufferAttribute} from 'three'
import {bedHeight,bedTriangles,fitBedRim,clearBed,fitLivingFold} from '../../src/extremities/nail-bed.js'
import {beds,nailBeds} from '../../src/epic/digits.js'
import {toes} from '../../src/extremities/controls.js'
import {createToePlates} from '../../src/extremities/toe-plates.js'

test('rim projection follows just the selected nail in its fitted frame',()=>{
  const foot={triangles:[0,1,2, 3,4,5]},maps=[{mask:[0]},{mask:[4]}]
  bedTriangles(foot,maps)
  assert.deepEqual(maps[0].faces,[0,1,2])
  assert.deepEqual(maps[1].faces,[3,4,5])
  const x=new Vector3(0,1,0),y=new Vector3(0,0,1),z=new Vector3(1,0,0)
  const positions=[1,0,0, 1.001,.01,0, 1.002,0,.01, 2,0,0, 2,.01,0, 2,0,.01]
  const height=bedHeight(maps[0].faces,positions,new Vector3(1,0,0),x,y,z)
  assert.ok(Math.abs(height(.002,.003)-.0008)<1e-9)
  assert.equal(height(.01,.01),-Infinity)
  assert.equal(bedHeight([],positions),null)
})

test('shoulders clear high spots, settle over low ones and share a smooth free edge',()=>{
  const profile=Array.from({length:32},(_,i)=>[Math.cos(i*Math.PI/16),Math.sin(i*Math.PI/16)])
  const point=(i,r)=>({x:.005*profile[i][0]*r,y:.005*profile[i][1]*r,h:.0002,free:Math.max(0,profile[i][1])})
  const rim=fitBedRim(profile,point,(x,y)=>x>.00495?.001:x<-.003||y>.004&&x>0?-.002:0)
  assert.ok(rim[0].lift>rim[1].lift&&rim[1].lift>0)
  assert.ok(rim[16].lift<0&&rim[16].scale<1)
  for(const {lift,scale} of rim)assert.ok(lift>=-.0014&&lift<=.0006&&scale>=.80&&scale<=1)
  assert.equal(rim[6].scale,rim[10].scale)
  assert.equal(fitBedRim(profile,point,null),undefined)
})

test('bed peaks inside an enamel triangle lift the shell, outside peaks do not',()=>{
  const top=[0,0,.001, .005,0,.001, 0,.005,.001]
  const lift=points=>clearBed(top,[0,1,2],()=>0,points)
  assert.equal(lift([new Vector3(.005,.005,.002)]),0)
  assert.ok(Math.abs(lift([new Vector3(.002,.002,.00115)])-.000250)<1e-9)
  assert.equal(lift([new Vector3(.002,.002,.1)]),.001)
})

// Synthetic beds with an asymmetric shoulder and a steep drop at the tip.
function curvedBeds(){
  const body={nailBeds,anchor:[],jointNames:[],jointBase:[],jointRotation:[],offsets:[],jointIds:[],nailMask:[],triangles:[]}
  const patches=[]
  for(const sign of [1,-1])for(const id of toes){
    const joint=body.jointNames.length,name=id+'_02'
    body.jointNames.push(name+(sign===1?'_l':'_r'))
    body.jointBase.push(0,0,0)
    body.jointRotation.push(0,0,0,1)
    const [lo,hi,x,r]=beds[name],faces=[]
    for(let i=-6;i<=6;i++)for(let j=-6;j<=6;j++){
      const u=i/4,v=j/4,a=body.nailMask.length
      const h=-.7*u*u-4*Math.max(0,u-.5)**2-5*Math.max(0,v-.4)**2
      body.anchor.push(sign*(lo+(v+1)*(hi-lo)*.5)*.001,sign*h*.001,(x*sign+u*r)*.001)
      body.offsets.push(body.jointIds.length)
      body.jointIds.push(joint)
      body.nailMask.push(1)
      if(i<6&&j<6)faces.push(a,a+13,a+1,a+1,a+13,a+14)
    }
    patches.push(faces)
    body.triangles.push(...faces)
  }
  return {body,patches}
}

test('fitted side folds stay close to curved pads while an intentional free edge can extend',()=>{
  const {body,patches}=curvedBeds()
  const mesh=new Mesh(),build=digits=>createToePlates({body,mesh,rest:body.anchor,digits,enabled:true})
  const api=build({})
  const reach=plate=>{
    const {index,groups,attributes:{position}}=plate.geometry
    return Math.max(...Array.from(index.array.subarray(0,groups[0].count),i=>position.getY(i)))
  }
  for(const [i,plate] of api.group.children.entries()){
    const {index,groups,attributes:{position}}=plate.geometry
    const axis=k=>new Vector3().setFromMatrixColumn(plate.matrix,k)
    const h=bedHeight(patches[i],body.anchor,axis(3),axis(0),axis(1),axis(2))
    const folds=new Set(index.array.slice(groups[1].start))
    for(const j of folds){
      const gap=position.getZ(j)-h(position.getX(j),position.getY(j))
      assert.ok(gap<.00085,plate.name+' fold gap '+gap)
    }
  }
  const before=reach(api.group.children[1])
  const long=build({left:{indextoeNailEdge:2}})
  assert.ok(reach(long.group.children[1])-before>.0018)
  long.dispose()
})

test('a one-sided support limit recenters the plate only on the affected nail',()=>{
  const {body,patches}=curvedBeds()
  const [,,center,radius]=beds.indextoe_02
  const limit=.001*(center+.5*radius),short=[]
  // Keep the same fitted axis, but end the left index bed early on one side.
  const faces=patches[1]
  for(let i=0;i<faces.length;i+=3){
    const triangle=faces.slice(i,i+3)
    if(triangle.every(v=>body.anchor[3*v+2]<=limit))short.push(...triangle)
  }
  patches[1]=short
  body.triangles=patches.flat()
  const api=createToePlates({body,mesh:new Mesh(),rest:body.anchor,enabled:true})
  const centerX=i=>api.group.children[i].geometry.attributes.position.getX(0)
  assert.ok(centerX(1)<-.0005)
  assert.equal(centerX(6),0)
  api.dispose()
})

test('lateral and tip offsets move one plate and mirror across the feet without stretching it',()=>{
  const {body}=curvedBeds()
  for(let i=1;i<body.anchor.length;i+=3)body.anchor[i]=0
  const mesh=new Mesh()
  const build=digits=>createToePlates({body,mesh,rest:body.anchor,digits,enabled:true})
  const {children}=build({}).group
  const spare=children[0].geometry.attributes.position.array.slice()
  // A small corner skew is mirrored. Compare each plate against the
  // same foot at zero offset, preserving angular sample order.
  const originals=children.map(p=>p.geometry.attributes.position.array.slice())
  const settings={indextoeNailLateral:1.1,indextoeNailAxial:.7}
  const moved=build(settings)
  const plates=moved.group.children
  assert.deepEqual(plates[0].geometry.attributes.position.array,spare)
  for(const [i,dir] of [[1,-1],[6,1]]){
    const p=plates[i].geometry.attributes.position,base=originals[i]
    assert.ok(Math.abs(p.getX(0)-dir*.0011)<1e-8)
    assert.ok(Math.abs(p.getY(0)-.0007)<1e-8)
    // Allow 0.1 micrometre for the local rim fit on the flat grid.
    for(let k=1;k<=56;k++){
      assert.ok(Math.abs(p.getX(k)-p.getX(0)-base[3*k])<1e-7)
      assert.ok(Math.abs(p.getY(k)-p.getY(0)-base[3*k+1])<1e-7)
    }
  }
  const left=build({left:settings})
  assert.deepEqual(left.group.children[6].geometry.attributes.position.array,originals[6])
  left.dispose()
})

test('a translated plate stays supported near a steep edge',()=>{
  const {body}=curvedBeds()
  const mesh=new Mesh()
  const api=createToePlates({body,mesh,rest:body.anchor,enabled:true,
    digits:{right:{littletoeNailLateral:2,littletoeNailAxial:2}}})
  const p=api.group.children[9].geometry.attributes.position
  assert.ok(p.array.every(Number.isFinite))
  assert.ok(p.getX(0)>=0&&p.getX(0)<.002)
  assert.ok(Math.abs(p.getX(0)-p.getY(0))<1e-8)
  api.dispose()
})

test('the living rim follows the pad while the rigid plate stays put',()=>{
  // Three vertices under a fold at z=0. Apply a rigid motion first and
  // then pull just the pad down on the plate normal in its own frame.
  const points=new Float32Array([-.003,-.003,0, .003,-.003,0, 0,.003,0])
  const axis=new Matrix4(),v=(x=0,y=0,z=0)=>new Vector3(x,y,z)
  const height=bedHeight([0,1,2],points,v(),v(1),v(0,1),v(0,0,1))
  const position=new Float32BufferAttribute([0,0,.0005, 0,0,.0001, 0,0,.0002, 0,0,.00025, 0,0,.0001],3)
  const original=position.array.slice()
  const fit=fitLivingFold(height,[1,2,3,4],1,position)
  axis.makeRotationY(.8).setPosition(.34,.52,-.16)
  const pose=dz=>{
    const moved=new Float32BufferAttribute(points,3)
    for(let i=0;i<3;i++)moved.setZ(i,dz)
    fit(moved.applyMatrix4(axis).array,axis.elements)
  }
  pose(0)
  assert.deepEqual(position.array,original)
  pose(-.00054)
  assert.equal(position.getZ(0),original[2])
  for(let i=1;i<5;i++)assert.ok(Math.abs(position.getZ(i)-original[3*i+2]+.000528)<1e-7)
  const version=position.version
  pose(-.00054)
  assert.equal(position.version,version)
  pose(.0005)
  assert.deepEqual(position.array,original)
  pose(-.01)
  assert.ok(position.getZ(1)>-.0015)
  pose(0)
  assert.deepEqual(position.array,original)
})

test('independent keratin footprint edits preserve the bed and neighboring plates',()=>{
  const {body}=curvedBeds()
  const rest=body.anchor.slice(),mesh=new Mesh()
  const measure=digits=>{
    const plates=createToePlates({body,mesh,rest,digits,enabled:true})
    const sizes=plates.group.children.map(({geometry:g})=>{
      const indices=g.index.array.slice(0,g.groups[0].count)
      return [0,1].map(axis=>{
        const a=Array.from(indices,i=>g.attributes.position.array[3*i+axis])
        return Math.max(...a)-Math.min(...a)
      })
    })
    plates.dispose()
    return sizes
  }
  const before=measure({})
  const after=measure({left:{bigtoeNailPlateWidth:12,bigtoeNailPlateLength:-15}})
  assert.ok(after[0][0]>before[0][0]*1.05)
  assert.ok(after[0][1]<before[0][1]*.94)
  assert.deepEqual(after.slice(1),before.slice(1))
  assert.deepEqual(rest,body.anchor)
})
