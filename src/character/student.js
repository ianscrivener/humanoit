import {restoreRouting,centerPredictor} from './centered.js'

// Vertices driven by the same controls share a local predictor. Channel
// membership is part of the existing solver's connectivity contract.
export function groups(body){
  const bins=new Map(),{basisOffsets:starts,basisIds:channels}=body
  for(let i=0;i<starts.length-1;i++){
    const inputs=channels.subarray(starts[i],starts[i+1])
    if(!inputs.length)continue
    const key=inputs.join(',')
    if(!bins.has(key))bins.set(key,{vertices:[],width:inputs.length})
    bins.get(key).vertices.push(i)
  }
  return bins.values()
}

export function predict(layer,controls,out,derivative=false){
  const {rows,cols,rank,encoder,decoder}=layer
  if(controls.length!==cols||out.length!==rows)throw Error('Student input dimensions changed')
  if(layer.reference&&!derivative)out.set(layer.reference)
  else if(layer.bias&&!derivative)out.set(layer.bias)
  else out.fill(0)
  for(let k=0;k<rank;k++){
    let feature=0
    for(let j=0;j<cols;j++)feature+=(layer.center&&!derivative?controls[j]-layer.center[j]:controls[j])*encoder[j*rank+k]
    if(feature===0)continue
    for(let i=0,q=k*rows;i<rows;i++)out[i]+=decoder[q+i]*feature
  }
  return out
}

function column(layer,j,y){
  const {rows,rank,encoder,decoder}=layer
  y.fill(0)
  for(let k=0;k<rank;k++){
    const feature=encoder[j*rank+k]
    if(feature===0)continue
    for(let i=0,q=k*rows;i<rows;i++)y[i]+=decoder[q+i]*feature
  }
  return y
}

// The measurement solver and sculpt handles request derivatives with
// respect to the original controls. These are the student's exact linear
// Jacobian, computed once. No reference coefficients are loaded.
function jacobian(layer,transpose=false){
  const {rows,cols}=layer
  const y=new Float64Array(rows),result=new Float32Array(rows*cols)
  for(let j=0;j<cols;j++){
    column(layer,j,y)
    if(transpose)for(let i=0,k=j;i<rows;i++,k+=cols)result[k]=y[i]
    else result.set(y,j*rows)
  }
  return result
}

export function jacobianRow(layer,i,out){
  const {rows,cols,rank,encoder,decoder}=layer
  for(let j=0;j<cols;j++){
    let value=0
    for(let k=0,e=j*rank;k<rank;k++){
      const feature=encoder[e+k]
      if(feature!==0)value+=decoder[k*rows+i]*feature
    }
    out[j]=Math.fround(value)
  }
  return out
}

function settle(p,value){
  Object.defineProperty(p,'pca',{value,writable:true,enumerable:true,configurable:true})
  return value
}

function deferBasis(p,layer){
  let cached
  Object.defineProperty(p,'pca',{enumerable:true,configurable:true,
    get(){return settle(this,cached??=jacobian(layer))},
    set(value){if(value!==undefined){cached=value;settle(this,value)}}})
}

export function predictSurface(body,raw,out){
  const {base,basisIds,basisOffsets}=body
  if(!body.student[0]?.bias&&!body.originRaw)out.set(base)
  for(const layer of body.student){
    const {vertices,x,y}=layer
    const start=basisOffsets[vertices[0]]
    for(let j=0;j<x.length;j++)x[j]=raw[basisIds[start+j]]
    predict(layer,x,y)
    for(let i=0;i<vertices.length;i++){
      const v=3*vertices[i]
      for(let k=0;k<3;k++)out[v+k]=layer.bias||layer.reference?y[3*i+k]:out[v+k]+y[3*i+k]
    }
  }
  return out
}

