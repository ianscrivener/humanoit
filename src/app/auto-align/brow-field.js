import {photoGrids} from '../../portrait/photo-field.js'
import {mapSize as n} from '../../skin/face-map.js'
import {clamp,quantile} from '../appearance/transfer.js'

const pixel=180/n
const mean=list=>list.reduce((s,v)=>s+v,0)/Math.max(1,list.length)
const point=(x,y)=>[Math.round((x+90)/pixel-.5),Math.round((y+100)/pixel-.5)]
const luminance=([r,g,b])=>.24*r+.61*g+.15*b
const median=a=>quantile(a,.5)

// Run in the neutral head chart, where a one-pixel gradient has the same
// orientation as a follicle tangent regardless of image roll or mirroring.
// Analyze the gradient of the high-pass residual to reject broad changes
// in illumination. Use both polarities of the fine ridges.
export function hairEvidence(atlas){
  const luma=new Float32Array(n*n),detail=luma.slice()
  for(let i=0;i<luma.length;i++)if(atlas[i])luma[i]=luminance(atlas[i])
  for(let y=1;y<n-1;y++)for(let x=1;x<n-1;x++){
    const i=x+y*n
    if(luma[i]&&luma[i+1]&&luma[i-1]&&luma[i+n]&&luma[i-n])
      detail[i]=luma[i]-.25*(luma[i+1]+luma[i-1]+luma[i+n]+luma[i-n])
  }
  return function measure(x,y,radius,side){
    const [u,v]=point(x,y),r=Math.ceil(radius/pixel)
    const levels=[],residuals=[]
    let a=0,b=0,power=0,red=0,green=0,blue=0
    for(let j=-r;j<=r;j++)for(let k=-r;k<=r;k++){
      if(k*k+j*j>r*r||u+k<2||u+k>=n-2||v+j<2||v+j>=n-2)continue
      const i=u+k+(v+j)*n
      if(!atlas[i]||!atlas[i-1]||!atlas[i+1]||!atlas[i+n]||!atlas[i-n])continue
      const dx=side*(detail[i+1]-detail[i-1]),dy=detail[i+n]-detail[i-n]
      const energy=dx*dx+dy*dy,w=1/(1+energy/1156)
      a+=w*(dy*dy-dx*dx)
      b-=2*w*dx*dy
      power+=w*energy
      residuals.push(Math.abs(detail[i]))
      levels.push(luma[i])
      red+=atlas[i][0];green+=atlas[i][1];blue+=atlas[i][2]
    }
    const size=levels.length
    if(size<.74*Math.PI*r*r)return
    // An isolated contour can dominate gradient energy, but its residual
    // occupies only a narrow strip. Require detail throughout the patch.
    const level=median(levels),texture=median(residuals)
    const coherence=Math.hypot(a,b)/(power+12*size)
    const angle=.5*Math.atan2(b,a)
    return {x,y,r,level,texture,angle,coherence,rgb:[red/size,green/size,blue/size],
      spread:quantile(levels,.85)-quantile(levels,.15)}
  }
}

export function fieldGrid(region,measure){
  const {width,height,x0,x1,y0,y1}=photoGrids[region]
  return [-1,1].map(side=>Array.from({length:width*height},(_,i)=>{
    const x=x0+(x1-x0)*(i%width)/(width-1),y=y0+(y1-y0)*Math.floor(i/width)/(height-1)
    return measure(x,y,side,i%width)
  }))
}

// The tensor estimates an unoriented line. Choose the half that agrees
// with the region's anatomical growth. A disagreement near 90 degrees
// has weak sign evidence and should barely turn the procedural strand.
export function encodeCell(cell,density,prior,weight){
  const d=Math.round(clamp(density,0,2)*100)
  if(!cell)return [d,0,0]
  const dot=Math.cos(cell.angle-prior)
  const confidence=clamp((cell.coherence-.12)*1.5)*clamp((cell.texture-1)/4)*clamp(Math.abs(dot)*2)*clamp(weight)
  const gain=95*confidence*Math.sign(dot)
  return [d,Math.round(gain*Math.cos(cell.angle))||0,Math.round(gain*Math.sin(cell.angle))||0]
}

