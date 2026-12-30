import {motionField} from './rig-field.js'
import {Euler,Matrix4,Quaternion,Vector3} from 'three'
import {HEAD,JOINTS} from './archive.js'
import {addPerformance} from './performance.js'
import {faces,allExpressionPresets} from './catalog.js'

const DEG=Math.PI/180
const saturate=n=>Math.max(0,Math.min(1,Number(n)||0))
export function expressionMap(db,muscles){
  const index=new Map(db.raw.map((id,i)=>[id,i]))
  return function expression(settings,neutral,delta){
    const raw=new Float32Array(263)
    function set(name,v){
      const i=index.get(name)
      if(i!==undefined)raw[i]=saturate(raw[i]+v)
      else if(index.has(name+'L')){set(name+'L',v);set(name+'R',v)}
    }
    const expr=typeof settings.expression==='string'?allExpressionPresets[settings.expression]?.values:settings.expression
    for(const [id,label,group,...ops] of faces){
      // Corner contact is a fraction of the available opening. A fixed
      // sticky weight would invert the outer seam when the jaw closes.
      const x=id==='lipContact'?saturate(expr?.lipContact)*Math.min(.63,2.5*saturate(expr?.jawOpen)):+expr?.[id]||0
      if(x===0)continue
      if(id==='lookX'||id==='lookY'||id==='jawShift')set(ops[+(x>0)],Math.abs(x))
      else for(const op of ops){
        if(typeof op==='string')set(op,x)
        else set(op[0],x*op[1])
      }
    }
    if(settings.faceFidelity===true)addPerformance(expr,set)
    let overrides
    for(const [id,v] of Object.entries(settings.rawExpression||{})){
      const i=index.get(id.replace(/^CTRL_expressions\./,''))
      if(i!==undefined){
        raw[i]=saturate(v)
        overrides??=new Set()
        overrides.add(i)
      }
    }
    muscles?.(expr,raw,neutral,delta,overrides)
    return raw
  }
}

// Each fitted curve ends in an additional, related control. Ease into the
// corrective unless that control already moves the same part of the face.
// A zero factor still disables the row. At full strength the softening
// vanishes, preserving contacts and cancellations even on clipped products.
function curvedProducts({psdCurveOffsets:offsets,psdRows,psdCols,psdValues},values){
  for(let r=1;r<offsets.length;r++){
    const start=offsets[r-1],end=offsets[r]-1
    let input=1,slope=1
    for(let i=start;i<end;i++){
      input=Math.fround(input*values[psdCols[i]])
      if(!input)break
      slope*=psdValues[i]
    }
    if(!input)continue
    const lift=psdValues[end],nearby=saturate(values[psdCols[end]])
    const strength=input*Math.fround(slope+lift)
    const blend=strength+(1-strength)*nearby
    values[psdRows[start]]=strength>=1?1:input*(slope+lift*blend)
  }
}

// LOD 0 controls -> pose-space correctives -> sparse linear joint channels.
// Neck RBF inputs stay at zero because Humanoit poses the neck.
export function evaluateChannels(db,raw,output=new Float32Array(JOINTS*9),anatomy){
  const values=new Float32Array(826)
  values.set(raw.subarray(0,263))
  const {psdRows,psdCols,psdValues,jointControlOffsets,jointChannels,jointValues}=db
  // Initialize only rows present in the calibration. An absent product
  // must contribute zero, even when its joint offsets are available.
  if(db.psdCurveOffsets)curvedProducts(db,values)
  else if(psdRows?.length&&psdRows.length===psdCols?.length&&psdRows.length===psdValues?.length){
    for(const row of psdRows)values[row]=1
    for(let i=0;i<psdRows.length;i++)values[psdRows[i]]*=values[psdCols[i]]*psdValues[i]
  }
  output.fill(0)
  for(let i=0;i<808;i++){
    const w=Math.min(1,values[i])
    if(!w)continue
    for(let j=jointControlOffsets[i];j<jointControlOffsets[i+1];j++)output[jointChannels[j]]+=w*jointValues[j]
  }
  // Vary the translational glide independently of jaw rotation. Scale
  // only the calibrated opening / excursion contribution in parent space,
  // keeping the skin and lower arch on the same path.
  if(anatomy)for(const [control,drivers] of [['openingGlide',['jawOpen']],['sideGlide',['jawLeft','jawRight']]]){
    const amount=Math.min(1,Math.max(-1,((anatomy.left?.[control]||0)+(anatomy.right?.[control]||0))/200))
    if(!amount)continue
    for(const name of drivers){
      const i=db.raw.indexOf(name)
      if(i<0||!raw[i])continue
      const gain=amount*.5*raw[i]*(name==='jawOpen'?raw[i]:1)
      for(let j=jointControlOffsets[i];j<jointControlOffsets[i+1];j++){
        const k=jointChannels[j],id=Math.floor(k/9)
        if((id===698||id===804)&&k%9<3)output[k]+=gain*jointValues[j]
      }
    }
  }
  return output
}

