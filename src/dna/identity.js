import {fittedHead} from '../head/performance.js'
import {surfaceCoordinate} from '../epic/bind.js'
import {headLandmarks} from '../epic/head-landmarks.js'
import {restoreHeadFrame} from '../head/projection.js'
import {poseTorso,shapeTorso} from '../epic/torso.js'
import {activeDetail} from '../epic/breasts.js'
// A third-party body generally has no saved control vector. Estimate
// that vector from the welded surface and retain *all* residual detail.
// The fit is a reference for subsequent edits, never a replacement mesh.
import {Quaternion,Vector3} from 'three'
import {createPoser} from '../posing/index.js'
import {stanceSolver} from '../epic/stance.js'
import {digitAngles} from '../extremities/angles.js'
import {createFolds} from '../extremities/folds.js'
import {normals,extent} from '../math/mesh.js'
import {tapeSamples,readMeasures,namedTapes} from '../epic/tapes.js'
import {requireDNA} from './format.js'
import {modernSkin} from './compatibility.js'

function solvePositiveDefinite(a,x){
  const n=x.length
  for(let i=0;i<n;i++){
    const row=i*n
    for(let j=0;j<=i;j++){
      let s=a[row+j]
      for(let k=0;k<j;k++)s-=a[row+k]*a[j*n+k]
      a[row+j]=i===j?Math.sqrt(Math.max(s,1e-12)):s/a[j*n+j]
    }
    for(let j=0;j<i;j++)x[i]-=a[row+j]*x[j]
    x[i]/=a[row+i]
  }
  for(let i=n-1;i>=0;i--){
    for(let j=i+1;j<n;j++)x[i]-=a[j*n+i]*x[j]
    x[i]/=a[i*n+i]
  }
  return x
}

function estimatePrior(body,p,ids){
  // Sparse normal equations in the same centimetres used by the
  // measurement basis. A final free vertical translation absorbs grounding.
  const {base,basis,basisIds,basisOffsets}=body
  const R=body.rawNames.length,n=R+1
  const gram=new Float64Array(n*n),rhs=new Float64Array(n)
  for(let v=0;v<p.length/3;v++){
    const id=ids?ids[v]:v
    const x=p[3*v]-base[3*id],y=p[3*v+1]-base[3*id+1],z=p[3*v+2]-base[3*id+2]
    const first=basisOffsets[id],end=basisOffsets[id+1]
    for(let a=first;a<end;a++){
      const i=basisIds[a],u=basis[3*a],v1=basis[3*a+1],w=basis[3*a+2]
      rhs[i]+=x*u+y*v1+z*w
      gram[R*n+i]+=v1
      // The archive sorts non-zero coefficients by row then control.
      for(let j=first;j<=a;j++){
        gram[i*n+basisIds[j]]+=u*basis[3*j]+v1*basis[3*j+1]+w*basis[3*j+2]
      }
    }
    rhs[R]+=y;gram[R*n+R]++
  }
  for(let i=0;i<R;i++)gram[i*n+i]+=1.0
  const raw=solvePositiveDefinite(gram,rhs).subarray(0,R)
  // Restrict only the fitting estimate. The full imported surface and all
  // joint transforms remain unchanged, including any asymmetric detail.
  for(let k=0;k<R;k++)raw[k]=Math.min(6,Math.max(-6,raw[k]))
  const prior=body.fitter.fitter.fromRaw(raw)
  return Array.from(prior)
}

function mergedSkin(base,subset,lookup){
  const offsets=new Uint32Array(lookup.length+1)
  let n=0
  for(let i=0;i<lookup.length;i++){
    const k=lookup[i]<0?i:lookup[i],s=lookup[i]<0?base:subset
    n+=s.offsets[k+1]-s.offsets[k]
    offsets[i+1]=n
  }
  const jointIds=new Uint16Array(n),weights=new Float32Array(n)
  let cursor=0
  for(let i=0;i<lookup.length;i++){
    const k=lookup[i]<0?i:lookup[i],s=lookup[i]<0?base:subset
    for(let j=s.offsets[k];j<s.offsets[k+1];j++){
      jointIds[cursor]=s.jointIds[j];weights[cursor++]=s.weights[j]
    }
  }
  return {offsets,jointIds,weights}
}

