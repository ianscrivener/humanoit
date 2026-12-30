// Stabilize compression on the palm side of each hinge. Anchoring patches
// to the source surface keeps pressure continuous as a bend is animated.
import {Quaternion,Vector3} from 'three'
import {digitSmoothing,digitNormals} from './smoothing.js'
import {topology,smooth} from '../math/mesh.js'
import {fingers,toes,controlsFor} from './controls.js'
import {createFootRig} from './foot-rig.js'
import {createToeContact} from './pads.js'

const band=(x,a,b)=>smooth(b,a,Math.abs(x))
// The crease needs room to shorten in the flexion plane, but averaging
// across that plane narrows the entire digit. Estimate where the plantar
// surface folds back against itself in material space. Use that same mask
// throughout a gesture so a near-contact cannot flicker across frames.
function toeClearance(data){
  const {anchor:p,jointNames,jointIds,offsets}=data
  const normal=digitNormals(data)
  const free=new Float32Array(p.length/3),owner=new Int8Array(free.length)
  const samples=[]
  // Interdigital contact is a separate constraint. Only the same digit
  // and the ball of the foot can form the opposed walls of this flexure.
  const digit=jointNames.map(name=>toes.indexOf(name.split('_')[0]))
  for(let k=0;k<p.length;k+=3){
    if(p[k+1]>.06||p[k+2]<.08)continue
    const i=k/3
    owner[i]=digit[jointIds[offsets[i]]]??-1
    free[i]=.007
    samples.push(k)
  }
  // Sweep each nearby pair once. Exclude the opposite side of the
  // same solid pad by checking that the normals face into the gap.
  samples.sort((a,b)=>p[a]-p[b])
  for(let a=0;a<samples.length;a++){
    const i=samples[a]
    for(let b=a+1;b<samples.length;b++){
      const j=samples[b],dx=p[j]-p[i]
      if(dx>.007)break
      const dy=p[j+1]-p[i+1],dz=p[j+2]-p[i+2]
      const distance2=dx*dx+dy*dy+dz*dz
      if(distance2>=.007**2)continue
      if(owner[i/3]>=0&&owner[j/3]>=0&&owner[i/3]!==owner[j/3])continue
      const dot=normal[i]*normal[j]+normal[i+1]*normal[j+1]+normal[i+2]*normal[j+2]
      if(dot>-.25)continue
      const facing=dx*(normal[i]-normal[j])+dy*(normal[i+1]-normal[j+1])+dz*(normal[i+2]-normal[j+2])
      if(facing<=0)continue
      const distance=Math.sqrt(distance2)
      free[i/3]=Math.min(free[i/3],distance)
      free[j/3]=Math.min(free[j/3],distance)
    }
  }
  // Keep the original smoothing in tight folds. Release the transverse
  // component gradually between 3 and 7 mm, retaining a little damping.
  for(const k of samples)free[k/3]=.8*smooth(.003,.007,free[k/3])
  return free
}

