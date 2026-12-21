import assert from 'node:assert/strict'
import test from 'node:test'
import {OrthographicCamera,PerspectiveCamera,Vector3} from 'three'
import {handles,handleDrag,screenMove} from '../../src/app/face-gizmo.js'

const mark={id:'left',mirror:'right',vertex:0}
function scene(camera=new OrthographicCamera(-.4,.4,.4,-.4),yaw=0){
  camera.position.setFromSphericalCoords(2,Math.PI/2,yaw*Math.PI/180)
  camera.lookAt(0,0,0)
  camera.updateMatrixWorld()
  return {
    stage:{camera,figure:{group:{position:new Vector3()}}},
    model:{positions:[0,0,0]},body:{jointNames:[]},
    s:{head:{markerSize:1}},sub:'Transform',faceTool:'move'
  }
}
const draw=(ctx,dragKey)=>handles(ctx,mark,800,800,dragKey)
const targets=ctx=>[...new Set([...draw(ctx).matchAll(/data-handle="(.*?)"/g)].map(m=>m[1]))].sort()

test('transform tools expose only usable pick targets as the head turns',()=>{
  for(const camera of [new OrthographicCamera(-1,1,1,-1),new PerspectiveCamera(45,1)]){
    for(const yaw of [0,2,4,45,88,90]){
      const ctx=scene(camera,yaw)
      const front=yaw<3,side=yaw>87
      assert.deepEqual(targets(ctx),front?['a0','a1','p2']:side?['a1','a2','p0']:['a0','a1','a2','p0','p2'])
      ctx.faceTool='rotate'
      assert.deepEqual(targets(ctx),front?['r2']:side?['r0']:['r0','r2'])
      ctx.faceTool='scale'
      assert.deepEqual(targets(ctx),['scale'])
    }
  }
})

test('handle dimensions stay fixed as the viewport zooms and markers resize',()=>{
  const camera=new PerspectiveCamera(45,1),ctx=scene(camera)
  for(const mode of ['move','rotate']){
    ctx.faceTool=mode
    const initial=draw(ctx)
    camera.zoom*=2
    camera.updateProjectionMatrix()
    ctx.s.head.markerSize+=1
    assert.equal(draw(ctx),initial)
  }
  ctx.s.head.markerSize=0
  assert.equal(draw(ctx),'')
})

test('single-axis hit drags use the projected pivot and marker speed',()=>{
  const ctx=scene()
  ctx.s.head.bounds=false
  ctx.s.head.markerSpeed=.5
  ctx.body.head={transformInfo:()=>({origin:[0,0,0],translation:[0,0,0]})}
  const viewport={getBoundingClientRect:()=>({width:800,height:800,left:0,top:0})}
  const event=(x,y)=>({clientX:x,clientY:y})
  const edits=[]
  ctx.edit=(write,phase)=>{assert.equal(phase,'drag');write(ctx.s)}
  ctx.setMarker=(s,marker,field,value)=>edits.push({marker,field,value})
  const drag=handleDrag(ctx,viewport,mark,event(450,400),'a0')
  drag(event(450,400))
  drag(event(470,415))
  assert.deepEqual(edits,[{marker:mark,field:'translation',value:[10,0,0]}])
})

test('a perspective face drag follows the press plane after a depth change and returns exactly to zero',()=>{
  const ctx=scene(new PerspectiveCamera(50,1),38)
  ctx.s.look={faceFidelity:true}
  const viewport={getBoundingClientRect:()=>({width:800,height:800,left:0,top:0})}
  const start={clientX:400,clientY:400}
  const drag=screenMove(ctx,mark,viewport,start)
  const target={clientX:448,clientY:402}
  const expected=drag(target)
  ctx.model.positions[2]+=.065
  drag({clientX:498,clientY:503,shiftKey:true})
  assert.deepEqual(drag(target),expected)
  assert.deepEqual(drag(start),[0,0,0])
})
