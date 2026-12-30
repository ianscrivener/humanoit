import {readHit} from '../skin-transfer/projection.mjs'
import {quantile} from './alignment.mjs'
import {linearY} from './fit.mjs'

// Probe actual fragment responses in the native scene, preserving all
// pigment. A camera can see far more directional sheen than the other one.
export function probes(draw,settings,size){
  return {
    lit:draw(settings,size),
    noShadow:draw({...settings,keyShadow:0},size),
    noScatter:draw({...settings,scatter:0,transmission:0,shadowDiffusion:0},size),
    scatter:draw(settings,size,{channel:6}),
    specular:draw(settings,size,{channel:7})
  }
}

const ev=(p,i)=>Math.log2(.004+linearY(p,i))
const average=(values)=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null
const quant=(p,ids)=>quantile(ids.map(i=>ev(p,i)))
const limits={reflection:.017,shadow:.028,scatter:.002}

// Compare the response of two neighbouring parts of one small tissue
// patch. Some skin appearance changes uniformly across that patch. Compare
// differences to stop those changes from setting shadow strength or gloss.
export function responsePairs(mesh,rays,photos,images,risk){
  const samples=[],ranges={}
  for(const [k,ray] of rays.entries()){
    const target=photos[k],lit=images.lit[k],groups=new Map(),hit={}
    for(let i=0;i<ray.triangle.length;i++){
      if(risk?.[k]?.[i]||!readHit(mesh,ray,i,hit)||hit.facing<.25||target[4*i+3]!==255)continue
      const {region,x,y,z}=hit,d=Math.abs(x)
      if(!region||!['Nose','Glabella','Forehead','Cheeks','Sides'].includes(region)||
        y< -36||z<39||y>59||y>6&&y<39&&d>=9&&d<58||d<21&&y< -29)continue
      const value=linearY(lit,i),reference=linearY(target,i)
      if(value<.025||value>.93||reference<.025||reference>.93)continue
      const key=[region,Math.floor(x/9),Math.floor(y/9),Math.floor(z/9)]
      const id=key.join('/')
      if(!groups.has(id))groups.set(id,{hold:((key[1]+key[2]*3+key[3]*5)&3)===0,rows:[]})
      groups.get(id).rows.push({i,reflection:linearY(images.specular[k],i),
        shadow:Math.max(0,linearY(images.noShadow[k],i)-value),
        scatter:linearY(images.scatter[k],i)/4})
    }
    for(const {rows,hold} of groups.values()){
      if(rows.length<15)continue
      for(const [kind,min] of Object.entries(limits)){
        rows.sort((a,b)=>a[kind]-b[kind])
        const n=Math.max(4,Math.floor(rows.length*.2))
        const lo=rows.slice(0,n),hi=rows.slice(-n)
        if(hi[Math.floor(n/2)][kind]-lo[Math.floor(n/2)][kind]<min)continue
        const dark=lo.map(v=>v.i),bright=hi.map(v=>v.i)
        samples.push({kind,view:k,hold,bright,dark,target:quant(target,bright)-quant(target,dark)})
      }
    }
  }
  for(const kind of Object.keys(limits))ranges[kind]=samples.filter(p=>p.kind===kind)
  return ranges
}

function residual(pairs,frames,held){
  const errors=[]
  for(const p of pairs)if(p.hold===held){
    const pixels=frames[p.view]
    errors.push(Math.min(.5,Math.abs(quant(pixels,p.bright)-quant(pixels,p.dark)-p.target)))
  }
  return {pairs:errors.length,meanEV:average(errors),medianEV:quantile(errors)}
}

// A single held-out comparison per class. No evidence means preserve the
// authored setting. The later mask treats responsive pixels as uncertain.
export function fitResponse(settings,draw,pairs){
  const choices={
    shadow:{keyShadow:[22,48,76,98]},
    reflection:{roughness:[.32,.42,.52,.62,.72],specular:[.24,.42,.6,.78]},
    scatter:{scatter:[.35,.55,.78,1],shadowDiffusion:[.15,.42,.7]}
  }
  const report={}
  for(const [kind,fields] of Object.entries(choices)){
    const rows=pairs[kind],baseline=draw(settings),training=residual(rows,baseline,false)
    const before=residual(rows,baseline,true)
    const supported=training.pairs>=4&&before.pairs>=2
    let next=settings,score=training.meanEV
    if(supported){
      for(const [field,values] of Object.entries(fields)){
        const start=next
        for(const value of values){
          const proposal={...start,[field]:value}
          const trial=residual(rows,draw(proposal),false)
          if(trial.meanEV<score-.001){
            next=proposal
            score=trial.meanEV
          }
        }
      }
    }
    const trial=next===settings?before:residual(rows,draw(next),true)
    const changed=supported&&trial.meanEV<before.meanEV-.001
    if(changed)settings=next
    report[kind]={supported,changed,training,before,after:changed?trial:before}
  }
  return {settings,report}
}
