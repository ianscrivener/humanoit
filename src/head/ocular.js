// Sculpt the periorbital region in the welded neutral frame. The general
// face sculpt deliberately masks this region out. Inputs are per side.
import {Matrix3,Vector3} from 'three'
import {HEAD,JOINTS,LEFT,RIGHT,LIDS} from './archive.js'

export const ocularControls=[
  ['globeOut','Globe spacing'],['globeUp','Globe height'],['globeDepth','Globe depth'],
  ['irisHeight','Iris vertical position'],
  ['lidUpper','Upper lid lift'],['lidLower','Lower lid lift'],
  ['lidFoldHeight','Crease height'],['lidFold','Crease depth'],['lidHood','Upper lid hood'],['lidPad','Lower lid roll'],
  ['orbitalFullness','Under-eye volume'],['tearTrough','Tear trough'],['cornerFold','Inner corner fold'],
  ['innerCanthus','Inner corner height'],['outerCanthus','Outer corner height'],
  ['canthalSpan','Eye corner width']
].map(([id,label])=>({id,label}))

const sat=x=>Math.max(0,Math.min(1,x))
const smooth=x=>{const u=sat(x);return u*u*(3-2*u)}
const bell=x=>Math.exp(-x*x)
const weight=x=>Math.min(1,Math.max(-1,(Number(x)||0)*.01))

// Neutral lash lines in template millimetres above 1600, u from the pupil.
export const lashLine={upper:u=>13.44-.029*u*u+.031*u,lower:u=>2.39+.020*(u-2)**2}

export function ocularFit(db,anchor){
  const m=db.fit
  const inverse=new Matrix3().set(m[0],m[1],m[2],m[4],m[5],m[6],m[8],m[9],m[10]).invert()
  const v=new Vector3(),sides=['left','right']
  const regions=sides.map((side,k)=>{
    const sign=k?-1:1,from=k?RIGHT:LEFT,to=k?LIDS:RIGHT
    const joints=new Set(db.skinIds.subarray(db.skinOffsets[from],db.skinOffsets[to]))
    // The rotational pivot is the parent of the weighted globe joint.
    for(const id of [...joints])joints.add(db.parents[id])
    const points=[]
    for(let i=0;i<HEAD;i++){
      const j=i*3,x=sign*anchor[j]*1000,y=anchor[j+1]*1000-1600,z=anchor[j+2]*1000
      if(x<9||x>61||y< -21||y>32||z<75||!db.mask[i])continue
      const u=x-32
      // Follow the curved neutral lash lines. Keep the medial and temporal
      // attachments in place when opening a lid or changing the fold.
      const top=lashLine.upper(u),bottom=lashLine.lower(u)
      const upper=y-top,lower=bottom-y
      const edge=smooth((x-9)/8)*smooth((61-x)/12)*smooth((z-75)/18)
      const span=smooth((14-Math.abs(u))/6)*edge
      const support=smooth((1.38-((u/21)**2+((y-8)/14)**2))/.88)*edge
      const fold=span*bell((upper-4)/1.23)
      const height=span*bell((upper-4.25)/3.68)*smooth((upper-1)/2.8)
      const hood=span*bell((upper-5.8)/2.8)
      const pad=span*bell((lower-2.15)/2.12)
      const volume=edge*bell((x-35)/13)*bell((lower-6)/4.7)
      const trough=edge*bell((x-25)/9)*bell((lower-7.6-.44*(x-25))/2.6)
      const inner=edge*bell((x-19.7)/3.4)*bell((y-7.4)/5.1)
      const up=span*bell(Math.max(0,upper)/3.4)*smooth((y-8)/3)
      const down=span*bell(Math.max(0,lower)/3.5)*smooth((8-y)/3)
      const medial=bell((x-17)/7.8)*bell((y-5)/8)*edge
      const lateral=bell((x-45)/9)*bell((y-8)/9)*edge
      points.push({i,u,y,medial,lateral,support,fold,height,hood,pad,volume,trough,inner,up,down})
    }
    return {side,sign,from,to,joints,points}
  })
  function add(out,index,x,y,z){
    v.set(x,y,z).applyMatrix3(inverse).multiplyScalar(.1)
    out[index]+=v.x;out[index+1]+=v.y;out[index+2]+=v.z
  }
  return (base,settings)=>{
    let rest=base
    const mobile=[]
    for(const {side,sign,from,to,joints,points} of regions){
      const controls=settings?.[side]
      if(!controls||!ocularControls.some(c=>weight(controls[c.id])))continue
      if(rest===base)rest=base.slice()
      const kBlink=db.raw.indexOf(side==='left'?'eyeBlinkL':'eyeBlinkR')
      const get=id=>weight(controls[id])
      const dx=1.65*get('globeOut'),dy=1.45*get('globeUp'),dz=1.8*get('globeDepth')
      // Unlike globe height, the opening stays at the same height. Move
      // the entire eye and its pivot, letting the lid surface follow in Z.
      const iris=1.25*get('irisHeight')
      if(dx||dy||dz||iris){
        // Move the pivot and pupil joints as well as both rest surfaces.
        // Otherwise gaze rotates the translated eye around its old centre.
        for(const i of joints)add(rest,i*3,sign*dx,dy+iris,dz)
        for(let i=from;i<to;i++)add(rest,(JOINTS+i)*3,sign*dx,dy+iris,dz)
      }
      const height=get('lidFoldHeight'),crease=get('lidFold'),cover=get('lidHood'),roll=get('lidPad')
      const bag=get('orbitalFullness'),hollow=get('tearTrough'),corner=get('cornerFold')
      const inside=get('innerCanthus'),outside=get('outerCanthus'),span=get('canthalSpan')
      const upper=get('lidUpper'),lower=get('lidLower')
      for(const p of points){
        const i=(JOINTS+p.i)*3
        const inner=corner*p.inner
        // Lids follow an offset globe partway in-plane. The residual
        // tangential motion changes depth along the slope of the sphere.
        const z=p.support*(dz+(.50*p.u*dx+(p.y-9)*(.5*dy+iris))/13)
        const relief=-.85*p.fold*crease+.96*p.hood*cover+1.05*p.pad*roll
          +1.48*p.volume*bag-1.28*p.trough*hollow+.64*inner
        add(rest,i,sign*(.50*p.support*dx+1.12*inner),.5*p.support*dy+2.66*p.height*height-.86*p.hood*cover-.35*inner,z+relief)
        // The corners stay attached during a blink. Reduce the extra travel
        // along the lid margin as the authored closure takes over.
        const vertical=(inside>0?.62:1.9)*inside*p.medial+2.45*outside*p.lateral
        const lateral=span*(1.8*p.lateral-1*p.medial)
        const depth=-(vertical*(p.y-9)+lateral*p.u)/22
        const lift=1.95*upper*p.up+1.42*lower*p.down
        if(vertical||lateral)add(rest,i,sign*lateral*.27,vertical*.27,depth*.27)
        if(lift||vertical||lateral)mobile.push([i,kBlink,lift+.73*vertical,.73*depth-lift*(p.y-9)/13,.73*sign*lateral])
      }
    }
    if(!mobile.length)return {rest,open:rest}
    const open=rest.slice()
    for(const [i,,y,z,x] of mobile)add(open,i,x,y,z)
    return {rest,open,mobile}
  }
}
