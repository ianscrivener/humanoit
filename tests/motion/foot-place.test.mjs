import {test} from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {Euler,Quaternion,Vector3} from 'three'
import {footPlacer,reach,standing} from '../../src/motion/foot-place.js'

// The poser needs character tables. Only clips with a T-pose rest use it.
const hooks=registerHooks({load(url,ctx,next){
  if(url.endsWith('/src/posing/index.js'))return {format:'module',shortCircuit:true,source:'export function createPoser(){throw Error("Unexpected T-pose")}'}
  return next(url,ctx)
}})
const {readMotion}=await import('../../src/motion/external.js')
hooks.deregister()

// A small upright figure: joint, parent, place. Its rest frames are turned, so
// a mix-up between local and world space cannot pass.
const rows=[['root','',0,0,0],['pelvis','root',0,.95,0],['head','pelvis',0,1.6,0]]
for(const [side,s] of [['l',1],['r',-1]])rows.push(['thigh_'+side,'pelvis',.1*s,.9,0],['calf_'+side,'thigh_'+side,.1*s,.5,.01],
  ['foot_'+side,'calf_'+side,.1*s,.08,0],['ball_'+side,'foot_'+side,.1*s,.02,.12])
const jointNames=rows.map(r=>r[0]),parents=rows.map(r=>jointNames.indexOf(r[1]))
const turns=rows.map((_,i)=>new Quaternion().setFromAxisAngle(new Vector3(1,i%3,.4).normalize(),.3*i))
const body={jointNames,parents},rest={joints:rows.flatMap(r=>r.slice(2)),rotations:turns.flatMap(q=>q.toArray())}
const id=n=>jointNames.indexOf(n),X=new Vector3(1,0,0)
function forward(world,travel){
  const places=[]
  for(const [i,p] of parents.entries()){
    const here=new Vector3().fromArray(rest.joints,3*i)
    if(p>=0)here.sub(new Vector3().fromArray(rest.joints,3*p)).applyQuaternion(turns[p].clone().invert()).applyQuaternion(world[p]).add(places[p])
    if(i===id('pelvis'))here.add(travel)
    places.push(here)
  }
  return places
}
// Turn a joint in world space and carry everything below it.
function turn(world,name,angle){
  const q=new Quaternion().setFromAxisAngle(X,angle),below=new Set([id(name)])
  for(const [i,p] of parents.entries())if(below.has(p))below.add(i)
  for(const i of below)world[i].premultiply(q)
}

// A source with long thighs and short shins squats on planted feet.
const thigh=.55,shin=.35,ankle=.08,angles=[0,.2,.4,.6,.3]
const source={pelvis:['',0,thigh+shin+ankle+.05,0],head:['pelvis',0,.65,0]}
for(const [side,s] of [['l',1],['r',-1]])Object.assign(source,{['thigh_'+side]:['pelvis',.1*s,-.05,0],['calf_'+side]:['thigh_'+side,0,-thigh,0],
  ['foot_'+side]:['calf_'+side,0,-shin,0],['ball_'+side]:['foot_'+side,0,-.06,.12]})
function squatFile({toes=true,crouched=false,yaw=0}={}){
  const names=Object.keys(source).filter(n=>toes||!n.startsWith('ball')),numbers=[],views=[],accessors=[]
  const add=(values,size,type)=>{
    accessors.push({bufferView:views.length,componentType:5126,count:values.length/size,type,
      ...(type==='SCALAR'?{min:[Math.min(...values)],max:[Math.max(...values)]}:{})})
    views.push({buffer:0,byteOffset:4*numbers.length,byteLength:4*values.length})
    numbers.push(...values)
    return accessors.length-1
  }
  const lean=a=>Math.asin(thigh*Math.sin(a)/shin)
  const turnOf={thigh:a=>-a,calf:a=>a+lean(a),foot:a=>-lean(a)}
  const spin=a=>new Quaternion().setFromAxisAngle(X,a).toArray(),drop=a=>thigh*(Math.cos(a)-1)+shin*(Math.cos(lean(a))-1)
  const place=(n,a)=>{const [,x,y,z]=source[n];return [x,y+(n==='pelvis'?drop(a):0),z]}
  const time=add(angles.map((_,i)=>i/2),1,'SCALAR'),samplers=[],channels=[]
  const track=(n,path,values,size,type)=>{
    channels.push({sampler:samplers.length,target:{node:names.indexOf(n),path}})
    samplers.push({input:time,output:add(values,size,type)})
  }
  track('pelvis','translation',angles.flatMap(a=>place('pelvis',a)),3,'VEC3')
  for(const n of names){const f=turnOf[n.slice(0,-2)];if(f)track(n,'rotation',angles.flatMap(a=>spin(f(a))),4,'VEC4')}
  const nodes=names.map(n=>{
    const f=turnOf[n.slice(0,-2)],a=crouched?.6:0,children=names.filter(c=>source[c][0]===n).map(c=>names.indexOf(c))
    return {name:n,translation:place(n,a),...(f?{rotation:spin(f(a))}:{}),...(children.length?{children}:{})}
  })
  const data=Buffer.from(Float32Array.from(numbers).buffer)
  if(yaw)nodes.push({name:'rotated',children:[0],rotation:new Quaternion().setFromAxisAngle(new Vector3(0,1,0),yaw).toArray()})
  let json=JSON.stringify({asset:{version:'2.0'},scene:0,scenes:[{nodes:[yaw?nodes.length-1:0]}],nodes,accessors,bufferViews:views,
    animations:[{name:'squat',samplers,channels}],buffers:[{byteLength:data.length}]})
  json=json.padEnd(Math.ceil(json.length/4)*4)
  const words=(...n)=>Buffer.from(Uint32Array.from(n).buffer)
  const glb=Buffer.concat([words(0x46546c67,2,28+json.length+data.length,json.length,0x4e4f534a),Buffer.from(json),words(data.length,0x4e4942),data])
  return Uint8Array.from(glb).buffer
}
async function importedBalls(options){
  const sample=(await readMotion(squatFile(options),'squat.glb')).bind(body,rest),d=new Float32Array(9*rows.length)
  return angles.map((_,k)=>{
    d.fill(0);sample(k/2,d)
    const world=[]
    for(const [i,p] of parents.entries()){
      const local=p<0?turns[i].clone():turns[p].clone().invert().multiply(turns[i])
      local.multiply(new Quaternion().setFromEuler(new Euler(d[9*i+3],d[9*i+4],d[9*i+5],'ZYX')))
      world.push(p<0?local:world[p].clone().multiply(local))
    }
    const travel=new Vector3().fromArray(d,9*id('pelvis')).applyQuaternion(world[0]),now=forward(world,travel)
    return {travel,balls:['ball_l','ball_r'].map(n=>now[id(n)])}
  })
}
const slide=frames=>Math.max(...frames.flatMap(f=>f.balls.map((p,i)=>p.distanceTo(frames[0].balls[i]))))