function fillHead(b,baseline,rig,lookup,p,exact){
  // A separate SKM_Body file contains no face. Fit a preview-only head
  // from the same identity and align it to the actual imported head joint.
  const id=b.jointNames.indexOf('head')
  const from=new Vector3().fromArray(baseline.restJoints,id*3)
  const to=new Vector3().fromArray(rig.restJoints,id*3)
  const rotation=new Quaternion().fromArray(rig.restRotations,id*4)
    .multiply(new Quaternion().fromArray(baseline.restRotations,id*4).normalize().conjugate()).normalize()
  const v=new Vector3()
  let residual=new Float32Array(p.length),buffer=new Float32Array(p.length)
  for(let i=0;i<lookup.length;i++){
    v.fromArray(baseline.restPositions,3*i)
    if(!exact)v.sub(from).applyQuaternion(rotation).add(to)
    if(lookup[i]<0)v.toArray(p,i*3)
    else{
      residual[3*i]=p[3*i]-v.x
      residual[3*i+1]=p[3*i+1]-v.y
      residual[3*i+2]=p[3*i+2]-v.z
    }
  }
  if(exact)return
  // Diffuse only the mismatch around the join. Body vertices, including
  // every seam vertex, remain Dirichlet boundary conditions throughout.
  const {neighbors,offsets}=b.topology
  const queue=[],seen=new Uint8Array(lookup.length)
  function extend(i){
    for(let k=offsets[i];k<offsets[i+1];k++){
      const j=neighbors[k]
      if(lookup[j]<0&&!seen[j]){seen[j]=1;queue.push(j)}
    }
  }
  for(let i=0;i<lookup.length;i++)if(lookup[i]>=0)extend(i)
  let start=0
  for(let ring=1;ring<20;ring++){
    const end=queue.length
    for(let i=start;i<end;i++)extend(queue[i])
    start=end
  }
  buffer.set(residual)
  for(let pass=0;pass<100;pass++){
    for(const i of queue){
      const first=offsets[i],end=offsets[i+1]
      let x=0,y=0,z=0
      for(let q=first;q<end;q++){
        const k=3*neighbors[q]
        x+=residual[k];y+=residual[k+1];z+=residual[k+2]
      }
      buffer[3*i]=x/(end-first);buffer[3*i+1]=y/(end-first);buffer[3*i+2]=z/(end-first)
    }
    const swap=buffer;buffer=residual;residual=swap
  }
  for(const i of queue)for(let k=3*i;k<3*i+3;k++)p[k]+=residual[k]
}

function stateOptions(s,prior){
  if(!s)return {source:'neutral',prior,reference:true,detail:{}}
  return structuredClone({reference:s.reference,source:s.preset,blend:s.blend,detail:activeDetail(s),prior:s.prior,head:fittedHead(s),digits:s.digits,solved:s.solved,sourceRaw:s.sourceRaw,clean:s.custom!==false&&s.clean,scale:s.scale})
}
function maxError(a,b){
  let e=0
  for(let k=0;k<a.length;k++)e=Math.max(e,Math.abs(a[k]-b[k]))
  return e
}
function sameSkin(a,b){
  return a.weights.length===b.weights.length&&maxError(a.weights,b.weights)<2e-7&&
    maxError(a.jointIds,b.jointIds)===0&&maxError(a.offsets,b.offsets)===0
}
function displaced(source,fitted,initial,intensity,endpoint){
  if(initial===fitted&&intensity===1)return source
  const p=new Float32Array(source.length)
  if(intensity===1){
    for(let k=0;k<p.length;k++)p[k]=source[k]+(fitted[k]-initial[k])
  }else{
    // Keep the seam and face corrections separate when the archive contains
    // explicit vertex and joint deltas. For external DNA use the fit residual.
    const zero=endpoint||initial
    for(let k=0;k<p.length;k++)p[k]=source[k]+(fitted[k]-initial[k])+(1-intensity)*(zero[k]-source[k])
  }
  return p
}

