import {restoreTab} from '../../src/app/reset.js'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Group,Matrix4,Vector3} from 'three'
import {follower} from '../../src/portrait/surface.js'
import {createBeard} from '../../src/portrait/beard.js'
import {createAnimeEyes} from '../../src/portrait/anime-eyes.js'

test('follicles track individual triangles in reused head buffers and restore after trimming',()=>{
  const data={anchor:new Float32Array([.041,1.524,.096,.05,1.524,.096,.041,1.534,.096,
    -.05,1.524,.096,-.041,1.524,.096,-.05,1.534,.096]),triangles:[0,1,2,3,4,5]}
  const face=new Group(),update=createBeard(data,face),head={anchor:data.anchor.slice()}
  update(head,{})
  assert.equal(face.children.length,0)
  const options={beardDensity:100,beardCheeks:100,beardColor:'#c56741'}
  update(head,options)
  const [hair]=face.children,p=hair.geometry.attributes.position,count=hair.geometry.drawRange.count
  assert.ok(count>100)
  assert.equal(hair.material.color.getHexString(),'c56741')
  const original=p.array.slice()
  for(const j of [1,4,7])head.anchor[j]-=.01
  update(head,options)
  for(let i=0;i<count;i++){
    const dy=p.getY(i)-original[3*i+1]
    assert.ok(Math.abs(dy+(p.getX(i)>0?.01:0))<1e-6)
  }
  head.anchor.set(data.anchor)
  update(head,{...options,beardLength:100})
  assert.ok(p.getY(2)<original[7]-.005)
  update(head,{...options,beardDensity:25})
  assert.ok(hair.geometry.drawRange.count<count)
  update(head,{...options,beardCheeks:0})
  assert.equal(hair.visible,false)
  update(head,options)
  assert.deepEqual(p.array,original)
  update(head,{})
  assert.equal(hair.visible,false)
})

test('illustrated portrait responds to brow and lash edits even at a fixed expression',()=>{
  const eyes=createAnimeEyes(()=>.3)
  const brow=eyes.group.getObjectByName('Left brow'),wing=eyes.group.getObjectByName('Left lash wing')
  const original=wing.geometry.attributes.position.array.slice()
  eyes.update({},{browColor:'#ab3467',browDensity:0,lashStyle:'none'})
  assert.equal(brow.material.color.getHexString(),'ab3467')
  assert.notDeepEqual(wing.geometry.attributes.position.array,original)
  eyes.update({})
  assert.deepEqual(wing.geometry.attributes.position.array,original)
  eyes.dispose()
})

test('saved hair inspector reset restores facial hair without changing the hairstyle',()=>{
  const base={head:{lashes:'none'},look:{beardDensity:70,beardLength:50,hair:'none'}}
  const draft={head:{lashes:'LongCurl'},look:{beardColor:'#cc1212',beardDensity:85,hair:'studio'}}
  restoreTab(draft,base,'Hair','Brows & lashes')
  assert.deepEqual(draft,{head:{lashes:'none'},look:{beardDensity:70,beardLength:50,hair:'studio'}})
})

test('roots and normals follow the final weld independently of head landmarks and anchor',()=>{
  const anchor=new Float32Array(16000*3)
  anchor.set([.041,1.524,.096,.05,1.524,.096,.041,1.534,.096])
  anchor.set([.04,1.61,.1],9958*3)
  anchor.set([-.04,1.61,.1],15954*3)
  anchor.set([0,1.64,.1],2949*3)
  anchor.set([0,1.58,.1],2970*3)
  const portrait=new Group(),face=new Group(),follow=follower(anchor,portrait)
  portrait.add(face)
  const update=createBeard({anchor,triangles:[0,1,2]},face,portrait.matrix)
  const head={anchor},options={beardDensity:100,beardCheeks:100}
  const positions=anchor.slice(),pose=new Matrix4().makeRotationY(.45).setPosition(.05,.08,-.03)
  for(const i of [0,1,2,9958,15954,2949,2970])
    new Vector3().fromArray(anchor,i*3).applyMatrix4(pose).toArray(positions,i*3)
  const forward=new Vector3(0,0,1).transformDirection(pose)
  for(const offset of [0,.004]){
    for(let i=0;i<3;i++)new Vector3().fromArray(anchor,i*3).applyMatrix4(pose)
      .addScaledVector(forward,offset*(i===1?1.5:1)).toArray(positions,i*3)
    follow(positions,anchor)
    update(head,options,positions)
    const {attributes,drawRange}=face.children[0].geometry
    assert.ok(drawRange.count>0)
    const [a,b,c]=[0,3,6].map(i=>new Vector3().fromArray(positions,i))
    const normal=b.sub(a).cross(c.sub(a)).normalize()
    for(let i=0;i<drawRange.count;i+=3){
      const root=new Vector3().fromBufferAttribute(attributes.position,i)
        .lerp(new Vector3().fromBufferAttribute(attributes.position,i+1),.5).applyMatrix4(portrait.matrix)
      assert.ok(Math.abs(root.sub(a).dot(normal)-.000035)<1e-7)
    }
  }
})

