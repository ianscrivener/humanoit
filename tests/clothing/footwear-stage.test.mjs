import {garmentInfo} from '../../src/studio/garment-meshes.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,DirectionalLight,Float32BufferAttribute,Group,Mesh,PerspectiveCamera,Scene,Vector3} from 'three'
import {createFloor} from '../../src/studio/floor.js'
import {cameraTools} from '../../src/studio/view.js'

function geometry(points){
  const g=new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute(points,3))
  g.computeBoundingBox()
  return g
}

test('only visible footwear lowers the contact plane and casts alongside the bare rig in live and decoded frames',()=>{
  let projection
  const renderer={
    getRenderTarget(){},setRenderTarget(){},getClearColor(){},setClearColor(){},getClearAlpha(){},
    render(scene){
      if(scene.isScene)projection={geometries:scene.children.map(c=>c.geometry),lift:scene.position.y}
    }
  }
  const floor=createFloor(renderer,new Scene()),bare=floor.floor.position.y
  const body=geometry([0,0,0,0,1,0])
  const shoe=geometry([.1,-.034,0,.1,.22,0])
  const figure=new Group(),live=new Group(),other=new Group()
  figure.add(live,other)
  live.userData.ultrahumanGarment={type:'boots'}
  live.add(new Mesh(shoe))
  other.userData.ultrahumanGarment={type:'stocking'}
  other.add(new Mesh(geometry([0,-.1,0])))
  function check(depth,preview){
    floor.refresh(body,figure,preview)
    assert.ok(Math.abs(floor.floor.position.y-(bare-depth))<1e-6)
    assert.ok(Math.abs(projection.lift-depth)<1e-6)
    assert.deepEqual(projection.geometries,depth?[body,shoe]:[body])
  }
  check(.034)
  live.visible=false
  check(0)
  const group=new Group(),mesh=new Mesh(shoe)
  figure.add(group)
  group.add(mesh)
  mesh.userData.previewGarmentId='pair'
  const preview={group,items:[{id:'pair',type:'highTops'}]}
  shoe.attributes.position.setY(0,-.015)
  check(.015,preview)
  // Lifting the whole figure must not bring the ground up with it.
  shoe.attributes.position.setY(0,.035)
  body.boundingBox.min.y=.05
  check(.015,preview)
  group.visible=false
  check(0,preview)
  floor.destroy()
})

test('the Studio sweep projects the active shoe and rig along the key light, using the existing blur passes',()=>{
  let projection,passes
  const renderer={
    getRenderTarget(){},setRenderTarget(){},getClearColor(){},setClearColor(){},getClearAlpha(){},
    render(scene){
      if(scene.isScene)projection=scene
      passes++
    }
  }
  const key=new DirectionalLight(0xffffff,2)
  const floor=createFloor(renderer,new Scene(),{key})
  const {shoes,keyShadow}=floor.surface.uniforms
  const body=geometry([0,0,0,0,1,0])
  const figure=new Group(),layer=new Group()
  layer.userData.ultrahumanGarment={type:'buckles'}
  const mesh=new Mesh(geometry([.1,-.034,0,.1,.22,0]))
  layer.add(mesh)
  figure.add(layer)
  key.target.position.set(0,1,0)
  function check(x,y,z,enabled){
    key.position.set(x,y,z).add(key.target.position)
    passes=0
    floor.refresh(body,figure)
    assert.equal(passes,5)
    assert.equal(shoes.value,layer.visible)
    assert.equal(keyShadow.value>0,enabled)
    const casters=projection.children.flatMap(node=>node.children).filter(c=>c.visible)
    assert.deepEqual(casters.map(c=>c.geometry),enabled?[body,mesh.geometry]:[])
    for(const caster of casters){
      const slope=caster.material.uniforms.slope.value
      assert.ok(Math.abs(slope.x-x/y)<1e-6&&Math.abs(slope.y-z/y)<1e-6)
    }
  }
  check(-1,2,1,true)
  mesh.geometry=geometry([.1,-.04,0,.1,.28,0])
  check(1,2,-1,true)
  check(1,-1,-1,false)
  key.intensity=0
  check(1,2,-1,false)
  key.intensity=2
  layer.visible=false
  check(1,2,-1,false)
  floor.destroy()
})

