import {globalScale} from '../character/global-scale.js'
import {groomMismatch} from '../portrait/fiber-recipe.js'
import {Matrix4,Vector3} from 'three'
import {strToU8} from 'fflate'
import {epicExportNotice} from '../epic/export-terms.js'
import {usesCharacterPackage} from '../character/export-source.js'
import {fiberBindings,fiberOutput} from './fiber-export.js'
import {fiberGroups} from './fiber-roots.js'
import {faceCapabilities} from './face-capabilities.js'

const groups=Object.fromEntries(fiberGroups.map((name,i)=>[name,i+1]))

// Author IDs can be strings and are local to a layer. Keep those originals
// in bindings.json and use a deterministic positive Int32 in Alembic.
function groomId(name,used){
  let value=0
  for(let i=0;i<name.length;i++)value=(Math.imul(value,31)+name.charCodeAt(i))&0x7fffffff
  while(used.has(value))value=(value+1)&0x7fffffff
  used.add(value)
  return value
}

function snapshot(figure,bind,output){
  const {group,body}=figure
  const root=fiberBindings(body),layers=[]
  group.updateMatrixWorld(true)
  const inverse=group.matrixWorld.clone().invert()
  let count=0,points=0
  group.traverseVisible(mesh=>{
    const data=mesh.userData.faceFibers
    if(!data)return
    const {layer,segments,roots,shaved,shavedRoots}=data
    if(!Object.hasOwn(groups,layer))throw Error('Unknown facial hair layer.')
    const n=shaved?0:roots.length
    if(!n&&!shavedRoots?.length&&!shaved)return
    layers.push({mesh,data,n,transform:new Matrix4().multiplyMatrices(inverse,mesh.matrixWorld)})
    count+=n;points+=n*(segments+1)
  })
  const rgba=new Float32Array(4*points)
  const payload={cv:new Int32Array(count),xyz:new Float32Array(3*points),rgb:new Float32Array(3*points),
    width:new Float32Array(points),groups:new Int32Array(count),ids:new Int32Array(count),
    guideFlags:new Int32Array(count),uv:new Float32Array(2*count)}
  const manifest={format:'Humanoit face curves',version:1,bind,output,units:'metres',up:'Y',forward:'+Z',
    positions:'character local',diameter:'width',colorSpace:'linear RGB',uv:'Face 1001 bottom left',
    host:'Fitted body',indexBase:0,curveCount:count,pointCount:points,missingUV:0,layers:[],
    colorFile:count?'rgba.f32':undefined}
  const p=new Vector3(),used=new Set()
  let strand=0,point=0
  for(const {mesh,data,n,transform} of layers){
    const {layer,segments,roots,widths,points,shavedRoots,verticesPerStrand}=data
    const ringSize=verticesPerStrand/(segments+1)
    const scale=transform.getMaxScaleOnAxis(),color=mesh.geometry.attributes.color
    const section={layer,group:groups[layer],start:strand,count:n,firstPoint:point,pointsPerCurve:segments+1,roughness:mesh.material.roughness,
      bindings:[],shaved:(shavedRoots??(data.shaved?roots:[])).map(root)}
    manifest.layers.push(section)
    for(let i=0;i<n;i++,strand++){
      const binding=root(roots[i])
      if(binding.id==null)throw Error('Missing facial hair identifier.')
      binding.groomId=groomId(layer+'/'+binding.id,used)
      if(roots[i].guide)binding.guide=true
      section.bindings.push(binding)
      if(!binding.uv)manifest.missingUV++
      payload.uv.set(binding.uv??[-1,-1],2*strand)
      payload.groups[strand]=section.group
      payload.ids[strand]=binding.groomId
      payload.cv[strand]=segments+1
      for(let j=0;j<=segments;j++,point++){
        const station=i*(segments+1)+j
        p.fromArray(points,3*station).applyMatrix4(transform)
        p.toArray(payload.xyz,3*point)
        payload.width[point]=widths[station]*scale
        p.fromBufferAttribute(color,station*ringSize).toArray(payload.rgb,3*point)
        p.toArray(rgba,4*point)
        rgba[4*point+3]=color.getW(station*ringSize)*mesh.material.opacity
      }
    }
  }
  if(!payload.xyz.every(Number.isFinite)||!rgba.every(Number.isFinite)||
    !payload.width.every(d=>Number.isFinite(d)&&d>=0))throw Error('Invalid facial hair curve sample.')
  return {payload,manifest,rgba}
}

export async function faceCurveFiles(stage,bind='posed',state){
  const output=fiberOutput(stage.look)
  if(!output||output==='none')throw Error('Enable facial hair export in Brows & lashes first.')
  const read=()=>snapshot(stage.figure,bind,output)
  const {payload,manifest,rgba}=stage.figure.withSourcePortrait?stage.figure.withSourcePortrait(read):read()
  manifest.faceFidelity=faceCapabilities(stage.look,'faceCurves')
  if(stage.look.fiberRecipe){
    const mismatch=groomMismatch(stage.look,stage.figure.body)
    if(mismatch)manifest.faceFidelity.limitations.push(mismatch+' Local brush strokes and photo fits were omitted.')
    else{
      const {version,topology}=stage.look.fiberRecipe
      manifest.fiberRecipe={version,topology,seed:stage.look.fiberSeed??0}
    }
  }
  const scale=globalScale(state)
  const files={'bindings.json':strToU8(JSON.stringify(manifest))}
  if(manifest.curveCount){
    const {exportFaceAlembic}=await import('../hair-studio/alembicExport.ts')
    files[manifest.colorFile]=new Uint8Array(rgba.buffer)
    files['groom.abc']=new Uint8Array(await exportFaceAlembic(payload,scale).arrayBuffer())
  }
  files['README.txt']=strToU8([
    'Humanoit · facial hair',
    manifest.curveCount?'Import groom.abc as static curves in metres, Y up, +Z forward. Width is diameter in metres.':
      'No exposed curves in this pose. Retained shaved follicles are listed in bindings.json.',
    bind==='neutral'?'Use animation.glb at its neutral bind.':'Use character.glb at its exported pose.',
    ...(manifest.curveCount&&scale!==1?['Keep the Groom transform. Its '+scale+'× scale matches the GLB root.']:[]),
    'Hide matching GLB ribbons before drawing curves. Use clean skin without the optional groom composite.',
    'Colors are linear RGB. Per-point widths and colors follow the curve from root to tip.',
    'If your importer drops custom attributes, rgba.f32 has four little-endian floats per Alembic point.',
    'The channels are linear red, green, blue and straight opacity. Point order starts at firstPoint for each layer.',
    'bindings.json lists layers in curve order. start and count select consecutive Alembic curves.',
    'Match groom_group_id to group and groom_id to groomId. id is the stable authoring ID within each layer.',
    'All curves are render strands. A guide flag in bindings.json marks a hand-directed root.',
    'Use indices and weights on the original Fitted body position accessor before welding, reordering or LOD.',
    'Multiply the three positions by their weights and sum. Keep the offset from this anchor to the first point.',
    'During deformation rotate each path with its triangle frame about that anchor. Repeated indices identify an edge.',
    'UV uses the face tile with bottom-left origin. Missing UVs are null in JSON and (-1,-1) in Alembic.',
    'Live shading, interactive brushes and animation tracks stay in the editor. Keep the project for authoring.',
    ...(!state||usesCharacterPackage(stage.figure.body,state,'faceCurves')?epicExportNotice:[])
  ].join('\n'))
  return files
}