test('chin coverage and absolute mustache density preserve the linked legacy look by default',()=>{
  const anchor=new Float32Array(24049*3)
  anchor.set([.002,1.51,.11,.015,1.51,.11,.002,1.52,.11,
    .002,1.548,.11,.015,1.548,.11,.002,1.554,.11])
  // Synthetic horizontal vermilion borders covering both sample triangles.
  for(const [a,b,y] of [[12104,21062,1.542],[2878,6130,1.53]]){
    anchor.set([0,y,.11],a*3)
    anchor.set([.025,y,.11],b*3)
  }
  const face=new Group(),update=createBeard({anchor,triangles:[0,1,2,3,4,5]},face)
  function sample(options){
    update({anchor},options)
    const [mesh]=face.children,chin=[],mustache=[]
    if(mesh.visible)for(let i=0;i<mesh.geometry.drawRange.count;i+=3){
      const p=mesh.geometry.attributes.position
      ;(p.getY(i)>1.54?mustache:chin).push(p.getX(i))
    }
    return {chin,mustache}
  }
  const look={beardDensity:50,beardMustache:80}
  const linked=sample(look)
  assert.ok(linked.chin.length&&linked.mustache.length)
  assert.deepEqual(sample({...look,beardChin:100,beardMustacheDensity:-1}),linked)
  assert.deepEqual(sample({...look,beardMustacheDensity:40}),linked)
  const sparse=sample({...look,beardChin:20,beardMustacheDensity:100})
  assert.ok(sparse.chin.length>0&&sparse.chin.length<linked.chin.length)
  assert.ok(sparse.mustache.length>linked.mustache.length)
  assert.deepEqual(sample({beardDensity:0,beardMustache:0,beardMustacheDensity:100}),{chin:[],mustache:sparse.mustache})
  assert.deepEqual(sample({...look,beardMustacheDensity:0}),{chin:linked.chin,mustache:[]})
})

test('an isolated soul patch follows the jaw and never reseeds the chin, cheeks or lips',()=>{
  const anchor=new Float32Array(24049*3)
  // Two triangles for the chin and a separate upper lip.
  anchor.set([-.025,1.502,.11,.025,1.502,.11,-.025,1.53,.11,.025,1.53,.11,
    .002,1.548,.11,.015,1.548,.11,.002,1.554,.11])
  for(const [a,b,y] of [[12104,21062,1.542],[2878,6130,1.53]]){
    anchor.set([0,y,.11],a*3)
    anchor.set([.025,y,.11],b*3)
  }
  const face=new Group(),update=createBeard({anchor,triangles:[0,1,2,2,1,3,4,5,6]},face)
  function sample(options,positions=anchor){
    update({anchor},options,positions)
    const [mesh]=face.children,roots=[]
    if(mesh?.visible){
      const p=mesh.geometry.attributes.position
      for(let i=0;i<mesh.geometry.drawRange.count;i+=3)roots.push([p.getX(i),p.getY(i)])
    }
    return roots
  }
  const patch={beardSoulPatchDensity:100}
  const isolated=sample(patch)
  assert.ok(isolated.length>100)
  assert.ok(isolated.every(([x,y])=>Math.abs(x)<.0132&&y<1.5291&&y>1.5149))
  assert.equal(sample({beardSoulPatchDensity:0}).length,0)
  const moved=anchor.slice()
  for(let i=1;i<12;i+=3)moved[i]-=.012
  const opened=sample(patch,moved)
  assert.equal(opened.length,isolated.length)
  assert.ok(opened.every(([x,y],i)=>x===isolated[i][0]&&Math.abs(y+.012-isolated[i][1])<1e-6))
  const look={beardDensity:55,beardChin:20}
  const original=sample(look)
  assert.deepEqual(sample({...look,beardSoulPatchDensity:-1}),original)
  const outside=roots=>roots.filter(([x,y])=>Math.abs(x)>.014||y>1.53||y<1.514)
  assert.deepEqual(outside(sample({...look,...patch})),outside(original))
  assert.deepEqual(sample(look),original)
})