// Restore local-space translations from model-space deltas. The DNA
// template supplies joint orientations and scales. Motion is layered later.
export function fittedBind(db,delta){
  const {parents,bindLocal,bindRot:r}=db
  const out=bindLocal.slice()
  for(let i=0;i<JOINTS;i++){
    const j=i*9,k=i*3,p=parents[i],b=9*p
    const x=delta[k]-(i?delta[3*p]:0),y=delta[k+1]-(i?delta[3*p+1]:0),z=delta[k+2]-(i?delta[3*p+2]:0)
    out[j]+=i?r[b]*x+r[b+3]*y+r[b+6]*z:x
    out[j+1]+=i?r[b+1]*x+r[b+4]*y+r[b+7]*z:y
    out[j+2]+=i?r[b+2]*x+r[b+5]*y+r[b+8]*z:z
  }
  return out
}

export function createRig(db,anchor){
  const {parents,bindLocal,bindRot,bindOrigin,skinWeights,skinOffsets,skinIds}=db
  const matrices=Array.from({length:JOINTS},()=>new Matrix4())
  const transforms=new Float64Array(JOINTS*12)
  const euler=new Euler(0,0,0,'ZYX')
  const q=new Quaternion(),rotation=q.clone(),position=new Vector3(),scale=position.clone()
  const bind=matrices.map((_,i)=>{
    const j=9*i+3
    return new Quaternion().setFromEuler(euler.set(bindLocal[j]*DEG,bindLocal[j+1]*DEG,bindLocal[j+2]*DEG))
  })
  const channels=new Float32Array(JOINTS*9),field=motionField(db)
  function palette(delta,raw,calibrated,anatomy){
    const unit=calibrated&&!field?1:DEG
    const input=calibrated??evaluateChannels(db,raw,channels,anatomy)
    const d=field?field(delta,input,undefined,!!calibrated):input,local=fittedBind(db,delta)
    for(let i=0;i<JOINTS;i++){
      const j=i*9,k=3*i,p=parents[i]
      const r=bindRot
      position.set(local[j]+d[j],local[j+1]+d[j+1],local[j+2]+d[j+2])
      q.setFromEuler(euler.set(d[j+3]*unit,d[j+4]*unit,d[j+5]*unit))
      rotation.multiplyQuaternions(bind[i],q)
      scale.set(1+d[j+6],1+d[j+7],1+d[j+8])
      const world=matrices[i].compose(position,rotation,scale)
      if(i)world.premultiply(matrices[p])
      const e=world.elements
      for(let axis=0;axis<3;axis++){
        const h=12*i+axis*4
        for(let c=0;c<3;c++){
          const z=j+c*3
          transforms[h+c]=e[axis]*r[z]+e[axis+4]*r[z+1]+e[axis+8]*r[z+2]
        }
        transforms[h+3]=e[12+axis]-transforms[h]*(bindOrigin[k]+delta[k])
          -transforms[h+1]*(bindOrigin[k+1]+delta[k+1])-transforms[h+2]*(bindOrigin[k+2]+delta[k+2])
      }
    }
    return transforms
  }
  function pose(native,delta,raw,out,calibrated,anatomy){
    if(!calibrated&&!raw.some(Boolean))return native
    out??=new Float32Array(native.length)
    const m=palette(delta,raw,calibrated,anatomy)
    for(let v=0,k=0;k<out.length;v++,k+=3){
      const x=native[k],y=native[k+1],z=native[k+2]
      let a=0,b=0,c=0
      for(let j=skinOffsets[v];j<skinOffsets[v+1];j++){
        const w=skinWeights[j],o=skinIds[j]*12
        a+=w*(m[o]*x+m[o+1]*y+m[o+2]*z+m[o+3])
        b+=w*(m[o+4]*x+m[o+5]*y+m[o+6]*z+m[o+7])
        c+=w*(m[o+8]*x+m[o+9]*y+m[o+10]*z+m[o+11])
      }
      out[k]=a;out[k+1]=b;out[k+2]=c
    }
    return out
  }

  // Resting brow shape uses the archive's actual joint translations,
  // rotations and skin weights. A signed fraction of each calibrated action
  // can go either way around the neutral bind. Expression channels remain free.
  const drivers=[]
  for(const [side,suffix] of [['left','L'],['right','R']]){
    for(const [key,action,gain] of [['browInnerY','browRaiseIn',.29],['browOuterY','browRaiseOuter',.29],
      ['browPeakY','browDown',-.38],['browSpan','browLateral',-.42]]){
      const i=db.raw.indexOf(action+suffix)
      if(i>=0)drivers.push({side,key,i,gain})
    }
  }
  // The expression also drives the lid crease. Reserve that part of the
  // movement for animation. Fade from the upper lid to the lowest brow
  // landmark in the welded rest template so the guard follows skin identity.
  const low=anchor[4050*3+1]+.001,high=anchor[5118*3+1]
  const influence=y=>{
    const t=saturate((y-low)/(high-low))
    return t*t*(3-2*t)
  }
  const browSkin=Float32Array.from({length:HEAD},(_,v)=>influence(anchor[v*3+1]))
  const browBind=Float32Array.from({length:JOINTS},(_,i)=>{
    const f=db.fit,j=i*3
    return influence(.01*(f[4]*bindOrigin[j]+f[5]*bindOrigin[j+1]+f[6]*bindOrigin[j+2]+f[7]))
  })
  const restChannels=new Float32Array(JOINTS*9)
  pose.browRest=(base,anatomy)=>{
    if(!anatomy||!drivers.some(({side,key})=>anatomy[side]?.[key]))return base
    const {jointControlOffsets:offsets,jointChannels:ids,jointValues:values}=db
    restChannels.fill(0)
    for(const {side,key,i,gain} of drivers){
      const amount=gain*Math.max(-1,Math.min(1,(anatomy[side]?.[key]||0)*.01))
      if(!amount)continue
      for(let j=offsets[i];j<offsets[i+1];j++){
        const k=ids[j],axis=k%9
        restChannels[k]+=amount*values[j]*(axis>=3&&axis<6?DEG:1)
      }
    }
    // Difference two palettes at the same fitted bind. This cancels
    // round-off from the inverse bind even for unaffected vertices.
    const neutral=palette(base,null,zero).slice()
    const moved=palette(base,null,restChannels)
    for(let i=0;i<moved.length;i++)moved[i]-=neutral[i]
    const out=base.slice()
    function carry(joint,k,x,y,z,w){
      for(let a=0;a<3;a++){
        const i=joint*12+a*4
        out[k+a]+=w*(moved[i]*x+moved[i+1]*y+moved[i+2]*z+moved[i+3])
      }
    }
    for(let i=0;i<JOINTS;i++){
      const k=i*3
      carry(i,k,bindOrigin[k]+base[k],bindOrigin[k+1]+base[k+1],bindOrigin[k+2]+base[k+2],browBind[i])
    }
    for(let v=0;v<HEAD;v++){
      if(!browSkin[v])continue
      const k=v*3,j=k+JOINTS*3
      const x=db.native[k]+base[j],y=db.native[k+1]+base[j+1],z=db.native[k+2]+base[j+2]
      for(let i=skinOffsets[v];i<skinOffsets[v+1];i++)carry(skinIds[i],j,x,y,z,skinWeights[i]*browSkin[v])
    }
    return out
  }
  // Skinning and assembled animations use the same fitted driver solve.
  pose.channels=(delta,raw,out,anatomy)=>{
    const input=evaluateChannels(db,raw,out,anatomy)
    return field?field(delta,input,input):input
  }
  const zero=new Float32Array(JOINTS*9)
  return pose
}
