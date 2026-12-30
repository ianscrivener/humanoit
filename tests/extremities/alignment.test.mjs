import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Vector3,Quaternion} from 'three'
import {createDigitSculpt} from '../../src/extremities/sculpt.js'
import {toes,fingers} from '../../src/extremities/controls.js'

// Mirror two rows of synthetic toe strips separated by 0.4 mm. No body
// packages are needed. Hand bones complete the sculptor's joint lookup.
function fixture(withThumb=false){
  const jointNames=['root'],joints=[0,0,0],rotations=[0,0,0,1]
  const positions=[],triangles=[],jointIds=[],weights=[],offsets=[0]
  for(const sign of [1,-1]){
    const suffix=sign===1?'_l':'_r'
    function joint(id,x,z,y=.02){
      joints.push(x*sign,y,z)
      new Quaternion().setFromAxisAngle(new Vector3(0,1,0),-sign*Math.PI/2).toArray(rotations,rotations.length)
      return jointNames.push(id+suffix)-1
    }
    joint('hand',.35,0,1)
    for(const name of fingers)for(let i=1;i<=3;i++){
      const bent=withThumb&&name==='thumb'&&i===2
      joint(name+'_0'+i,.35,i*.02,bent?.992:1)
    }
    if(withThumb){
      joint('thumb_03_half',.35,.06-1e-7,1)
      joint('thumb_03_pip',.35,.06+1e-7,1)
      const start=positions.length/3
      for(const [x,y,z] of [[.35,1.003,.07],[.36,1.005,.07],[.35,1.005,.08]]){
        positions.push(sign*x,y,z)
        jointIds.push(jointNames.indexOf('thumb_03'+suffix));weights.push(1);offsets.push(weights.length)
      }
      triangles.push(start,start+1,start+2)
    }
    joint('foot',.1,0,.07)
    joint('ball',.1,.1)
    for(const [i,id] of toes.entries()){
      const x=.10+(i-2)*.02
      const base=joint(id+'_01',x,.1),tip=joint(id+'_02',x,.125)
      const start=positions.length/3
      for(let j=0;j<=5;j++){
        for(const side of [-1,1]){
          positions.push(sign*(x+.0098*side),.02,.1+j*.01)
          jointIds.push(j<3?base:tip);weights.push(1);offsets.push(weights.length)
        }
        const a=start+j*2
        if(j)triangles.push(a-2,a,a-1,a-1,a,a+1)
      }
    }
  }
  const body={jointNames,triangles,jointIds,weights,offsets,anchor:Float32Array.from(positions)}
  const rest={positions:body.anchor.slice(),joints:Float32Array.from(joints),rotations:Float32Array.from(rotations)}
  const sculpt=createDigitSculpt(body)
  return {rest,shape:controls=>sculpt(rest,controls),index:name=>jointNames.indexOf(name)}
}
const point=(a,i)=>new Vector3().fromArray(a,3*i)
const q=(m,i)=>new Quaternion().fromArray(m.rotations,4*i).normalize()
const close=(a,b,tolerance=1e-6)=>assert.ok(Math.abs(a-b)<tolerance,a+' vs '+b)

test('depth moves nearly coincident thumb helpers with their hinge on both sides',()=>{
  const {rest,shape,index}=fixture(true)
  const fitted=shape({thumbDepth:10})
  const displacement=id=>point(fitted.joints,index(id)).sub(point(rest.joints,index(id)))
  for(const side of ['_l','_r']){
    const pivot=displacement('thumb_03'+side)
    assert.ok(pivot.length()>.0002)
    for(const name of ['thumb_03_half','thumb_03_pip'])
      assert.ok(displacement(name+side).distanceTo(pivot)<2e-7)
  }
})

test('individual headings and big toe roll travel with the rest frame on both sides',()=>{
  const {rest,shape,index}=fixture(),snapshot=structuredClone(rest)
  const angles=[10,-5,5,-5,5]
  const settings=Object.fromEntries(toes.map((id,i)=>[id+'Heading',angles[i]]))
  const result=shape({...settings,bigtoeRestRoll:10,bigtoeProminence:4})
  for(const [i,id] of toes.entries())for(const side of ['l','r']){
    const a=index(id+'_01_'+side),b=a+1,sign=side==='l'?1:-1
    const span=point(result.joints,b).sub(point(result.joints,a))
    close(span.length(),.025)
    close(Math.atan2(sign*span.x,span.z),angles[i]*Math.PI/180)
    const axis=new Vector3(sign,0,0).applyQuaternion(q(result,b))
    close(axis.angleTo(span),0)
    close(q(result,a).angleTo(q(result,b)),0)
  }
  for(let i=0;i<60;i++){
    const l=point(result.positions,i),r=point(result.positions,i+60)
    close(l.x,-r.x);close(l.y,r.y);close(l.z,r.z)
    if(i%2&&i<48)assert.ok(point(result.positions,i+11).x>l.x,'toe edges crossed')
  }
  assert.deepEqual(rest,snapshot)
})