// Anchor the field to the fitted follicle band, not a horizontal photo box.
// Independently estimate the skin on both sides of the arch. Across an
// occlusion use a neutral multiplier, never excavate a hole in the brow.
export function browField(measure,edges,support,previous){
  const {width}=photoGrids.brow
  const halves=fieldGrid('brow',(t,h,side,i)=>{
    const offset=6*(i+(side>0?width:0))
    const x=1000*edges[offset]
    const y=500*(edges[offset+1]+edges[offset+4])-1600
    const r=500*(edges[offset+1]-edges[offset+4])
    const edge=Math.max(6,r+3.2)
    const above=measure(x,y+edge,1.6,side),below=measure(x,y-edge,1.6,side)
    const cell=measure(x,y+r*h,1.2,side)
    if(!cell||!above||!below)return
    const lo=Math.min(above.level,below.level),hi=Math.max(above.level,below.level)
    const trust=clamp((lo/Math.max(hi,1)-.61)/.24)*clamp((lo-25)/35)
    if(!trust||hi>=251)return
    const skin=(above.level+below.level)/2+(above.level-below.level)*r*h/(2*edge)
    return {cell,trust,t,h,dark:clamp((skin-cell.level)/skin-.055)}
  })
  const result=halves.map((half,i)=>{
    const valid=half.filter(q=>q&&q.dark>.055)
    if(support[i]<4||valid.length<10)return previous?.[i]??null
    const core=valid.filter(q=>!q.h)
    if(core.length<5)return previous?.[i]??null
    const typical=median(core.map(q=>q.dark))
    return half.flatMap(q=>{
      if(!q)return [100,0,0]
      const {cell,t,h,trust}=q
      const target=typical*(1-.27*Math.abs(h))
      const density=clamp((q.dark-.025)/Math.max(.065,target-.025),0,1.45)
      const prior=1.12*Math.exp(-t*8)-h*.36-.4*clamp((t-.56)*3)
      return encodeCell(cell,1+trust*(density-1),prior,trust)
    })
  })
  const valid=halves.flat().filter(Boolean)
  return {field:result,lighting:mean(valid.map(q=>q.trust)),samples:valid.length}
}

// Compare density at the projected shafts, independent of face landmarks.
// This preserves a break in the arch even when the detector joins its
// two edges. A short overhang of the inner hairs is allowed in the gap.
export function browResidual(field,details,project,span,length){
  const {width,height}=photoGrids.brow
  let gap=false
  const residual=details.map((rows,side)=>{
    const profile=field[side]
    if(!rows.length||!profile)return profile
    const stations=Array.from({length:width},(_,i)=>project(side*width+i))
    const density=stations.map((u,i)=>{
      const step=(stations[Math.min(i+1,width-1)]-stations[Math.max(0,i-1)])/2
      const overhang=step*length*.22*clamp(i/5)
      let ref=0,draw=0,w=0
      for(const row of rows){
        const tap=row.w*clamp(1-Math.abs(row.u-u-overhang)/(.019*span))
        ref+=tap*row.ref.mass
        draw+=tap*row.draw.mass
        w+=tap
      }
      if(w<.22||draw<1.1*w)return null
      const ratio=ref/draw
      return ratio<.31?0:Math.round(100*clamp(ratio**1.35,.25,1.45))
    })
    // A bare station near the temple followed only by unobserved columns
    // is the end of a brow. Avoid a detached tuft after the measured tip.
    for(let i=Math.ceil(width*.75);i<width;i++){
      if(density[i]!=null&&density[i]<40&&!density.slice(i+1).some(d=>d>40)){density.fill(0,i);break}
    }
    if(density.some((d,i)=>i>1&&i<width*.75&&d===0&&density[i+1]===0))gap=true
    // The visible parting is narrower than the uncovered root patch. Give
    // two adjacent bare stations an extra half-cluster at their boundaries.
    const band=density.map((value,i)=>{
      if(value==null)return 100
      if(density[i-1]===0&&density[i-2]===0||density[i+1]===0&&density[i+2]===0)
        return Math.max(0,value-55)
      return value
    })
    return Array.from({length:height},()=>band.flatMap(d=>[d,0,0])).flat()
  })
  return {residual,gap}
}

export function browTrials(look,{field,residual,gap},both){
  if(!field.some(Boolean))return []
  // Compare the flow and coverage separately. A useful density correction
  // may be available even when the photo lacks reliable line directions.
  const flow=density=>field.map((half,i)=>half?.map((v,k)=>k%3?v:density?.[i]?.[k]??100)??null)
  const variants=[field,flow(look.faceGroomPhoto?.brow),residual,flow(residual)]
  const trials=variants.map(brow=>({...look,faceGroomPhoto:{...look.faceGroomPhoto,brow}}))
  if(!both)return trials
  trials.push({...trials[0],browFill:0,browDensity:Math.min(100,(look.browDensity??68)+15)})
  if(!gap)return trials
  // Preserve the detected parting. Try compensating for a removed tint
  // with thicker individual hairs, leaving skin visible through the gap.
  const browDiameterMm=Math.round(1000*Math.min(.15,(look.browDiameterMm??.075)+.018))/1000
  return trials.flatMap(candidate=>[{...candidate,browFill:0},{...candidate,browFill:0,browDiameterMm}])
}
