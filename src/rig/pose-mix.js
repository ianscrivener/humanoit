// Standalone Three.js adapter. Bind once at rest before starting playback.
// const pose = bindPoseMix(gltf.scene)
// pose({jawOpen: .5, mouthSmileLeft: .8, eyeBlinkRight: .22})
// pose({}) releases the calibrated facial joints. A missing frame holds.

const unit=x=>Number.isFinite(x)?Math.max(0,Math.min(1,x)):0

// Each sparse vector encodes fitted local joint displacements from rest.
// The first two samples of an axis constrain a quadratic at 0, 0.5 and 1.
// Pair samples encode only the nonlinear part after subtracting both axes.
export function jointMix(model,input,out=new Float64Array(model.bones.length*10)){
  out.fill(0)
  const add=(row,w)=>{
    if(!w||!row)return
    for(let i=0;i<row.length;i+=2)out[row[i]]+=w*row[i+1]*model.step
  }
  let dot=0,len=0
  for(const [name,mid,end] of model.axes){
    const x=unit(input[name]),r=model.reference[name]
    dot+=x*r;len+=r*r
    add(mid,4*x*(1-x))
    add(end,x*(2*x-1))
  }
  for(const [a,b,end,aa,ab,ba] of model.pairs){
    const x=unit(input[a]),y=unit(input[b])
    if(!x||!y)continue
    if(!aa){add(end,x*y);continue}
    const hx=4*x*(1-x),hy=4*y*(1-y),ex=x*(2*x-1),ey=y*(2*y-1)
    add(aa,hx*hy)
    add(ab,hx*ey)
    add(ba,ex*hy)
    add(end,ex*ey)
  }
  // Extra knots follow the artist's whole expression. Fade corrections
  // with distance from this path, preserving every isolated control.
  const t=unit(dot/len)
  if(t&&model.path.length){
    let distance=0,overlap=1
    for(const [name] of model.axes){
      const x=unit(input[name]),r=t*model.reference[name]
      distance+=(x-r)**2
      if(r>0)overlap=Math.min(overlap,x/r)
    }
    const fade=overlap*Math.exp(-5*distance),k=model.path.length*t,i=Math.floor(k)
    add(model.path[i-1],fade*(1+i-k))
    add(model.path[i],fade*(k-i))
  }
  return out
}

export function bindPoseMix(scene){
  let model
  const bones=new Map()
  scene.traverse(node=>{
    model??=node.userData?.ultrahuman?.poseMix
    if(node.isBone)bones.set(node.name,node)
  })
  if(model?.version!==1)throw Error('This scene has no supported joint mix.')
  if(model.samples)return bindShapeMix(scene,model)
  const active=new Set(),missing=[],rows=[]
  const collect=row=>{for(let i=0;i<row.length;i+=2)active.add(Math.floor(row[i]/10))}
  for(const [,a,b] of model.axes){collect(a);collect(b)}
  for(const [,,...terms] of model.pairs)for(const row of terms)collect(row)
  for(const v of model.path)collect(v)
  for(const i of active){
    const node=bones.get(model.bones[i])
    if(!node){missing.push(model.bones[i]);continue}
    const base=[...node.position.toArray(),...node.quaternion.toArray(),...node.scale.toArray()]
    rows.push({node,base,offset:10*i})
  }
  const delta=new Float64Array(model.bones.length*10),v=new Float64Array(10)
  const pose=input=>{
    if(!input||!rows.length)return false
    jointMix(model,input,delta)
    for(const {node,base,offset} of rows){
      for(let i=0;i<10;i++)v[i]=base[i]+delta[offset+i]
      node.position.fromArray(v)
      node.quaternion.fromArray(v,3).normalize()
      node.scale.fromArray(v,7)
    }
    return true
  }
  return Object.assign(pose,{missing,inputs:model.axes.map(a=>a[0]),reference:{...model.reference}})
}

// The reduced game skeleton has no facial joints. Use the largest shared
// fraction of the calibrated mix, then add independent residual controls.
function bindShapeMix(scene,{reference,samples}){
  const inputs=Object.keys(reference),names=[...inputs,...samples]
  const meshes=[]
  scene.traverse(node=>{
    const dict=node.morphTargetDictionary
    if(node.morphTargetInfluences&&dict&&names.every(name=>Object.hasOwn(dict,name))){
      meshes.push({values:node.morphTargetInfluences,indices:names.map(name=>dict[name])})
    }
  })
  const pose=input=>{
    if(!input||!meshes.length)return false
    let t=1
    for(const key of inputs)if(reference[key]>0)t=Math.min(t,unit(input[key])/reference[key])
    for(const {values,indices} of meshes){
      for(const [i,key] of inputs.entries())values[indices[i]]=Math.max(0,unit(input[key])-reference[key]*t)
      for(let j=0;j<samples.length;j++)values[indices[inputs.length+j]]=Math.max(0,1-Math.abs(samples.length*t-(j+1)))
    }
    return true
  }
  return Object.assign(pose,{inputs,reference:{...reference},missing:meshes.length?[]:names})
}
