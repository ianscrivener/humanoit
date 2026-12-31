// Distances in mm on the welded template. Each row is a local movement
// field, with a center, three falloff distances, and a translation at center.
// X is outward. Paired fields overlap smoothly at the facial midline.
import {Matrix3,Vector3} from 'three'
import {cheekControls,createCheekVolume} from './cheek-volume.js'
import {lipProfiles,lipSection,limitLipProfiles} from './lip-shape.js'
import {supportControls} from './support.js'
import {structure} from './jaw.js'
import {ocularControls} from './ocular.js'
import {proportionControls} from './proportions.js'
import {HEAD,JOINTS} from './archive.js'

const shapes={
  Brows:[
    ['rimDepth','Orbital rim support',[35,22,108,27,19,24,0,0,3.4]]
  ],
  Outline:[
    ['glabellaDepth','Between brows',[0,20,119,15,15,18,0,0,6.5]],
    ['foreheadPlane','Forehead depth',[0,44,116,47,35,33,0,0,10.5]],
    ['foreheadRound','Forehead curvature',[0,53,113,48,28,25,0,0,5],[0,32,117,41,16,20,0,0,-1]],
    ['templeCurve','Temple fullness',[64,34,66,21,34,40,4,0,1]],
    ['upperWidth','Upper cheek width',[65,-13,77,24,25,39,5,0,0]],
    ['taper','Lower face taper',[46,-81,83,28,27,49,-6,0,0],[28,-97,99,21,18,27,-2,0,0]],
    ['jawFlare','Jaw flare',[62,-66,48,20,29,29,6,-1,0]],
    ['jawSlope','Jawline slope',[46,-87,76,22,23,33,0,6,0],[23,-101,94,17,18,29,0,-2,0]],
    ['jawSet','Jaw contour projection',[24,-89,91,53,30,50,0,0,5]],
    ['underJaw','Under-jaw lift',[0,-116,66,43,20,38,0,5,0]]
  ],
  'Upper jaw':[
    // Separate inclinations on either side of the subnasale. The common
    // nasal base translation and upper arch projection remain independent.
    ['columellaTilt','Nose base tilt',[0,-37,132,9,6,10,0,2.65,-.6],[0,-26,142,9,6,8,0,-.65,.4]],
    ['philtrumSlope','Upper lip inclination',[0,-46,126,11,6,10,0,0,-1.95],[0,-57,128,13,5,8,0,0,.85]],
    ['upperEversion','Upper lip curvature',[0,-59,129,13,3.6,7,0,0,1.75],[0,-54,129,11,3.4,8,0,0,-.7]],
    ['maxillaSpan','Maxillary width',[23,-38,111,21,21,23,3.4,0,0]],
    ['malarShelf','Cheek support',[37,-29,108,19,13,21,.8,1.6,3.2]],
    ['paranasal','Beside nose',[16,-38,119,10,12,15,0,0,2.6]],
    ['canineHollow','Canine hollow',[23,-48,114,9,10,14,0,0,-2.1]],
    ['alveolarCurve','Upper lip support',[9,-53,125,14,8,15,0,.35,1.9],[20,-56,117,8,9,13,0,0,-.85]],
    ['upperLipSpan','Upper mouth width',[20,-53,120,13,10,18,2.3,0,0]]
  ],
  'Lower jaw':[
    ['jawBorder','Jawline definition'],
    ['neckSide','Side of throat',[47,-123,34,14,16,16,7.5,0,2]],
    ['throatPlane','Upper neck depth',[36,-117,44,24,17,18,0,0,5.2]],
    ['chinFloor','Chin underside fullness',[13,-111,83,22,10,18,0,-3.6,0]],
    ['upperNeck','Upper neck width',[42,-110,41,19,22,24,5,0,0]],
    ['neckTaper','Neck taper below jaw'],
    ['neckJunction','Jaw to neck transition',[42,-104,46,17,19,24,-4,1,-1],[28,-111,61,17,16,16,-1,3,-1]],
    ['chinFold','Lip to chin transition',[0,-78,119,19,6,11,0,1.1,-1.5],[0,-88,119,20,9,13,0,0,1.9]],
    ['ramusHeight','Ramus contour height',[57,-72,47,19,23,26,0,-4.8,0]],
    ['ramusLean','Ramus tilt',[56,-75,52,17,23,28,0,0,4.4],[59,-43,39,15,13,18,0,0,-1.3]],
    ['angleSpan','Jaw corner width',[54,-80,55,16,14,24,4.6,0,0]],
    ['gonialAngle','Corner angle',[54,-82,53,16,17,19,1,-3.1,-1.3],[40,-95,80,15,13,19,0,2,0]],
    ['masseter','Jaw muscle fullness',[54,-58,69,13,23,24,3.8,0,1]],
    ['mandibleBow','Jaw body curvature',[37,-94,84,17,13,20,2.5,-3.6,0]],
    ['preJaw','Contour beside chin',[25,-99,98,11,13,19,1.75,-2.4,1.4]],
    ['chinBaseArc','Chin base curve',[13,-106,101,10,12,19,0,2.4,0],[0,-107,107,9,12,15,0,-1.5,0]],
    ['throatSet','Throat setback',[0,-118,66,32,16,18,0,1.1,-4.4]],
    ['submentalCurve','Under-chin curve',[0,-110,86,26,11,16,0,3.1,0],[0,-111,105,17,10,10,0,-.85,0]]
  ],
  Cheeks:[
    ['cheekPeak','Cheekbone width',[53,-22,100,17,19,21,3.4,0,1.4]],
    ['cheekLift','Cheek apex height',[47,-26,103,24,21,28,0,4.5,0]],
    ['apple','Front cheek volume',[33,-25,110,20,19,23,.5,0,4.5]],
    ['hollow','Cheek hollow',[51,-49,91,20,23,24,-3,0,-3.6]],
    ['lowerPad','Lower cheek volume',[40,-65,103,22,19,20,2.5,0,3.4]],
    ['cheekCurve','Cheek to chin curvature'],
    ['smileLine','Smile fold',[24,-46,116,6,11,13,0,0,-1.4],[29,-55,110,6,11,13,0,0,-1.3]],
    ['dimple','Dimple depth',[31,-61,109,6,7,12,0,0,-2.1]]
  ],
  Chin:[
    ['chinPad','Chin pad fullness',[0,-94,117,20,12,17,0,0,3.6]],
    ['chinSquare','Chin squareness',[17,-102,102,15,15,26,2.8,-3,1.2]],
    ['chinPoint','Chin point',[0,-109,105,15,18,27,0,-4,1],[14,-104,103,15,14,20,-1.5,1,0]],
    ['chinRise','Chin base height',[0,-109,95,32,20,36,0,5,0]],
    ['chinCleft','Central cleft',[0,-96,118,5,9,13,0,0,-1.6]],
    ['chinGroove','Fold below lip',[0,-80,119,18,6,14,0,0,-2.2]],
    ['chinTilt','Chin angle',[0,-103,106,24,14,21,0,0,3],[0,-88,117,21,11,17,0,0,-1.5]]
  ],
  Nose:[
    ['bridgeSpan','Bridge width',[6,-10,123,7,16,16,1.8,0,0]],
    ['dorsum','Bridge curvature',[0,-14,135,10,10,15,0,0,2.6]],
    ['supratip','Dip above tip',[0,-21,139,9,6,11,0,0,-1.5]],
    ['tipSpan','Tip width',[5,-28,137,6,8,12,1.8,0,0]],
    ['tipRound','Tip projection',[0,-28,141,10,8,10,0,0,2.6]],
    ['tipLift','Tip height',[0,-28,139,12,11,13,0,3,0]],
    ['wingFlare','Wing flare',[17,-32,121,8,9,11,2.5,0,1]],
    ['rimLift','Nostril rim height',[11,-36,123,7,6,10,0,1.9,0]],
    ['rimCover','Nostril coverage',[8,-34,130,5.8,5.5,6,0,-2.2,1.05],[10,-38,120,6,5,5,0,.9,0]],
    ['tipBase','Tip underside',[0,-35,136,9,6,8,0,-1.8,1.5]],
    ['nostrilSpan','Nostril opening',[13,-37,122,5,6,9,1,0,0],[6,-37,125,5,5,8,-.85,0,0]],
    ['septum','Columella drop',[0,-39,128,6,7,11,0,-2,0]],
    ['alarSpan','Nasal wing span',[19,-31,123,11,12,16,4.2,0,0]],
    ['nasalDrop','Lower nose position',[0,-36,130,23,19,27,0,-4.7,0]],
    ['noseBase','Nasal base depth',[0,-39,125,15,9,15,0,0,2.6]]
  ],
  Lips:[
    ['lipSpan','Lip corner span',[26,-64,112,15,12,18,4.6,0,0]],
    ['lipLevel','Lip seam height',[0,-63,119,36,16,26,0,3.6,0]],
    ['bow','Cupid’s bow',[6,-55,128,5,5,10,0,1.6,.25],[0,-56,129,4,5,10,0,-1,0]],
    ['bowWidth','Bow width',[6,-55,128,7,7,15,2,0,0]],
    ['philtrum','Philtrum depth',[0,-49,127,4,7,11,0,0,-1.35]],
    ['upperRoll','Upper lip roll',[0,-59,128,16,5,11,0,.5,2],[15,-60,124,9,5,8,0,.25,.8]],
    ['upperEdge','Upper lip height',[0,-55,128,19,6,14,0,2.3,0]],
    ['upperArc','Upper lip sides',[15,-58,124,8,5,11,0,1.7,.3]],
    ['lipPeak','Centre tubercle',[0,-62,127,7,5,8,0,-1.2,1.4]],
    ['sealArc','Lip seam curve',[0,-64,123,14,5,14,0,1.6,0],[16,-64,117,9,6,14,0,-.8,0]],
    ['lowerRoll','Lower lip roll',[0,-69,126,17,6,12,0,-.45,2.3]],
    ['lowerEdge','Lower lip height',[0,-74,124,20,7,14,0,-2.5,0]],
    ['lowerPadLip','Lower lip sides',[13,-70,123,8,6,11,0,-1.5,1]],
    ['cornerRise','Corner curve',[24,-65,111,10,9,14,0,2.8,0]],
    ['cornerInset','Corner depth',[24,-65,111,11,12,14,0,0,-2.7]],
    ['cornerSpan','Corner width',[24,-65,111,14,12,18,3.1,0,0]],
    ...lipProfiles
  ]
}
export const anatomy=Object.fromEntries(Object.entries(shapes).map(([name,rows])=>[name,rows.map(([id,label])=>({id,label}))]))
for(const [region,items] of Object.entries(structure)){
  anatomy[region].unshift(...items.map(([id,label])=>({id,label,structural:true})))
}
anatomy.Cheeks.push(...cheekControls.map(([id,label])=>({id,label})))
anatomy.Eyes=ocularControls
for(const [region,rows] of Object.entries(supportControls)){
  anatomy[region]=rows.map(([id,label])=>({id,label,frame:region==='Skeleton',
    paired:['archCant','archYaw','archAdvance','maxillaAdvance','maxillaLift','maxillaPitch','mandibleAdvance','chinShift','pivotHeight','pivotDepth','openingGlide','sideGlide'].includes(id)}))
}
// Whole-head proportions are set by hand. The reference solver leaves them alone.
anatomy['Head shape']=proportionControls.map(([id,label])=>({id,label,structural:true,manual:true}))
anatomy.Brows.unshift(...[
  ['browInnerY','Inner lift'],['browOuterY','Outer lift'],['browPeakY','Brow lift / lower'],['browSpan','Lateral movement']
].map(([id,label])=>({id,label})))
anatomy.Brows.push(...[
  ['hairStart','Inner end spacing'],['hairEnd','Tail length'],['hairApex','Arch position'],
  ['hairHead','Inner end height'],['hairDip','Inner brow slope'],['hairPeak','Arch lift'],['hairBend','Arch sharpness'],['hairTail','Hair tail drop'],
  ['hairInnerWidth','Inner thickness'],['hairMidWidth','Arch thickness'],['hairOuterWidth','Tail thickness'],
  ['hairBodyY','Body height'],['hairBrush','Upright growth'],['hairTuft','Clumping'],
  ['hairGauge','Strand thickness'],['hairFan','Tail spread'],['hairSpread','Follicle spread']
].map(([id,label])=>({id,label,groom:true})))
function controlValue(id,value){
  const x=Math.max(-100,Math.min(100,Number(value)||0))
  // Protect the nasal base when the upper lip is raised to show teeth.
  return id==='philtrumSlope'&&x< -65 ? -65+22*Math.tanh((x+65)/22) : x
}
const ease=x=>x<=0?0:x>=1?1:x*x*(3-2*x)
// Extra relief in the calibrated neutral frame, before expression, blink and
// user smoothing. The paired crest softens the outer edge of each crease.
// Keep these fields off the lid margin, mouth interior and nostrils.
const bell=x=>Math.exp(-x*x)
function ageFolds(x,y,z){
  const groove=d=>.42*bell((d-4)/4)-bell(d/2.4)
  const brow=y-1.8*Math.cos(x*.15)+.002*x*x
  const forehead=ease((z-76)/21)*ease((52-x)/25)*
    (.85*groove(38-brow)+.74*groove(48-brow)+.52*groove(58-brow))
  const frown=.78*groove(x-4-.21*(y-24))*bell((y-25)/9)
  const smile=1.93*groove(x-24+.56*(y+44)+.007*(y+44)**2)*bell((y+46)/14)
  const corner=1.51*groove(x-28+.22*(y+69))*bell((y+72)/11)
  const outerEye=ease((x-46)/8)*ease((65-x)/9)*ease((z-68)/19)*
    (.76*groove(y-6+.62*(x-48))+.51*groove(y-9+.15*(x-48)))
  return forehead+outerEye+ease((z-95)/16)*(frown+smile+corner)
}
const foldField=['ageFolds']
export function createAnatomy(db,anchor){
  const volume=createCheekVolume(db,anchor)
  const m=db.fit
  const inv=new Matrix3().set(m[0],m[1],m[2],m[4],m[5],m[6],m[8],m[9],m[10]).invert()
  const cache=new Map()
  function field([id,,...lobes]){
    if(cache.has(id))return cache.get(id)
    const profile=typeof lobes[0]==='function'?lobes.shift():null
    const values=[],v=new Vector3()
    for(let i=0;i<HEAD;i++){
      if(db.mask[i]<=0)continue
      const j=3*i,X=anchor[j]*1000,x=Math.abs(X),y=anchor[j+1]*1000-1600,z=anchor[j+2]*1000
      // The neck spans the front and back of the template. Give it
      // its own falloff below the jaw and fade out before the collar seam.
      if(id==='neckTaper'){
        const side=ease((x-12)/30)*ease((87-x)/20)*ease((43-z)/24)*ease((z+60)/40)
        const upper=ease((-46-y)/32)*ease((y+112)/30)
        const base=ease((-105-y)/16)*ease((y+160)/35)
        const width=X*side*(.105*base-.12*upper)
        if(width){
          // The head-to-body mask attenuates the nape more than the
          // upper neck. Limit compensation near the welded boundary.
          v.set(width,0,0).applyMatrix3(inv).multiplyScalar(.001/Math.max(.32,db.mask[i]))
          values.push(j+3*JOINTS,ease((X+9)/18),v.x,v.y,v.z)
        }
        continue
      }
      if(z<0||y< -155||y>130)continue
      // Protect eyelids, mouth interior at depth, the ears and neck seam.
      const socket=ease((((x-32)/22)**2+((y-8)/14)**2+((z-106)/18)**2-1)*.8)
      const guard=id==='foreheadPlane'?ease((y-12)/20):socket
      const mask=guard*ease((z-8)/30)*ease((y+147)/27)
      if(!mask)continue
      v.set(0,0,0)
      if(id==='ageFolds')v.z=ageFolds(x,y,z)
      // Round the diagonal turn beside the chin. Move material from
      // the ridge to its flanks, keeping the mouth and jaw edge fixed.
      if(id==='cheekCurve'){
        const d=(x-35-.58*(y+79))/9
        const w=ease((x-20)/10)*ease((59-x)/13)*ease((z-81)/16)*
          ease((-y-43)/22)*ease((y+104)/17)
        const bend=w*(2*d*d-1)*Math.exp(-d*d)
        v.set(.38*bend,-.16*bend,.86*bend)
      }
      if(profile){
        const section=lipSection(anchor,x,y,z)
        if(!section)continue
        profile(section,v)
        v.multiplyScalar(section.weight)
      }
      // The mandibular border runs obliquely from the angle to the
      // chin. Add support above it and tuck the tissue on its underside.
      // Fall off before the ears, mouth interior and central throat.
      if(id==='jawBorder'){
        const d=-y-52-.47*z
        const w=ease((z-26)/25)*ease((111-z)/20)*ease((x-12)/18)
        const rim=Math.exp(-((d/10)**2)),below=Math.exp(-(((d-15)/11)**2))
        v.set(w*(2.4*rim-3.1*below),w*(2.4*below-.9*rim),w*.8*rim)
      }
      for(const [cx,cy,cz,rx,ry,rz,dx,dy,dz] of lobes){
        const d=((x-cx)/rx)**2+((y-cy)/ry)**2+((z-cz)/rz)**2
        if(d>=10)continue
        const w=Math.exp(-d)*ease((10-d)/3)
        v.x+=dx*w;v.y+=dy*w;v.z+=dz*w
      }
      if(v.lengthSq()<1e-10)continue
      v.x*=Math.tanh(X/4)
      v.applyMatrix3(inv).multiplyScalar(.001*mask)
      values.push(j+3*JOINTS,ease((X+9)/18),v.x,v.y,v.z)
    }
    const a=Float32Array.from(values)
    cache.set(id,a)
    return a
  }
  return (base,settings)=>{
    if(!settings)return base
    let out=base
    const left=limitLipProfiles(settings.left),right=limitLipProfiles(settings.right)
    function apply(row,l,r){
      if(!l&&!r)return
      if(out===base)out=base.slice()
      const a=field(row)
      for(let k=0;k<a.length;k+=5){
        const j=a[k],w=r+a[k+1]*(l-r)
        out[j]+=a[k+2]*w
        out[j+1]+=a[k+3]*w
        out[j+2]+=a[k+4]*w
      }
    }
    for(const rows of Object.values(shapes))for(const row of rows){
      const id=row[0]
      apply(row,controlValue(id,left?.[id]),controlValue(id,right?.[id]))
    }
    const folds=controlValue('ageFolds',settings.ageFolds)
    apply(foldField,folds,folds)
    return volume(out,settings)
  }
}
