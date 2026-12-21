import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,Float32BufferAttribute,Group,Mesh} from 'three'
import {groomVisibility} from '../../src/studio/fiber-occlusion.js'
import {bakeOutfit} from '../../src/studio/bake.js'
import {tilePixels} from '../../src/studio/material-export.js'

function patch(layer='beard',spacing=.7,length=3){
  const group=new Group(),face=new Group(),mesh=new Mesh()
  group.add(face);face.add(mesh)
  const roots=[],points=[],widths=[]
  // A small patch with coincident seam vertices, a distant texel and
  // the same location on a different tile. All distances below in mm.
  for(let x=-3;x<=3;x+=spacing)for(let y=-3;y<=3;y+=spacing){
    roots.push({id:roots.length,j:0,k:3,l:6,u:0,v:0})
    points.push(x*.001,y*.001,0,(x+length*.25)*.001,y*.001,length*.001)
    widths.push(.00009,.000075)
  }
  const data=mesh.userData.faceFibers={layer,roots,segments:1,points,widths,colors:new Float32Array(roots.length*3)}
  const g=new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute([0,0,0,.02,0,0,0,.02,0,0,0,0,0,0,0],3))
  g.setAttribute('normal',new Float32BufferAttribute([0,0,1,0,0,1,0,0,1,0,0,1,0,0,1],3))
  g.setAttribute('uv',new Float32BufferAttribute([0,0,.5,0,0,1,.5,1,.75,.5],2))
  g.setIndex([0,1,2])
  const body={engine:'epic',baseIndex:[0,1,2,0,0],indices:[0,1,2],tileUV:g.attributes.uv.array}
  const figure={body,portrait:{face,group},surface:{attributes:{},uniforms:{},attrs:'',assign:''}}
  const look={faceFidelity:true,shade:'studio',fiberOutput:'strands'}
  const visibility=(change={},all=false)=>groomVisibility(figure,g,{...look,...change},all)
  return {figure,g,data,mesh,look,visibility}
}

test('skin ambient visibility follows the posed fibers and stays bounded at any density',()=>{
  const {visibility,mesh}=patch()
  const values=visibility()
  assert.ok(values[0]>.5&&values[0]<.96,'medium beard visibility '+values[0])
  assert.equal(values[0],values[3])
  assert.equal(values[1],1);assert.equal(values[2],1);assert.equal(values[4],1)
  assert.ok(patch('beard',.7,.5).visibility()[0]>values[0])
  const dense=patch('beard',.2,6).visibility({beardRootShadow:100})
  assert.ok(dense[0]>=.22&&dense[0]<values[0])
  mesh.material.opacity=.2
  assert.ok(visibility()[0]>values[0])
  mesh.material.opacity=1
  for(const fiberOutput of ['strands','bake','both','hybrid']){
    assert.deepEqual(visibility({fiberOutput,beardStubbleShade:0}),values)
    assert.deepEqual(visibility({fiberOutput,beardStubbleShade:100}),values)
  }
})

test('bare, shaved, disabled and filtered layers leave no residual occlusion',()=>{
  for(const [layer,key] of [['brows','brow'],['beard','beard'],['mustache','mustache'],['vellus','fuzz']]){
    const {visibility,data,mesh}=patch(layer)
    const initial=visibility()
    assert.ok(initial[0]<1)
    assert.equal(visibility({[key+'RootShadow']:0}),undefined)
    assert.equal(visibility({fiberOutput:'none'}),undefined)
    assert.equal(visibility({faceFidelity:false}),undefined)
    assert.equal(visibility({fiberBakeGroup:'lashes'}),undefined)
    assert.deepEqual(visibility({fiberBakeGroup:'lashes'},true),initial)
    mesh.visible=false
    assert.equal(visibility(),undefined)
    mesh.visible=true
    data.shaved=true
    assert.equal(visibility(),undefined)
    data.shaved=false
    data.roots=[]
    assert.equal(visibility(),undefined)
  }
  assert.equal(patch('lashes').visibility(),undefined)
})

test('preview leaves the live AO clean and applies combined visibility once to the baked skin',()=>{
  const {figure,g,look}=patch()
  let pass
  const renderer={
    capabilities:{maxTextureSize:4096},getRenderTarget(){},setRenderTarget(){},
    getClearAlpha(){},getClearColor(){},setClearColor(){},
    render(mesh){
      assert.ok(mesh.geometry.attributes.fiberAccess.getX(0)<1)
      pass=mesh.material.uniforms.bakeOutput.value
    },
    readRenderTargetPixels(target,x,y,w,h,pixels){
      pixels.fill(255)
      if(pass===1)for(let i=0;i<pixels.length;i+=4){
        pixels[i]=200;pixels[i+3]=160
      }
    }
  }
  const {maps,composite}=bakeOutfit({figure,look,renderer},g,32,{tile:0,preview:true})
  assert.equal(maps[1][0],200)
  assert.equal(composite[1][0],Math.round(200*160/255))
  assert.equal(maps[1][3],255);assert.equal(composite[1][3],255)
  assert.equal(tilePixels(new Uint8Array(4),1,1,'OcclusionGroom',2)[0],255)
})
