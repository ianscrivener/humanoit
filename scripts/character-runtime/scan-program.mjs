// Measure only the current fitted bind and its displacement model. The
// worker can then build the same schedule without loading a second rig.
import {controls} from '../../src/conform/fit-controls.js'
import {scanDistance} from '../../src/character/scan-geometry.js'
import {scanControls} from './scan-anchors.mjs'
import {scanProgram} from '../../src/character/scan-program.js'

export function scanSpacing(body,faceCount){
  const edge=scanDistance(body)
  const {vertexCount:n,originMesh:p,triangles:t,masks,regionNames}=body
  const hand=regionNames.indexOf('hand'),foot=regionNames.indexOf('foot')
  if(!Number.isInteger(faceCount)||faceCount<3||faceCount>=n||hand<0||foot<0||
     masks?.length!==n*regionNames.length)throw Error('Invalid scan anatomy')
  let bottom=Infinity,top=-Infinity
  const region=new Uint8Array(n)
  for(let i=0;i<n;i++){
    top=Math.max(top,p[3*i+1])
    bottom=Math.min(bottom,p[3*i+1])
    region[i]=i<faceCount?0:masks[n*hand+i]+masks[n*foot+i]>127?1:2
  }
  // Median edge length gives a local unit independent of UV splits,
  // unusually long diagonals and tight creases around the eyes or nails.
  const spans=[[],[],[]]
  for(let k=0;k<t.length;k++){
    const a=t[k],b=t[k%3===2?k-2:k+1]
    if(region[a]===region[b])spans[region[a]].push(100*edge(a,b))
  }
  const [face,digits,bodyStep]=spans.map(a=>a.sort((x,y)=>x-y)[a.length>>1])
  return {version:1,height:100*(top-bottom),face,digits,body:bodyStep}
}

export function installScanProgram({assets,body}){
  const spec=JSON.parse(assets.get('model.json')),{scan}=spec
  if(!scan||scan.anchorFit!==1||scan.program!==undefined||spec.body.headCount!==scan.faceVertexCount)
    throw Error('Expected a calibrated scan surface')
  const program=scanSpacing(body,scan.faceVertexCount)
  const {names}=controls(body)
  const groups=scanControls(body,names)
  // Resolve the root, principal proportions and long limbs before fine
  // skin controls. Isolated heads have no evidence for the lower spine.
  const coarse=i=>!names[i].startsWith('local_')&&!/^pose_driver_(hand|foot|ball)_/.test(names[i])
  groups.frame=groups.full.filter(coarse)
  groups.trunk=groups.bodyOnly.filter(coarse)
  groups.head=groups.full.filter(i=>/^(global_|pose_rigid_|local_(joint_)?(head|neck)_|pose_driver_(head\.|neck_))/.test(names[i]))
  scan.program=program
  scan.controlGroups=groups
  delete scan.pipelines
  delete scan.maskNames
  delete scan.scheduleFit
  const {pipelines}=scanProgram(scan)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {program,passes:Object.fromEntries(Object.entries(pipelines).map(([key,rows])=>[key,rows.length]))}
}
