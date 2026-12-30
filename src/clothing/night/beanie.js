import {Matrix4,Vector3} from 'three'
import {headFrame} from '../../head/projection.js'
import {smooth,bell} from '../sand-finish.js'
export {finish} from './knitCrew-yarn.js'

const yarn={
  woolGradient:false,woolRepeat:14,woolCourse:6.8,weaveTiling:24,
  woolHeather:1,woolFuzz:.23,weaveContrast:.93,weaveNormalStrength:.85,roughness:.96
}
export const regions={
  whole:{name:'Whole',fabric:'wool',color:'#1f2221',material:yarn,fit:{ease:0,height:50,tilt:0}},
  crown:{name:'Crown',fabric:'wool',color:'#1b1f1d',material:yarn,fit:{length:100}},
  cuff:{name:'Turned cuff',fabric:'wool',color:'#1f2221',material:yarn,fit:{height:50}}
}

const {cos,sin,PI,abs,max,min}=Math

// Measure the upper skull across a narrow slice above the ears. The pattern
// sits on a plane tipped down toward the nape, with extra volume for hair.
function cranium(body,frame){
  const p=frame.positions
  const pivot=new Vector3().fromArray(frame.joints,body.jointNames.indexOf('head')*3)
  const basis=new Matrix4().extractRotation(headFrame(p,body.landmarks)).setPosition(pivot)
  const local=basis.clone().invert()
  const v=new Vector3()
  let top=0
  for(const [start,end] of body.headRanges){
    for(let i=start;i<end;i++)top=max(top,v.fromArray(p,3*i).applyMatrix4(local).y)
  }
  const unit=top/161
  let width=0,back=Infinity,front=-Infinity
  for(const [start,end] of body.headRanges)for(let i=start;i<end;i++){
    v.fromArray(p,3*i).applyMatrix4(local)
    if(abs(v.y-84*unit)>6*unit)continue
    width=max(width,abs(v.x))
    back=min(back,v.z)
    front=max(front,v.z)
  }
  const center=(front+back)/2
  const world=(x,y,z)=>v.set(x*unit,(60+y)*unit,center+z*unit).applyMatrix4(basis)
  return {world,rx:width/unit,rz:(front-back)/(2*unit)}
}

// The decreases are closer together towards the gathered seam. The front
// takes up less slack than the back, where the fabric rolls into a fold.
// Height, lateral radius, front and back offsets from the cuff axis, in mm.
const crownShape=[
  [50,90,114,-94],[61,91,112,-92],[72,90,111,-87],[83,86,103,-83],
  [95,85,94,-80],[105,81,84,-76],[115,74,74,-71],[125,68,62,-64],
  [136,62,51,-53],[146,54,39,-44],[155,44,30,-35],[162,32,20,-26],
  [167,19,10,-17],[169,10,3,-12],[169,0,-5,-5]
]

// Catmull-Rom interpolation gives continuous slopes between courses.
function shape(t){
  const u=t*(crownShape.length-1),j=Math.floor(u),x=u-j
  const a=crownShape[j-1]??crownShape[j],b=crownShape[j],c=crownShape[j+1],d=crownShape[j+2]??c
  return b.map((v,k)=>v+smooth(x)*(c[k]-v)+.5*x*(1-x)*((1-x)*(c[k]-a[k])-x*(d[k]-v)))
}