export function bindStudent(id,model,bytes,spec,read){
  let cursor=0,index=0
  function layer(group,cols,rows){
    const b=spec[index++]
    if(!b||b.group!==group||cols!==b.cols||rows!==b.rows||b.offset!==cursor||
       !Number.isSafeInteger(b.rank)||b.rank<1||b.rank>Math.min(cols,rows)||typeof b.float!=='boolean')
      throw Error('Invalid student layer '+group)
    const rank=b.rank
    let bias
    if(b.position){
      if(id!=='body'||!(group.startsWith('surface')||group==='joints'))throw Error('Unexpected intercept')
      bias=read(bytes,['f4',cursor,rows])
      if(!bias.every(Number.isFinite))throw Error('Invalid absolute position')
      cursor+=bias.byteLength
    }
    const encoder=read(bytes,[b.wide?'f8':'f4',cursor,cols*rank])
    cursor+=encoder.byteLength
    const decoder=read(bytes,[b.float?'f4':'i2',cursor,rank*rows])
    cursor=Math.ceil((cursor+decoder.byteLength)/4)*4
    if(!encoder.every(Number.isFinite)||b.float&&!decoder.every(Number.isFinite))throw Error('Invalid student weights')
    return {encoder,decoder,rows,cols,rank,bias}
  }
  if(id==='body'){
    const centered=!!model.originRaw
    if(centered)restoreRouting(model,spec)
    const basis=model.basis=new Float32Array(3*model.basisIds.length)
    const absolute=!!spec[0]?.position
    if(absolute||centered){
      if(model.base||model.jointBase)throw Error('Conflicting neutral geometry')
      model.base=new Float32Array(3*model.vertexCount).fill(NaN)
    }
    model.student=[]
    for(const {vertices,width} of groups(model)){
      const l=layer('surface'+model.student.length,width,vertices.length*3)
      if(absolute!==!!l.bias)throw Error('Mixed position formats')
      if(centered){
        const start=model.basisOffsets[vertices[0]]
        const center=Float64Array.from({length:width},(_,j)=>model.originRaw[model.basisIds[start+j]])
        centerPredictor(l,model.originMesh,model.unfitMesh,center,vertices)
      }
      model.student.push({...l,vertices,x:new Float64Array(width),y:new Float64Array(l.rows)})
      const j=jacobian(l)
      for(let i=0;i<vertices.length;i++){
        if(absolute)model.base.set(l.bias.subarray(3*i,3*i+3),3*vertices[i])
        const offset=model.basisOffsets[vertices[i]]
        for(let k=0;k<width;k++)for(let c=0;c<3;c++)basis[3*(offset+k)+c]=j[k*l.rows+3*i+c]
      }
    }
    // Existing saved raw controls and linear measurement equations are
    // expressed at zero. Derive their intercept, never load a neutral mesh.
    const zero=centered?new Float64Array(model.rawNames.length):null
    if(centered)predictSurface(model,zero,model.base)
    if((absolute||centered)&&!model.base.every(Number.isFinite))throw Error('Incomplete neutral geometry')
    const joints=layer('joints',model.rawNames.length-model.shapeCount,absolute||centered?3*model.jointNames.length:model.jointBase.length)
    if(absolute!==!!joints.bias)throw Error('Mixed joint position formats')
    if(centered){
      centerPredictor(joints,model.originJoints,model.unfitJoints,model.originRaw.slice(model.shapeCount))
      model.jointPredictor=joints
      model.jointBase=Float32Array.from(predict(joints,zero.subarray(model.shapeCount),new Float64Array(joints.rows)))
    }else if(absolute){
      model.jointBase=joints.bias.slice()
      model.jointPredictor=joints
    }
    model.jointBasis=jacobian(joints,true)
    model.globalBasis=jacobian(layer('globals',model.globalCount,model.rawNames.length),true)
  }else if(id==='face'||id==='fitting'){
    for(const [i,p] of model.patches.entries()){
      const l=layer('face'+i,p.modes,model[p.id+'Ids'].length*3)
      p.student=l
      deferBasis(p,l)
      if(id==='face')model[p.id+'PcaScale']=new Float32Array(p.modes).fill(1)
    }
  }else if(id==='skinning'){
    model.predictor=layer(id,16,model.jointIds.length)
  }else if(id==='pose'){
    model.predictor=layer(id,16,model.count)
    model.basis=jacobian(model.predictor,true)
  }else throw Error('Unexpected student model')
  if(index!==spec.length||cursor!==bytes.length)throw Error('Student file size mismatch')
}