export function createIdentity(b,rig,mesh,archive,editor){
  const ids=rig.variant==='body'?archive.bodyIndex0:null
  const [low,high]=extent(mesh.positions)
  requireDNA(high-low>30&&high-low<400,'Unrecognized body stature.')
  const prior=editor.prior??estimatePrior(b,mesh.positions,ids)
  const state=editor.state??null
  const initial=stateOptions(state,prior)
  if(editor.sourceRaw)initial.sourceRaw=editor.sourceRaw
  // Store an immutable baseline. The editor reuses mutable output arrays
  // on every pose and changes dynamic weights as the shape changes.
  const initialTargets=structuredClone(state?.targets??{})
  let initialHead=b.head
  let baseline=b.evaluate(initialTargets,'a',initial)
  const {restJoints,restRotations}=rig
  const restPositions=new Float32Array(54412*3)
  const lookup=ids?new Int32Array(54412).fill(-1):null
  let difference=0
  for(let i=0;i<mesh.positions.length/3;i++){
    const id=ids?ids[i]:i
    if(lookup)lookup[id]=i
    for(let j=0;j<3;j++){
      const k=id*3+j
      restPositions[k]=mesh.positions[3*i+j]*.01
      difference=Math.max(difference,Math.abs(restPositions[k]-baseline.restPositions[k]))
    }
  }
  const exact=difference<2e-6&&maxError(restJoints,baseline.restJoints)<2e-6&&maxError(restRotations,baseline.restRotations)<2e-6
  if(lookup)fillHead(b,baseline,rig,lookup,restPositions,exact)
  const skin=lookup?mergedSkin(baseline.skin,mesh.skin,lookup):mesh.skin
  const controlled=!editor.keepSnapshot&&!rig.corrections&&exact&&(state?.scale??1)===1&&sameSkin(skin,baseline.skin)
  const neutral={prior,state,restPositions,restJoints,restRotations,skin,exactFit:controlled}
  // If editor controls regenerate the complete native body, use its regular
  // shape-dependent skinning and pose pipeline for every further edit.
  if(controlled)return {...neutral,evaluate:(targets=state?.targets??{},id='a',opts={})=>
    b.evaluate(targets,id,{...initial,...opts})}

  const pose=stanceSolver(b,createPoser({...b,...skin,poseSkin:null},rig.corrections))
  // b.evaluate already handles rest sculpting. Build only the posing helpers.
  const digits={angles:digitAngles,finish:createFolds(b)}
  const normal=new Float32Array(restPositions.length)
  let previous,cache,lastDelta,zero,unshaped,shapeKey
  function evaluate(targets=state?.targets??{},id='a',opts={}){
    const options={...initial,...opts}
    const joined=editor.calibrateHead&&opts.coupledFace&&opts.head&&b.head?.direct
    // A body has its own saved head vertices. Keep them while
    // applying body constraints. The face state is evaluated only once,
    // after the final body geometry and bind positions are known.
    if(joined||editor.calibrateHead&&opts.bodyStateOnly){
      options.head=initial.head
      options.inspectTeeth=false
    }
    // Head data can be loaded lazily after the body file has opened. The
    // baseline uses the original controls to avoid applying them twice.
    if(initialHead!==b.head){
      baseline=b.evaluate(initialTargets,'a',initial)
      previous=null
      initialHead=b.head
    }
    // Sculpt the actual stored surface after its scale and residuals.
    // DNA authored with these edits already has them in its baseline
    // and uses the regular fitted-minus-initial path for subsequent edits.
    const breasts=!initial.detail?.breasts&&options.detail?.breasts
    const glutes=!initial.detail?.glutes&&options.detail?.glutes
    if(breasts||glutes){
      options.detail={...options.detail}
      if(breasts)delete options.detail.breasts
      if(glutes)delete options.detail.glutes
    }
    // The projected base and the stored surface have separate sculpts.
    const preview=options.measurementPreview
    delete options.measurementPreview
    const fitted=b.evaluate(targets,'a',options)
    const authored=state?.bodyDelta??1
    const strength=Math.min(1,Math.max(0,options.bodyDelta??authored))
    const intensity=authored>0?strength/authored:1
    if(previous!==fitted.rest||lastDelta!==intensity){
      if(intensity!==1&&editor.zeroDelta)zero??=editor.zeroDelta()
      const positions=displaced(restPositions,fitted.restPositions,baseline.restPositions,intensity,zero?.restPositions)
      const joints=displaced(restJoints,fitted.restJoints,baseline.restJoints,intensity,zero?.restJoints)
      let headProjection=fitted.rest.headProjection?.map(x=>x*(fitted.headMultiplier??1))
      if(editor.calibrateHead&&headProjection&&b.anchor){
        headProjection=restoreHeadFrame(b.anchor,positions,headProjection,baseline.head,fitted.head,headLandmarks)
        // Surface joints are evaluated *after* the final vertex matrix
        // in EvaluateState. Preserve the original attachment offset at
        // full strength and let it vanish at zero strength.
        if(joints!==restJoints)for(const [v,j] of b.surface)for(let c=0;c<3;c++){
          const k=j*3+c
          joints[k]=surfaceCoordinate(positions,v,c)+intensity*(restJoints[k]-surfaceCoordinate(restPositions,v,c))
        }
      }
      const cm=Float32Array.from(positions,v=>100*v),n=normals(positions,b.triangles)
      const measured=b.native?.measure?.(cm,fitted.raw)
      const samples=measured?.samples||tapeSamples(b,cm,n)
      const values=measured?.values||readMeasures(b,samples,cm,fitted.raw),[lo,hi]=extent(cm)
      unshaped={...fitted.rest,headProjection,positions,joints,rotations:restRotations,normals:n,samples,values,stature:hi-lo}
      shapeKey=null
      previous=fitted.rest;lastDelta=intensity
    }
    const key=JSON.stringify([breasts,glutes,!!preview])
    if(key!==shapeKey){
      cache=shapeTorso(b,unshaped,breasts,glutes,b.native,preview)
      shapeKey=key
    }
    const posed=options.digits?{...options,angles:digits.angles(options.digits,options.angles,id,options.amount)}:options
    const rest=joined?b.head.couple(cache,opts.head,!!opts.inspectTeeth,opts.posePreview?.face):cache
    const out=digits.finish(pose(rest,id,posed),options.digits,{rest,ground:options.ground!==false})
    poseTorso(b,rest,out,preview??options.posePreview)
    return {...out,digits:options.digits,normals:normals(out.positions,b.triangles,normal),restPositions:rest.positions,
      restJoints:rest.joints,restRotations,rest,head:rest.head,creatorValues:unshaped.values,values:rest.values,samples:rest.samples,tapes:namedTapes(rest),
      stature:rest.stature,raw:rest.raw,globals:rest.globals}
  }
  return {...neutral,evaluate}
}