export function createFolds(data){
  const {anchor,jointNames,jointRotation,jointBase}=data
  const ring=digitSmoothing(data.topology??topology(anchor.length/3,data.triangles),data.edgeRotations)
  const p=new Vector3()
  const sides=['left','right'].map((side,h)=>{
    const sign=h?-1:1,tag=h?'_r':'_l'
    const patches=[]
    for(const id of ['hand',...fingers,...toes]){
      const wrist=id==='hand',hand=wrist||fingers.includes(id)
      for(const level of wrist?[0]:hand?[1,2,3]:[1,2]){
        if(id==='thumb'&&level===1)continue
        const index=jointNames.indexOf(wrist?'hand'+tag:id+'_0'+level+tag)
        const origin=new Vector3().fromArray(jointBase,3*index).multiplyScalar(.01)
        const inverse=new Quaternion().fromArray(jointRotation,4*index).conjugate()
        const radius=hand?[.052,.036,.018,.013][level]:level===1?.038:.021
        const width=hand?[.036,.020,.013,.011][level]:id==='bigtoe'?.021:.016
        const patch=[]
        for(let i=0;i<anchor.length;i+=3){
          if(Math.abs(anchor[i]-origin.x)>.048||Math.abs(anchor[i+1]-origin.y)>.048)continue
          p.fromArray(anchor,i).sub(origin).applyQuaternion(inverse).multiplyScalar(sign)
          const compression=hand?p.y:-p.y
          const mask=wrist?smooth(.006,.017,compression):
            hand&&level===1?smooth(-.010,-.002,compression):id==='littletoe'&&level===1?smooth(-.006,.001,compression):smooth(hand?-.003:-.002,hand?.004:.005,compression)
          const axial=hand&&level===1?p.x-.008:!hand&&level===1?p.x-.011:p.x
          const w=band(axial,radius*.48,radius)*band(p.z,width*.70,width)*mask
          if(w>0){
            const edge=id==='littletoe'&&level===1
              ?band(Math.abs(anchor[i])-.197,.002,.007)*band(anchor[i+2]-.133,.002,.008)*band(anchor[i+1]-.012,.003,.009)
              :0
            patch.push([i,w,edge])
          }
        }
        patches.push({id,level,hand,patch})
      }
    }
    return {side,patches,ball:jointNames.indexOf('ball'+tag),across:new Vector3(),resolve:createToeContact(data,sign)}
  })
  const source=new Float32Array(anchor.length),mask=new Float32Array(anchor.length/3)
  const active=new Uint32Array(mask.length)
  let compressed,strength
  let footRig,clearance
  // Gauss-Seidel relaxation with alternating sweep order. Extra plantar passes
  // approach the same target gradually as the whole-foot gesture rises.
  function relax(pos,i,amount){
    const k=i*3,w=mask[i],sum=ring(i,pos)
    const m=w/sum.count
    let x=source[k]*(1-w)+sum.x*m
    let y=source[k+1]*(1-w)+sum.y*m
    let z=source[k+2]*(1-w)+sum.z*m
    if(amount===undefined){
      pos[k]=x;pos[k+1]=y;pos[k+2]=z
      return
    }
    x-=pos[k];y-=pos[k+1];z-=pos[k+2]
    pos[k]+=x*amount;pos[k+1]+=y*amount;pos[k+2]+=z*amount
    return x*x+y*y+z*z
  }
  const turn=new Quaternion()
  return function finish(out,values,options={}){
    const {ground=true}=options
    const enhance=()=>{
      footRig??=createFootRig(data)
      return footRig(out,values,options)
    }
    if(!values)return out
    let n=0,leftCurl=0,rightCurl=0
    const contacts=[]
    for(const {side,patches,resolve} of sides){
      const c=controlsFor(values,side,'pose')
      if(!c)continue
      if(side==='left')leftCurl=smooth(8,50,c.toeCurl)
      else rightCurl=smooth(8,50,c.toeCurl)
      if(c.littletoeMtp>0||c.littletoeIp<0||c.toeCurl<0)contacts.push([resolve,c])
      const lateral=Math.max(...toes.map(id=>Math.abs(c[id+'Spread'])/7))
      for(const {id,level,hand,patch} of patches){
        let pressure,edgePressure=0
        if(id==='hand')pressure=smooth(28,49,c.wristFlex)
        else if(hand){
          const key=id==='thumb'?(level===2?'Mcp':'Ip'):['','Mcp','Pip','Dip'][level]
          const angle=c[id+key]+(level===1?Math.max(0,c[id+'Base']||0)*2.8:0)+c.grip*[0,.55,.71,.42][level]+(id==='index'?c.pinch*[0,.30,.53,.17][level]:0)
          pressure=id==='index'&&level===1?smooth(16,40,angle):smooth(level===3?28:24,level===3?47:46,angle)
        }else{
          const angle=(level===1?-c[id+'Mtp']:c[id+'Ip'])+Math.max(0,c.toeCurl)*.29
          const ball=Math.max(Math.abs(c.ballTurn)/8,Math.abs(c.ballFlex)/58,Math.abs(c.ballRoll)/10)
          const stretch=level===1?Math.max(c[id+'Mtp']/51,lateral):0
          // The outer plantar fold is already almost closed in the bind.
          // Let that pad yield as soon as flexion starts.
          const outer=id==='littletoe'&&level===1
          if(outer)edgePressure=.54*smooth(0,.65,Math.max(-c.littletoeSpread*5,c.ringtoeMtp))
          const plantar=outer?smooth(0,2.2,Math.max(angle,-c.littletoeSpread)):smooth(1,11,angle)
          pressure=Math.max(plantar,smooth(.19,.74,Math.max(stretch,level===1?ball:0)))
        }
        if(!pressure&&!edgePressure)continue
        // Let the compressed plantar rim yield further when the keyed
        // MTP and full-foot gesture close the same fold together.
        const tuck=!hand&&level===1
          ?smooth(12,21,-c[id+'Mtp']+c.toeCurl*.21)*smooth(0,30,c.plantarFolds):0
        for(const [k,weight,edge] of patch){
          const i=k/3,w=(.992+.0078*tuck)*weight*Math.max(pressure,edgePressure*edge)
          if(!w)continue
          if(!mask[i])active[n++]=i
          mask[i]=Math.max(mask[i],w)
        }
      }
    }
    if(!n&&!contacts.length)return enhance()
    const pos=out.positions
    for(let j=0;j<n;j++){
      const k=active[j]*3
      source[k]=pos[k];source[k+1]=pos[k+1];source[k+2]=pos[k+2]
    }
    for(let pass=0;pass<10;pass++){
      for(let j=0;j<n;j++)relax(pos,active[pass&1?n-1-j:j])
    }
    // When global curl stacks on a keyed bend the outer plantar
    // folds can close before the rest of the digit. Refine only the
    // compressed skin at these creases. Stop below 5 microns movement.
    if(leftCurl||rightCurl){
      compressed??=new Uint32Array(mask.length)
      strength??=new Float32Array(mask.length)
      let count=0
      for(let j=0;j<n;j++){
        const i=active[j],k=i*3
        const amount=anchor[k]>0?leftCurl:rightCurl
        if(!amount||mask[i]<.6)continue
        const x=Math.abs(anchor[k]),arc=anchor[k+2]+.38*(x-.146)
        const plantar=smooth(.14,.165,x)*smooth(.124,.147,arc)*smooth(.19,.17,arc)*smooth(.027,.014,anchor[k+1])
        if(!plantar)continue
        strength[i]=amount*plantar*smooth(.60,.96,mask[i])
        compressed[count++]=i
      }
      for(let pass=0;pass<24;pass++){
        let residual=0
        for(let j=0;j<count;j++){
          const i=compressed[pass&1?count-1-j:j]
          residual=Math.max(residual,relax(pos,i,strength[i]))
        }
        if(residual<.000005**2)break
      }
    }
    // Project the relaxation displacement, not the whole position,
    // onto the posed hinge plane. This preserves the local shaft width
    // as the foot rolls without changing the hand or the keyed skeleton.
    for(const {ball,across} of sides){
      if(ball>=0)across.set(0,0,1).applyQuaternion(turn.fromArray(out.rotations,4*ball)).normalize()
    }
    for(let j=0;j<n;j++){
      const i=active[j],k=i*3
      mask[i]=0
      if(anchor[k+1]>.06||anchor[k+2]<.08)continue
      clearance??=toeClearance(data)
      const {x,y,z}=sides[anchor[k]>0?0:1].across
      const amount=clearance[i]*(x*(source[k]-pos[k])+y*(source[k+1]-pos[k+1])+z*(source[k+2]-pos[k+2]))
      pos[k]+=amount*x;pos[k+1]+=amount*y;pos[k+2]+=amount*z
    }
    for(const [resolve,c] of contacts)resolve(out,c)
    if(!ground)return enhance()
    let floor=Infinity
    for(let i=1;i<pos.length;i+=3)floor=Math.min(floor,pos[i])
    if(floor){
      for(let i=1;i<pos.length;i+=3)pos[i]-=floor
      for(let i=1;i<out.joints.length;i+=3)out.joints[i]-=floor
    }
    return enhance()
  }
}
