import assert from 'node:assert/strict'
import test from 'node:test'
import {Vector3} from 'three'
import {arrangement} from '../../src/clothing/pattern-fit.js'
import {meshPattern,mirrorPanel,normalizePattern} from '../../src/clothing/pattern.js'
import {garmentInput,decodeMotion} from '../../src/clothing/nedo.js'
import {createGarment} from '../../src/clothing/wardrobe.js'
import shirt from '../../docs/shirt-sleeves.json' with {type:'json'}

const body={jointNames:['upperarm_l','upperarm_r','spine_03','lowerarm_l','hand_l','lowerarm_r','hand_r']}
const frame={positions:[0,1.0455,0],tapes:{waist:{cm:70,samples:[[0,0,0,1,0,0]]}},
  joints:[.2,1.4,0, -.2,1.4,0, 0,1.1,0, .45,1.4,0, .45,1.4,.21, -.45,1.4,0, -.45,1.4,.21]}
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' vs '+b)
function tapered(){
  const left={id:'left',placement:'leftArm',points:[{x:-190,y:0},{x:190,y:0},{x:120,y:460},{x:-120,y:460}]}
  const panels=[left,mirrorPanel(left,'right')]
  const seams=panels.map(({id:panel})=>({a:{panel,edge:1},b:{panel,edge:3,start:1,end:0}}))
  return normalizePattern({kind:'custom',panels,seams,pins:[],spacing:16},'custom',true)
}

test('tapered panels turn with the posed forearm and mirror to the opposite side',()=>{
  const p=tapered()
  const place=arrangement(p,{body,frame})
  assert.equal(p.panels[1].placement,'rightArm')
  const left=place(p.panels[0]),right=place(p.panels[1])
  for(const y of [0,100,200,250,360,460]){
    const half=190-70*y/460
    for(const x of [-half,-half*.5,0,half*.5,half]){
      const a=left({x,y}),b=right({x:-x,y})
      close(a.x,-b.x);close(a.y,b.y);close(a.z,b.z)
      close(a.u,-b.u);close(a.v,b.v)
    }
  }
  const cuff=left({x:0,y:460})
  close(cuff.x,.45);close(cuff.y,1.4+.24/(2*Math.PI)+.005);close(cuff.z,.21)
  const mesh=meshPattern(p,{body,frame})
  const pos=i=>new Vector3().fromArray(mesh.positions,i*3)
  for(const [a,b] of mesh.seams)close(pos(a).distanceTo(pos(b)),0)
  for(let k=0;k<mesh.indices.length;k+=3){
    const [a,b,c]=mesh.indices.subarray(k,k+3)
    if([a,b,c].some(i=>-mesh.rest[2*i+1]<.38))continue
    const v=pos(a),normal=pos(b).sub(v).cross(pos(c).sub(v))
    const radial=new Vector3(v.x-Math.sign(v.x)*.45,v.y-1.4,0)
    assert.ok(normal.dot(radial)>0,'outward cuff triangle')
  }
})

test('the shirt example joins the caps to the torso before welding and preserves the draft',()=>{
  const p=normalizePattern(shirt,'shirt',true)
  const saved=structuredClone(p),item=createGarment('shirt',{pattern:p})
  const mesh=meshPattern(p,{body,frame,item})
  assert.deepEqual(p,saved)
  assert.ok(mesh.positions.every(Number.isFinite))
  const {input,maps:[map]}=garmentInput({anchor:[],triangles:[]},[[]],[{pattern:mesh,item,poses:[mesh.positions]}])
  assert.ok(decodeMotion(input.positions).every(Number.isFinite))
  for(const [i,j] of mesh.seams){
    assert.equal(map[i],map[j])
    if((mesh.panelIds[i]<2)!==(mesh.panelIds[j]<2))
      for(let k=0;k<3;k++)close(mesh.positions[i*3+k],mesh.positions[j*3+k])
  }
  assert.throws(()=>normalizePattern({...p,kind:'skirt'},'skirt',true),/arm placement/)
})