// Imported external DNA may carry behavior and lower LOD offsets that do
// not belong to this editor's regression space. Keep those validated native
// layers intact when the user only changes a pose, name or export settings.
const origins=new WeakMap()
function sameArray(a,b){
  if(a.length!==b.length)return false
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false
  return true
}
export function retainNative(identity,variant,layers){
  if(identity.exactFit)return identity
  const evaluate=identity.evaluate
  const native={variant,restPositions:identity.restPositions.slice(),restJoints:identity.restJoints.slice(),
    restRotations:identity.restRotations.slice(),skin:structuredClone(identity.skin)}
  for(const key of ['defn','geom','bhvr','rbfb','rbfe','jbmd','twsw','mlbh'])native[key]=Uint8Array.from(layers.get(key).payload)
  native.fixed=identity.fixed
  identity.evaluate=(...args)=>{
    const frame=evaluate(...args)
    origins.set(frame,native)
    return frame
  }
  return identity
}
export function preservedLayers(frame,variant){
  const source=origins.get(frame)
  if(!source||source.variant!==variant)return null
  for(const key of ['restPositions','restJoints','restRotations']){
    if(!sameArray(source[key],frame[key]))return null
  }
  for(const key of ['offsets','jointIds','weights']){
    if(!sameArray(source.skin[key],frame.skin[key]))return null
  }
  return source
}

export function exportedSkin(frame,retained){
  return !retained&&origins.get(frame)?.fixed?modernSkin(frame.skin,54412):frame.skin
}