export function cut(b,body,frame,item){
  const {whole,cuff,crown}=item.regions
  const {world,rx,rz}=cranium(body,frame)
  const angle=(29+whole.fit.tilt)*PI/180,up=cos(angle),back=sin(angle)
  const depth=(whole.fit.height-50)*.34
  const ease=whole.fit.ease<0?whole.fit.ease*.36:whole.fit.ease
  const band=52.8+(cuff.fit.height-50)*.32
  const rise=(crown.fit.length-100)*.48-6.9
  // Two raised knit wales per rib, a pair every 14 mm at the brow.
  // Keep a whole number of twelve-wale repeats around the rear seam.
  const n=480
  const profile=[
    // Two layers of thick elastic rib, turning through a rounded fold.
    // Height, radius offset, rib strength and local occlusion.
    [28,-22,.18,.72],[17,-22,.25,.62],[9,-21,.34,.5],[5,-20,.54,.37],[2,-18,.7,.21],
    [.4,-15,.79,.15],[0,-12,.81,.09],[.65,-8,.87,.04],[2.5,-5,.94,0],[5,-2,1,0],
    [9,0,1,0],[15,1,1,0],[band*.48,1.3,1,0],[band-15,.9,1,0],[band-10,.26,.97,0],
    [band-6,-.25,.89,0],[band-3.3,-1.75,.76,0],[band-1.2,-4.2,.54,.03],[band-.42,-6.4,.47,.12],
    [band-1,-8.4,.38,.31],[band-2.3,-10.5,.22,.53],[band-5,-12.5,0,.77]
  ]
  const join=band-5,count=42
  let previous,course=0,prior
  for(let j=0;j<profile.length+count;j++){
    // Change the gauge beside the return. Let the finer cast-on
    // stitches land between the main ribs at the center of the brow.
    const bandRow=j<profile.length,ribs=bandRow?48:54
    const stagger=bandRow?0:.89
    const t=bandRow?0:(j-profile.length)/count
    const [height,width,front,behind]=shape(t)
    const [h,offset,relief,shade]=bandRow?profile[j]:
      [join,profile.at(-1)[1],smooth((t-.016)*17),.77*(1-smooth(t*11))]
    const loosen=smooth(t*3.35),tip=smooth((t-.61)/.39),scale=width/92
    const turn=.19+.81*smooth((j-6)/6)
    const spread=rx+30+offset-3.5*smooth((h-9)/(band-9))+1.8*bell((h-8)/12)
    const x=spread+(width+(rx-74)*scale-spread)*loosen
    const center=8+((front+behind)*.5-8)*loosen
    // Accumulate distance around the folded edge, otherwise the loops
    // smear where the rib turns through the horizontal.
    const path=bandRow?[h,offset]:[height,(front-behind)*.5]
    if(prior&&j!==profile.length)course+=Math.hypot(path[0]-prior[0],path[1]-prior[1])
    prior=path
    const row=[]
    for(let i=0;i<=n;i++){
      const grain=(i/n-.5)*2*PI,phase=grain*ribs+stagger*PI
      // Neighboring wales pull unevenly. Carry the channels and the yarn
      // with the fold instead of displacing the surface across its grain.
      const slack=sin(11*grain+.076*course)+.62*cos(19*grain-.133*course)
      // Bias the front-quarter stitches back as they clear the cuff.
      // Ease into the decrease so each wale follows the shorter diagonal.
      const takeUp=.22*sin(grain)*max(0,cos(grain))*smooth((t-.04)/.16)*(1-smooth((t-.20)/.42))
      const draw=.009*slack+.018*sin(6*grain-8*t)+.015*sin(3*grain+9*t)
      const a=grain+.009*sin(grain*5+t*2)+.023*t*sin(grain*3-.8)+.042*sin(t*PI)*sin(grain)+
        .004*slack+loosen*(1-.6*tip)*draw+takeUp
      const c=cos(a),s=sin(a),rear=max(0,-c)
      // Two knit wales stand proud between the tucked purl channels.
      const rib=cos(phase)
      const tension=1+.12*cos(13*a-.06*h-5*t)+.10*slack
      const wale=relief*(1.69*rib-.46*cos(2*phase))*turn*tension
      const ripple=.63*sin(7*a+.04*h+4*t)+.54*sin(13*a-.05*h+6*t)+.26*cos(19*a+.054*h-5*t)
      // Stretch the inner layer clear of the ear and frame temples.
      const ear=11.6*bell((c+.25)/.43)*(1-smooth((j-3)/7))
      const d=wale+ripple+ease+ear
      const turnover=smooth(h/band)
      const brow=max(0,c)**3
      const length=rz+25+offset+brow*(3.3-2.9*turnover)-1.7*turnover-
        2.4*rear**4*bell((h-7)/9)
      const fold=.5*sin(3*a-.4)+1.2*cos(7*a)+1.6*cos(a*2)+1.5*rear*cos(5*a)
      // Roll the return back over the forehead and ease it down to the nape.
      const opening=-1+1.8*s*s+5.5*bell((c+.03)/.63)-12*rear+fold-5.8*brow
      const roll=12.2*brow*(1-smooth((j-4)/6))
      const slope=opening*(1-.86*turnover)+roll+4*brow*turnover+(.21*cos(48*grain)+.46*slack)*bell((h-band)/8)
      const gather=cos(2*a+.12*sin(4*t))**18
      const pleat=bell((t-.72-.06*cos(3*a))/.24)*gather
      const wrinkle=rear**2*(1.7*bell((t-.10)/.085)-3.7*bell((t-.20-.065*s)/.08)+
        2.7*bell((t-.38-.04*s)/.09))
      const tuck=2.3*bell((t-.26+.021*cos(5*a))/.085)-1.2*bell((t-.4)/.07)
      // Six lines of decreases gather into the cast-off. Each line
      // leans towards the seam as the stitch count falls.
      const gatherLine=cos(3*a+.10+1.13*s*smooth((t-.4)/.30))
      const seam=gatherLine**62*smooth((t-.42)/.23)
      const ridge=gatherLine**12*smooth((t-.43)/.24)
      const softness=1.8*bell((t-.53)/.12)*sin(5*a+.16)
      const dart=1.8*pleat+1.1*sin(4*a+1)*tip+17*seam-4.5*ridge
      const z=length+((front-behind)*.5+(rz-91)*scale-length)*loosen
      // The second layer climbs immediately behind the turned edge,
      // filling the brow while releasing the short rows at the nape.
      const rollOut=(7*brow+2.6*rear)*smooth((t-.021)/.075)*bell((t-.08)/.10)
      // The knit folds across the brow just below the gathering line.
      // The roll sits in front of a tighter course in the crown.
      const line=t-.50-.024*sin(4*a+.2)
      const pinch=bell(line/.041)*max(0,c)
      const lip=bell((line+.067)/.06)*max(0,c)
      const radial=scale*(d-dart+wrinkle+tuck*s*s+softness+rollOut+3.1*lip-3.2*pinch)
      const lateral=s*(x+radial)+1.8*tip
      // Draw the middle courses taut toward the back of the crown.
      const forward=c*(z+radial)+center-1.2*s*s*bell((t-.23)/.19)*loosen
      const axial=h+depth+(height-50)+(1-loosen)*slope+(rise+51-join)*smooth(t)+
        scale*(1.2*sin(3*a-.4)+1.2*cos(5*a-3*t)-3*pleat-17*seam+3*ridge)*loosen-3*tip
      const point=world(lateral,axial*up+forward*back,forward*up-axial*back)
      // The cast-off and changes in tension skew courses and pull the two
      // knit columns together above each purl channel.
      const u=2*ribs*i/n+.5+stagger+.145*sin(phase)+.038*slack
      const v=course+.38*sin(8*grain+.2*course)+.19*cos(16*grain+.13*course)
      const id=b.vertex(bandRow?'cuff':'crown',point,.007*u,.001*v)
      b.occlusion[id]=min(.9,shade+scale*(.37*smooth((.72-rib)/1.18)*tension*turn*relief+.07*pleat+.74*seam+.18*pinch))
      row.push(id)
      if(i&&previous&&j!==profile.length)b.quad(previous[i-1],previous[i],row[i],row[i-1])
    }
    previous=row
  }
  const apex=167+rise+depth
  const peak=b.vertex('crown',world(1.8,apex*up-5*back,-5*up-apex*back),0,.001*(course+2))
  b.occlusion[peak]=.16
  for(let i=0;i<n;i++)b.tri(previous[i],previous[i+1],peak)
}