test('planted feet of an imported clip stay put on a body with other leg proportions',async()=>{
  const frames=await importedBalls()
  assert.ok(Math.min(...frames.map(f=>f.travel.y))<-.2,'the body still squats')
  assert.ok(slide(frames)<.006,'slides '+slide(frames))
})

test('a clip without toes or a standing rest pose still imports with copied angles',async()=>{
  for(const options of [{toes:false},{crouched:true}]){
    const frames=await importedBalls(options)
    assert.ok(frames.every(f=>f.balls.every(p=>p.toArray().every(Number.isFinite))))
    assert.ok(slide(frames)>.02)
  }
})

test('sideways and backward bind poses keep copied angles instead of crossing the legs',async()=>{
  for(const yaw of [Math.PI/2,Math.PI]){
    const frames=await importedBalls({yaw})
    const copied=await importedBalls({yaw,toes:false})
    for(const [i,frame] of frames.entries())for(const [j,ball] of frame.balls.entries())
      assert.ok(ball.distanceTo(copied[i].balls[j])<1e-6)
  }
})

test('feet follow the scaled source path, keep their angle and bend the knee forward',()=>{
  // The source is a quarter larger, with its own rest place for each ball.
  const scale=.8,from={hip:new Vector3(0,1.19,0),balls:{l:new Vector3(.13,.03,.16),r:new Vector3(-.13,.03,.16)}}
  const place=footPlacer(body,rest,from,scale),world=turns.map(q=>q.clone()),travel=new Vector3(0,-.06,.4)
  turn(world,'thigh_l',-.5);turn(world,'calf_l',.6);turn(world,'thigh_r',.25)
  const feet=['foot_l','foot_r'].map(n=>world[id(n)].clone())
  const balls={l:new Vector3(.12,.03,.9),r:new Vector3(-.12,.13,.35)}
  place(world,travel,balls)
  const now=forward(world,travel)
  for(const [i,side] of ['l','r'].entries()){
    const [hip,knee,foot,ball]=['thigh_','calf_','foot_','ball_'].map(n=>now[id(n+side)]),goal=balls[side].clone().sub(from.hip).multiplyScalar(scale)
    assert.ok(Math.hypot(ball.x-goal.x,ball.z-goal.z)<.002,side+' slides')
    assert.ok(Math.abs(ball.y-.02-scale*(balls[side].y-.03))<.002,side+' height')
    assert.ok(knee.z>hip.clone().lerp(foot,(hip.y-knee.y)/(hip.y-foot.y)).z,side+' knee')
    assert.ok(world[id('foot_'+side)].angleTo(feet[i])<1e-6)
  }
})

test('a leg nears full length without a jump and never passes it',()=>{
  let last=.7
  for(let d=.7;d<1.2;d+=.0005){
    const r=reach(d,.82)
    assert.ok(r>=last&&r-last<.00051&&r<=.82);last=r
  }
  assert.equal(reach(.5,.82),.5)
})

test('only straight legs with level toes count as standing',()=>{
  const pose=(change={})=>{const p={...Object.fromEntries(rows.map(r=>[r[0],new Vector3(...r.slice(2))])),...change};return n=>p[n]}
  assert.ok(standing(pose()))
  assert.ok(!standing(pose({calf_l:new Vector3(.1,.6,.3)})),'bent knee')
  assert.ok(!standing(pose({foot_r:new Vector3(-.1,.3,-.35)})),'raised shin')
  assert.ok(!standing(pose({ball_r:new Vector3(-.1,.12,.12)})),'uneven toes')
  assert.ok(!standing(pose({ball_l:undefined})),'no toes')
})