test('prominence reshapes the inner edge separately from roll and resting angle',()=>{
  const {rest,shape,index}=fixture()
  assert.equal(shape({bigtoeHeading:0,bigtoeProminence:0,bigtoeRestRoll:0}),rest)
  const inner=shape({left:{bigtoeProminence:4}})
  assert.deepEqual(inner.joints,rest.joints)
  assert.deepEqual(inner.rotations,rest.rotations)
  assert.ok(inner.positions[0]<rest.positions[0]-.003)
  close(inner.positions[3],rest.positions[3])
  const rolled=shape({left:{bigtoeRestRoll:10}})
  const tip=index('bigtoe_02_l')
  close(q(rolled,tip).angleTo(q(rest,tip)),10*Math.PI/180)
  assert.ok(rolled.positions[34]>rolled.positions[31]+.002)
  const opened=shape({left:{bigtoeHeading:-8}})
  assert.ok(opened.joints[3*tip]<rest.joints[3*tip]-.003)
  for(const m of [inner,rolled,opened])assert.deepEqual(m.positions.slice(180),rest.positions.slice(180))
})

test('web depth reshapes the skin between rays without moving joints or tips',()=>{
  const {rest,shape}=fixture()
  const web=shape({left:{toeWebDepth:7}})
  assert.deepEqual(web.joints,rest.joints)
  assert.deepEqual(web.positions.slice(180),rest.positions.slice(180))
  const middle=24
  assert.ok(point(web.positions,middle+2).z>point(rest.positions,middle+2).z+.004)
  // Smoothing the displacement can move the last sample by a few microns.
  close(point(web.positions,middle+10).z,point(rest.positions,middle+10).z,.00001)
  for(let i=0;i<5;i++)assert.ok(point(web.positions,middle+2*i).z<point(web.positions,middle+2*i+2).z)
})

test('packing reclaims the extra length margin on the selected foot',()=>{
  const {shape,index}=fixture()
  const length=Object.fromEntries(toes.map(id=>[id+'Length',12]))
  const width=(m,tag)=>point(m.joints,index('littletoe_02_'+tag)).distanceTo(point(m.joints,index('bigtoe_02_'+tag)))
  const normal=shape(length)
  const compact=shape({...length,left:{toePacking:100}})
  assert.ok(width(compact,'l')<width(normal,'l'))
  close(width(compact,'r'),width(normal,'r'))
  assert.deepEqual(shape({...length,toePacking:0}),normal)
})

test('distal heading turns only the tip frame around a fixed hinge and mirrors the skin bend',()=>{
  const {rest,shape,index}=fixture(),snapshot=structuredClone(rest)
  const a=shape({indextoeHeading:-3})
  const b=shape({indextoeHeading:-3,indextoeTipHeading:9})
  assert.deepEqual(a.joints,b.joints)
  assert.deepEqual(rest,snapshot)
  const tips=[]
  for(const [side,offset] of [['l',0],['r',60]]){
    const root=index('indextoe_01_'+side)
    close(q(a,root).angleTo(q(b,root)),0)
    close(q(a,root+1).angleTo(q(b,root+1)),9*Math.PI/180)
    const at=(m,row)=>point(m.positions,offset+12+row*2).lerp(point(m.positions,offset+13+row*2),.5)
    close(at(a,1).distanceTo(at(b,1)),0)
    const delta=at(b,5).sub(at(a,5))
    assert.ok((side==='l'?1:-1)*delta.x>.001)
    tips.push(delta)
  }
  close(tips[0].x,-tips[1].x)
  close(tips[0].z,tips[1].z)
  const one=shape({left:{indextoeTipHeading:9}})
  assert.deepEqual(one.positions.slice(180),rest.positions.slice(180))
  assert.equal(shape({indextoeTipHeading:0}),rest)
})

test('opening the adjacent tips preserves both margins of the second toe',()=>{
  const {shape}=fixture()
  const base={bigtoeRestRoll:-6,indextoeHeading:2,middletoeHeading:-4}
  const before=shape(base)
  const after=shape({...base,bigtoeTipHeading:-18,middletoeTipHeading:15})
  for(const offset of [0,60]){
    const at=(m,i)=>point(m.positions,offset+i)
    for(let i=12;i<24;i++)close(at(after,i).distanceTo(at(before,i)),0)
    for(const i of [10,34]){
      assert.ok(at(after,i).distanceTo(at(before,i))>.005)
      // A pure hinge rotation preserves the tip width of its own pad.
      const width=m=>at(m,i).distanceTo(at(m,i+1))
      close(width(after),width(before),.0002)
    }
  }
})
