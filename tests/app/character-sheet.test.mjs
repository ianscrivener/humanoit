import test from 'node:test'
import assert from 'node:assert/strict'
import {Box3,BufferAttribute,BufferGeometry,Group,Mesh,PerspectiveCamera,OrthographicCamera,Scene,Vector3} from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {drawSheet,sheetLayout} from '../../src/app/character-sheet.js'
import {cameraTools} from '../../src/studio/view.js'

globalThis.cancelAnimationFrame??=()=>{}

const box=(x,y,z)=>new Box3(new Vector3(-x/2,0,-z/2),new Vector3(x/2,y,z/2))

test('columns share one scale and follow the depth of each side',()=>{
  const sheet=sheetLayout(box(.6,1.8,.3),3840)
  assert.equal(Math.max(sheet.width,sheet.height),3840)
  const [front,quarter,left,back]=sheet.columns
  assert.deepEqual(sheet.columns.map(c=>c.id),['front','threeQuarter','left','back'])
  assert.ok(Math.abs(front.width-back.width)<=1&&left.width<front.width&&quarter.width>front.width)
  for(const [a,b] of [[front,quarter],[quarter,left],[left,back]])assert.equal(a.x+a.width,b.x)
  assert.ok(front.x>0&&back.x+back.width<sheet.width)
  assert.ok(sheet.cell.y>=0&&sheet.cell.y+sheet.cell.height<sheet.caption.y&&sheet.caption.y<sheet.height)
})

test('a long prop widens the sheet without leaving the requested size',()=>{
  for(const shape of [box(5,1.8,.2),box(.2,1.8,5),box(.05,9,.05)]){
    const {width,height}=sheetLayout(shape,2048)
    assert.equal(Math.max(width,height),2048)
  }
  assert.throws(()=>sheetLayout(new Box3(),2048),/Show the character/)
})

function scene(t,{ortho=false,fail}={}){
  const before=globalThis.document,draws=[],captions=[]
  const g={save(){},restore(){},scale(){},translate(){},fillRect(){},
    createRadialGradient:()=>({addColorStop(){}}),
    drawImage(image,...rect){if(image.sheet)captions.push(rect)},fillText(text){captions.push(text)}}
  globalThis.document={createElement:()=>({sheet:true,getContext:()=>g})}
  t.after(()=>{if(before)globalThis.document=before;else delete globalThis.document})
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(new Float32Array([-.3,0,-.1,.3,0,.2,0,1.8,0]),3))
  geometry.computeBoundingBox()
  const group=new Group(),world=new Scene()
  group.add(new Mesh(geometry));world.add(group)
  const canvas={width:900,height:700,style:{},addEventListener(){},removeEventListener(){},getRootNode:()=>canvas,
    ownerDocument:{addEventListener(){},removeEventListener(){}},clientHeight:700,clientWidth:900}
  let ratio=1
  const renderer={domElement:canvas,getPixelRatio:()=>ratio,getSize:v=>v.set(canvas.width/ratio,canvas.height/ratio),
    setDrawingBufferSize(w,h,r){ratio=r;canvas.width=w*r;canvas.height=h*r}}
  let camera=make(ortho)
  function make(flat){
    const next=flat?new OrthographicCamera():new PerspectiveCamera(20,900/700,.01,80)
    next.fov=20;next.aspect=900/700
    return next
  }
  camera.position.set(.7,1.1,5.8)
  const orbit=new OrbitControls(camera,null)
  orbit.target.set(0,.8,0);orbit.update()
  const floor={visible:true}
  const stage={renderer,orbit,scene:world,figure:{group},floors:[floor],cropDepth:0,cropGate:0,
    get camera(){return camera},setCropDepth(){},
    setProjection(flat){
      if(!!camera.isOrthographicCamera===flat)return
      const next=make(flat);next.aspect=camera.aspect
      next.position.copy(camera.position);camera=orbit.object=next
    },
    render(options){
      if(!options?.studioOnly)return
      if(fail&&draws.length===2)throw Error('render failed')
      const direction=camera.position.clone().sub(orbit.target)
      draws.push({floor:floor.visible,ortho:!!camera.isOrthographicCamera,aspect:camera.aspect-canvas.width/canvas.height,
        height:canvas.height,distance:+direction.length().toFixed(6),target:orbit.target.toArray(),
        azimuth:Math.round(Math.atan2(direction.x,direction.z)*180/Math.PI)})
    }}
  const ctx={stage,view:cameraTools(stage,canvas),crop:'full',side:'both',s:{look:{light:'daylight'}}}
  const state=()=>({type:camera.type,position:camera.position.toArray().map(v=>+v.toFixed(6)),target:orbit.target.toArray(),
    aspect:camera.aspect,size:[canvas.width,canvas.height,ratio],floor:floor.visible})
  return {ctx,draws,captions,state}
}

test('four level orthographic views are drawn, then the camera returns',t=>{
  for(const ortho of [false,true]){
    const {ctx,draws,captions,state}=scene(t,{ortho}),before=state()
    drawSheet(ctx,{size:2048,transparent:false})
    assert.deepEqual(draws.map(d=>d.azimuth),[0,45,90,180])
    for(const d of draws){
      assert.ok(d.ortho&&!d.floor&&Math.abs(d.aspect)<1e-9)
      assert.deepEqual([d.height,d.distance,d.target],[draws[0].height,draws[0].distance,draws[0].target])
    }
    assert.deepEqual(captions.filter(c=>typeof c==='string'),['Front','Three-quarter','Left','Back'])
    assert.deepEqual(state(),before)
  }
})

test('a failed view still returns the camera, floor and buffer',t=>{
  const {ctx,state}=scene(t,{fail:true}),before=state()
  assert.throws(()=>drawSheet(ctx,{size:2048}),/render failed/)
  assert.deepEqual(state(),before)
})

test('an open comparison is refused before anything moves',t=>{
  const {ctx,draws,state}=scene(t),before=state()
  ctx.stage.reference={}
  assert.throws(()=>drawSheet(ctx),/Close Compare/)
  assert.equal(draws.length,0)
  assert.deepEqual(state(),before)
})