test('foot focus includes soles and tall cuffs while retaining the requested side',t=>{
  if(!globalThis.cancelAnimationFrame){
    globalThis.cancelAnimationFrame=()=>{}
    t.after(()=>{delete globalThis.cancelAnimationFrame})
  }
  const camera=new PerspectiveCamera(20,1,.01,80)
  const orbit={target:new Vector3(),addEventListener(){},getDistance:()=>1,getAzimuthalAngle:()=>0,
    getPolarAngle:()=>Math.PI/2,update(){camera.lookAt(this.target);camera.updateMatrixWorld()}}
  const group=new Group(),layer=new Group(),p=new Vector3()
  const shoe=geometry([.1,-.04,.21,.1,.28,-.04,-.1,-.04,.21,-.1,.28,-.04])
  layer.userData.ultrahumanGarment={type:'strider'}
  layer.add(new Mesh(shoe))
  group.add(layer)
  const stage={camera,orbit,render(){},padding:()=>.8,
    model:{joints:[.1,.08,0,-.1,.08,0]},
    figure:{body:{jointNames:['foot_l','foot_r']},group,geometry:geometry([0,0,0,0,1,0])}}
  const view=cameraTools(stage,{clientWidth:1024})
  for(const side of ['left','right','both']){
    view.focus('feet','front',false,side)
    assert.ok(Math.abs(orbit.target.x-({left:.1,right:-.1,both:0}[side]))<1e-6)
    for(let i=0;i<4;i++){
      if(side==='left'&&i>=2||side==='right'&&i<2)continue
      p.fromBufferAttribute(shoe.attributes.position,i).project(camera)
      assert.ok(Math.abs(p.x)<1&&Math.abs(p.y)<1)
    }
  }
})

test('flexible project soles displace the floor in standing and decoded views, independent of name',()=>{
  const renderer={getRenderTarget(){},setRenderTarget(){},getClearColor(){},setClearColor(){},getClearAlpha(){},render(){}}
  const floor=createFloor(renderer,new Scene()),bare=floor.floor.position.y
  const body=geometry([0,0,0,0,1.7,0]),figure=new Group()
  const layer=new Group(),group=new Group(),skirt=new Group()
  const item={type:'projectGarment',id:'pair',name:'Custom',geometry:{parts:[
    {positions:[100,-25,0,100,0,100]},{positions:[100,110,0,100,80,100]}]}}
  layer.userData.ultrahumanGarment=garmentInfo(item)
  const pair=geometry([.1,-.025,0,.1,.11,0])
  layer.add(new Mesh(pair))
  skirt.userData.ultrahumanGarment=garmentInfo({...item,id:'long',name:'Shoes',geometry:{
    parts:[...item.geometry.parts,{positions:[100,900,0]}]}})
  skirt.add(new Mesh(geometry([0,-.05,0,0,.9,0])))
  figure.add(layer,skirt,group)
  const check=(depth,preview)=>{
    floor.refresh(body,figure,preview)
    assert.ok(Math.abs(floor.floor.position.y-(bare-depth))<1e-6)
  }
  check(.025)
  layer.visible=false
  check(0)
  const mesh=new Mesh(pair)
  mesh.userData.previewGarmentId=item.id
  group.add(mesh)
  const preview={group,items:[item]}
  check(.025,preview)
  pair.attributes.position.setY(0,.015)
  body.boundingBox.min.y=.04
  check(.025,preview)
  mesh.visible=false
  check(0,preview)
  floor.destroy()
})
