// Opt into the fitted connectivity rule. Keep the profile point-only:
// the browser derives edges from the verified fitted chart at load time.
export function installSurfaceFlow({assets,body}){
  const spec=JSON.parse(assets.get('model.json'))
  if(!body.surfaceFit||spec.body.surfaceFit!==1||Object.hasOwn(spec.body,'surfaceFlow'))
    throw Error('Expected fitted materials before surface flow')
  spec.body.surfaceFlow=1
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {version:1,vertices:body.vertexCount,quads:body.quads.length/4}
}

// A separate opt-in keeps the previous preview reproducible. The editor
// and workers derive the new surface from the same calibrated points.
export function installFittedMesh({assets,body}){
  const spec=JSON.parse(assets.get('model.json'))
  if(body.surfaceFlow!==1||spec.body.surfaceFlow!==1||!body.surfaceFit||spec.scan?.anchorFit!==1)
    throw Error('Run the structure conversion before fitting the mesh')
  spec.body.surfaceFlow=2
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {version:2,vertices:body.vertexCount,quads:body.quads.length/4}
}
