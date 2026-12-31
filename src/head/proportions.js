// Head proportions the region model cannot reach: the height and width of the
// cranial vault, the length of the lower face, and the set of the ears.
// Each control is a smooth field in the calibrated head frame (mm, X outward,
// Y from the 1600 mm eye line, Z forward), bounded to its own region. Skin,
// dental mesh and facial joints sample the same field, so the arches stay in
// the lips and the rig keeps its pivots. Hair roots follow the scalp.
import {Matrix3,Vector3} from 'three'
import {HEAD,LEFT,JOINTS} from './archive.js'
import {mirrorVertex} from './symmetry.js'

export const proportionControls=[
  ['crownHeight','Crown height'],['crownWidth','Upper skull width'],
  ['lowerFaceLength','Lower face length'],
  ['earFlare','Ear protrusion'],['earScale','Ear size'],['earLift','Ear height']
]
// Travel at the end of each slider.
const CROWN=16,WIDTH=8,LOWER=10,FLARE=22*Math.PI/180,SCALE=.3,LIFT=7
const keys=proportionControls.map(([id])=>id)
const ramp=x=>x<=0?0:x>=1?1:x*x*(3-2*x)
const read=x=>Math.max(-1,Math.min(1,(Number(x)||0)/100))
// Template landmarks: subnasale, lip seam, chin, tragus, lobe.
const SUBNASALE=17148,SEAM=12691,CHIN=16958,TRAGUS=22111,LOBE=4384

export function proportionFit(db,anchor){
  const m=db.fit
  const inverse=new Matrix3().set(m[0],m[1],m[2],m[4],m[5],m[6],m[8],m[9],m[10]).invert()
  const skin=i=>[anchor[3*i]*1000,anchor[3*i+1]*1000-1600,anchor[3*i+2]*1000]
  function position(a,i){
    const x=a[i],y=a[i+1],z=a[i+2]
    const axis=j=>10*(x*m[j]+y*m[j+1]+z*m[j+2]+m[j+3])
    return [axis(0),axis(4)-1600,axis(8)]
  }
  let rows,ears
  function build(){
    // Every moved element: index into the delta, position, left blend.
    rows=[]
    for(let i=0;i<HEAD;i++)if(db.mask[i]>0)rows.push([3*(JOINTS+i),...skin(i)])
    for(let i=HEAD;i<LEFT;i++)rows.push([3*(JOINTS+i),...position(db.native,3*i)])
    // Joints up to 85 belong to the body. They place the head as a whole.
    for(let j=86;j<JOINTS;j++)rows.push([3*j,...position(db.bindOrigin,3*j)])
    const [,ys]=skin(SUBNASALE),[,ym]=skin(SEAM),[,yc]=skin(CHIN)
    // The vault is measured from the middle of the head at ear height.
    const centre=[0,skin(TRAGUS)[1]+18,skin(TRAGUS)[2]-8]
    for(const row of rows){
      const [,x,y,z]=row
      const dy=y-centre[1],dz=z-centre[2],r=Math.hypot(x,dy,dz)||1,rise=dy/r
      // Full on top, none at the hairline, the ears or the nape.
      const dome=ramp((rise-.3)/.66)
      // Widest above the ears, fading toward the temples and the top.
      const side=ramp((rise-.02)/.55)*ramp((1.02-rise)/.3)*ramp((72-z)/50)*ramp(Math.abs(x)/45)
      // Philtrum and chin stretch. The mouth and both arches travel as a block.
      const stretch=.35*ramp((ys-y)/(ys-ym-6))+.65*ramp((ym-10-y)/(ym+2-yc))
      const lower=stretch*ramp((y-yc+60)/40)*ramp((z-15)/45)
      row.push(ramp((x+9)/18),dome,side*Math.sign(x),lower)
    }
    // An ear turns about the line where it meets the head.
    ears=[db.byName.ear_L,db.byName.ear_R].map((patch,k)=>{
      const flip=k?-1:1,tragus=skin(k?mirrorVertex(db,TRAGUS):TRAGUS),lobe=skin(k?mirrorVertex(db,LOBE):LOBE)
      const axis=new Vector3(tragus[0]-lobe[0],tragus[1]-lobe[1],tragus[2]-lobe[2]).normalize()
      const list=[]
      if(patch)for(let n=0;n<patch.ids.length;n++){
        const id=patch.ids[n],w=patch.weights[n]
        if(w<=0||(id<JOINTS&&id<86)||(id>=JOINTS&&db.mask[id-JOINTS]<=0))continue
        const p=id<JOINTS?position(db.bindOrigin,3*id):skin(id-JOINTS)
        list.push(3*id,ramp(w),p[0]-tragus[0],p[1]-tragus[1],p[2]-tragus[2])
      }
      return {flip,axis,list:Float32Array.from(list)}
    })
  }
  const v=new Vector3(),r=new Vector3()
  return (base,settings)=>{
    if(!settings)return base
    const a=keys.map(k=>read(settings.left?.[k])),b=keys.map(k=>read(settings.right?.[k]))
    if(!a.some(Boolean)&&!b.some(Boolean))return base
    if(!rows)build()
    const out=base.slice()
    if(a[0]||a[1]||a[2]||b[0]||b[1]||b[2])for(const [index,,,,left,dome,side,lower] of rows){
      const w=k=>left*a[k]+(1-left)*b[k]
      const dx=WIDTH*side*w(1),dy=CROWN*dome*w(0)-LOWER*lower*w(2)
      if(!dx&&!dy)continue
      v.set(dx,dy,0).applyMatrix3(inverse).multiplyScalar(.1)
      out[index]+=v.x;out[index+1]+=v.y;out[index+2]+=v.z
    }
    ears.forEach(({flip,axis,list},k)=>{
      const [, , ,flare,scale,lift]=k?b:a
      if(!flare&&!scale&&!lift)return
      for(let n=0;n<list.length;n+=5){
        const w=list[n+1]
        r.set(list[n+2],list[n+3],list[n+4])
        // The free edge lies behind the axis. Positive flare swings it outward.
        v.copy(r).applyAxisAngle(axis,-flip*FLARE*flare*w).multiplyScalar(1+SCALE*scale*w).sub(r)
        v.y+=LIFT*lift*w
        v.applyMatrix3(inverse).multiplyScalar(.1)
        const index=list[n]
        out[index]+=v.x;out[index+1]+=v.y;out[index+2]+=v.z
      }
    })
    return out
  }
}
