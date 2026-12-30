// Shared by the editor and the exported manifests. Never copy character
// state, reference images, fitted IDs or brush strokes into this report.
export function textureSupport(body,faceOnly=false){
  if(body.uvTiles?.[0]!=='Face')return {status:'unsupported',reason:'Texture export needs a face tile at UV 1001.'}
  if(!faceOnly&&body.uvTiles[1]!=='Body')return {status:'unsupported',reason:'Material maps need a body tile at UV 1002.'}
  return {status:'available',reason:'The character supplies the requested UV tiles.'}
}

export function expressionMetadata({shapes,poseGrid,gameMix}){
  const count=shapes?.length??0
  if(!count)return {shapes:0,limitations:['Local calibration']}
  const shapeSource=poseGrid||gameMix?'Sampled expression poses on the fitted character':
    'ARKit-compatible expressions fitted to the neutral face'
  return {shapes:count,shapeSource,limitations:['Local calibration','No independent Mouth Close pose',
    'No tongueRoll channel','Use joint motion and expression shapes separately']}
}

export function faceCapabilities(look,kind='glb',{textures=true}={}){
  const output=look?.faceFidelity===true?look.fiberOutput??'strands':'none'
  const report={version:1,kind,skin:'Omitted',eyes:'Omitted',mouth:'Omitted',hair:'Omitted',motion:'Static',limitations:[]}
  if(kind==='project')return {...report,skin:'Editable materials',eyes:'Eye settings',mouth:'Dental and lip settings',
    hair:'Editable layers and strokes',motion:'Saved pose and rig settings'}
  if(kind==='faceCurves'){
    if(output!=='none')report.hair='Alembic curves with diameters, color, IDs and skin bindings'
    report.limitations.push('Only exposed strands become curves. Cards stay in GLB. Rebind to the matching body for animation.')
    return report
  }
  if(kind==='maps'||kind==='faceMaps'){
    report.skin='Color, normals, roughness and occlusion at the current pose'
    if(output!=='none')report.hair=['bake','both','hybrid'].includes(output)?'Root and shaft maps plus a skin composite':'Root and shaft maps'
    if(output==='hybrid')report.limitations.push('Keep the matching Hybrid GLB hairs. The composite projects the remaining strands.')
    if(['bake','both'].includes(output))report.limitations.push('Use the skin composite only after hiding the matching strands.')
    return report
  }
  if(kind==='obj'){
    report.skin=report.eyes=report.mouth='Posed geometry'
    if(output!=='none')report.hair='Posed ribbons or cards'
    report.limitations.push('No textures, lighting or rig. Bake mode keeps the geometry in OBJ.')
    return report
  }
  report.motion=({
    glb:'Current pose as bind, body joints only',
    game:'Neutral game rig with facial blendshapes',
    animation:'Neutral body and face rig with selected clips and optional shapes',
    performance:'Joint animation on the neutral body and face rig',
    assembly:'Posed model plus neutral animation GLB when rigged'
  })[kind]??report.motion
  if(!textures){
    report.skin=report.eyes=report.mouth='Geometry with a plain material'
    if(output!=='none')report.hair='Skinned ribbons with a plain material'
    report.limitations.push('No textures or vertex colors. Lash cards, hair cards and peach fuzz are left out.')
    return report
  }
  const posed=kind==='glb'||kind==='assembly'
  report.skin=posed?'Color, roughness and normals at the bind pose':'Neutral color, roughness and normals'
  report.eyes=look?.faceFidelity===true?'Iris relief, corneal clearcoat and transmission with opaque fallback':'Opaque eye materials'
  report.mouth='Fitted dentition with baked pigment and surface maps'
  if(output==='bake'){
    report.hair='Skin projection with separate lash geometry'
    report.limitations.push('Projection loses silhouette and parallax. Long tips can extend beyond the bake reach.')
  }else if(output!=='none'){
    if(output==='hybrid'){
      report.hair='Projected hair with skinned brow volume, selected strands and lashes'
      report.limitations.push('Projected strands lose parallax. Tips can extend beyond the bake reach.')
    }else report.hair=kind==='assembly'?'Skinned ribbons and separate editable curves':'Skinned ribbons or lash cards'
    report.limitations.push('Standard materials approximate fiber lighting. Fine strands need antialiasing.')
    if(kind==='animation'||kind==='assembly')
      report.limitations.push('Four-weight skinning approximates root motion. Use multi-weight animation for close shots in compatible viewers.')
  }
  if(output!=='none'&&kind==='assembly')report.limitations.push('A rigged assembly includes a Three.js helper for animated root attachment.')
  if(look?.faceFidelity===true)report.limitations.push('Corneal reflections and transmission depend on viewer support. Pupil size is baked at export.')
  report.limitations.push('Skin shading, lid shadows and mouth lighting stay in Humanoit. Surface maps are static.')
  if(look?.faceFidelity&&look.skinMotion!==false&&['animation','game','performance','assembly'].includes(kind))
    report.limitations.push('Optional expression color, normals, roughness and masks with bindFaceSkin(gltf) in three/face-skin.js. The atlas is static in standard viewers.')
  return report
}
