import {Vector3} from 'three'
import {clamp,smooth} from '../math/mesh.js'
import {toes} from './controls.js'
import {fittedHeads,footAxes,footLinks} from '../dynamics/arch-load.js'

const v=(...xyz)=>new Vector3(...xyz)
const at=(p,i)=>v().fromArray(p,3*i)
const cuneiform=['medialCuneiform','intermediateCuneiform','lateralCuneiform']
const ray=i=>'metatarsal'+(i+1)
const toLocal=(axes,p)=>v(p.dot(axes.out),p.dot(axes.up),p.dot(axes.forward))

// Extract only one foot in its material frame. Never write into the
// editor's mesh, even when switching sides or adjusting the load.
export function archFoot(body,rest,index){
  const joint=name=>body.jointNames.indexOf(name+(index?'_r':'_l'))
  const foot=joint('foot'),ball=joint('ball')
  if(foot<0||ball<0)throw new Error('Arch load needs ankle and ball joints')
  const ankle=at(rest.joints,foot),pivot=at(rest.joints,ball)
  const axes=footAxes(ankle,pivot,index),span=axes.length
  const point=(array,i)=>toLocal(axes,at(array,i).sub(ankle))
  const heads=fittedHeads(toes.map(t=>{
    const i=joint(t+'_01')
    return i<0?null:point(rest.joints,i)
  }),span)
  const width=heads?clamp(1.35*(heads[4].x-heads[0].x),span*.45,span*1.12):axes.width
  const sign=index?-1:1
  const map=new Int32Array(body.anchor.length/3).fill(-1)
  const samples=[],xyz=[],triangles=[]
  let floor=Infinity
  for(let i=0;i<map.length;i++){
    const y=body.anchor[3*i+1]
    if(sign*body.anchor[3*i]<=0||y>.143)continue
    const p=point(rest.positions,i)
    map[i]=samples.length
    samples.push({p,fade:smooth(.136,.068,y)})
    xyz.push(p.x*sign,p.y,p.z)
    floor=Math.min(floor,p.y)
  }
  const tri=body.triangles
  for(let i=0;i<tri.length;i+=3){
    const a=map[tri[i]],b=map[tri[i+1]],c=map[tri[i+2]]
    if(a>=0&&b>=0&&c>=0)triangles.push(a,b,c)
  }
  if(!triangles.length)throw new Error('No foot surface available')
  const height=clamp(-floor,.32*span,.92*span)
  const model=footLinks({span,width,height,heads})
  // Fit the unloaded height locally; the heel may sit lower than any
  // of the rays. Reduced meshes fall back to the common sole plane.
  for(const pad of model.pads){
    let bottom=Infinity
    for(const {p} of samples)
      if((p.x-pad.x)**2+(p.z-pad.z)**2<(.1*span)**2)bottom=Math.min(bottom,p.y)
    if(Number.isFinite(bottom))pad.y=bottom
  }
  const restMesh=new Float32Array(xyz)
  // Overlapping weights bridge the two columns and the five rays. The
  // digit joints remain in their rest pose relative to the ball.
  for(const sample of samples){
    const {p,fade}=sample
    const t=p.z/span,side=p.x/width
    const lateral=smooth(.005,.28,side)
    const rear=smooth(.37,.025,t)
    const talus=rear*smooth(-.62,-.18,p.y/model.height)
    const mid=(1-rear)*smooth(.68,.34,t)
    const distal=1-rear-mid,bridge=smooth(.72,.395,t)*(1-lateral)
    const part=[]
    function use(key,w){
      if(w>1e-6)part.push({key,w:w*fade})
    }
    use('talus',talus);use('calcaneus',rear-talus)
    use('navicular',mid*(1-lateral));use('cuboid',mid*lateral)
    if(distal>0){
      const l=clamp((t-.3)/.65,0,1)
      const w=model.head.map((h,j)=>{
        const x=h.x*l+(j-2)*.128*width*(1-l)
        return Math.exp(-(((p.x-x)/(width*(.145+.052*(1-l))))**2))
      })
      const total=w.reduce((a,b)=>a+b)||1
      for(let j=0;j<5;j++){
        const r=w[j]*distal/total
        const b=j<3?bridge:0
        use(ray(j),r*(1-b))
        if(b)use(cuneiform[j],r*b)
      }
    }
    sample.part=part
  }
  function deform(links){
    const tmp=v(),delta=v(),xyz=restMesh.slice()
    for(const [i,{p,part}] of samples.entries()){
      delta.set(0,0,0)
      for(const {key,w} of part){
        const link=links[key]
        tmp.copy(p).applyQuaternion(link.rotation).add(link.shift).sub(p)
        delta.addScaledVector(tmp,w)
      }
      xyz[3*i]+=delta.x*sign
      xyz[3*i+1]+=delta.y
      xyz[3*i+2]+=delta.z
    }
    return xyz
  }
  return {model,restMesh,triangles,deform,sign}
}
