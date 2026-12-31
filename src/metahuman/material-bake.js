// Evaluates the outputs of the graph of an uncooked Unreal material over the
// first UV set, strip by strip. Only the expressions named in compute() are
// known; any other one fails the output which needs it, never the whole
// material. Colours are combined linear and stored as sRGB.

// work: computed expressions times pixels, for one baker, well above what large
// graphs take at full size.
export const bakeLimits={size:2048,constantSize:64,strip:16,nodes:512,depth:128,walk:4096,work:1e10}
const threshold=.00001

const fail=reason=>{throw Error(reason)}
const toLinear=Float32Array.from({length:256},(_,i)=>{const x=i/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4})
const unit=x=>x>0?x<1?x:1:0
export const srgbByte=x=>{const v=unit(x);return Math.round(255*(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055))}
export const linearByte=x=>Math.round(255*unit(x))

// A value has n channels: c, the numbers of a constant, or a, n numbers a pixel.
const constant=c=>({n:c.length,c})
// Numbers as a file states them, which may be anything.
const stated=list=>list.every(Number.isFinite)?constant(list):fail('A constant is not a finite number.')
const channel=(x,k)=>x.n===1?0:k

// f applied to each channel, of one, two, three or five inputs. A single
// channel goes with any number of them.
function zip(length,f,...xs){
  const n=Math.max(...xs.map(x=>x.n))
  if(xs.some(x=>x.n!==n&&x.n!==1))fail('The channels of two inputs do not match.')
  if(xs.every(x=>x.c))return constant(Array.from({length:n},(_,k)=>f(...xs.map(x=>x.c[channel(x,k)]))))
  const a=new Float32Array(length*n)
  for(let k=0;k<n;k++){
    const [p,q,r,s,t]=xs.map(x=>x.a??x.c),[ps,qs=0,rs=0,ss=0,ts=0]=xs.map(x=>x.a?x.n:0)
    const [pk,qk=0,rk=0,sk=0,tk=0]=xs.map(x=>channel(x,k))
    if(xs.length===1)for(let i=0;i<length;i++)a[i*n+k]=f(p[i*ps+pk])
    else if(xs.length===2)for(let i=0;i<length;i++)a[i*n+k]=f(p[i*ps+pk],q[i*qs+qk])
    else if(xs.length===3)for(let i=0;i<length;i++)a[i*n+k]=f(p[i*ps+pk],q[i*qs+qk],r[i*rs+rk])
    else if(xs.length===5)for(let i=0;i<length;i++)a[i*n+k]=f(p[i*ps+pk],q[i*qs+qk],r[i*rs+rk],s[i*ss+sk],t[i*ts+tk])
    else fail('This number of inputs is not combined.')
  }
  return {n,a}
}

function pick(length,x,list){
  if(x.n===1)return x
  // A list from a file may be as long as any array, and each entry is a plane.
  if(list.length>4)fail('More than four channels are taken.')
  if(list.some(k=>k>=x.n))fail('A channel which the input does not have is asked for.')
  if(x.c)return constant(list.map(k=>x.c[k]))
  const a=new Float32Array(length*list.length)
  list.forEach((k,j)=>{for(let i=0;i<length;i++)a[i*list.length+j]=x.a[i*x.n+k]})
  return {n:list.length,a}
}

function join(length,x,y){
  const n=x.n+y.n
  if(n>4)fail('More than four channels are appended.')
  if(x.c&&y.c)return constant([...x.c,...y.c])
  const a=new Float32Array(length*n)
  for(const [v,offset] of [[x,0],[y,x.n]])for(let k=0;k<v.n;k++)
    for(let i=0;i<length;i++)a[i*n+offset+k]=v.a?v.a[i*v.n+k]:v.c[k]
  return {n,a}
}

// The mean of a texture, linear for sRGB, and whether it is of one colour.
function measure(image){
  const {data,channels,width,height,depth,srgb}=image,max=depth===16?65535:255
  const sum=[0,0,0,0],first=Array.from({length:channels},(_,k)=>data[k])
  let uniform=true
  for(let p=0;p<width*height*channels;p+=channels){
    for(let k=0;k<channels;k++){
      const x=data[p+k]
      if(x!==first[k])uniform=false
      sum[k]+=srgb&&depth===8&&k<3?toLinear[x]:x/max
    }
  }
  const mean=sum.map(v=>v/(width*height))
  return {uniform,mean:channels===1?[mean[0],mean[0],mean[0],1]:mean}
}

const sampled=/^MaterialExpressionTextureSample(Parameter2D)?$/
// Expressions which may stand between a texture and its coordinates.
const ofCoordinates=/^MaterialExpression(Multiply|Add|Subtract|Divide|Sine|Cosine|DotProduct|AppendVector|ComponentMask|Reroute|MaterialFunctionCall|Constant\w*|ScalarParameter|VectorParameter|StaticSwitchParameter)$/
// What coordinates lead to: a UV set, and whether it does not arrive as it is.
const reached=1,moved=2

// graph: {node(number) → {cls,values,path(property)}, outputs: the numbers of
// its FunctionOutput expressions, call(node) → the graph of the function of a
// call}. parameters: scalar, vector, switch and texture, each name → {value} or
// undefined. load(path) → the pixels of a texture as readSharedTexture returns
// them.
export function createBaker({graph,parameters,load,limits=bakeLimits}){
  const images=new Map(),summaries=new Map(),arrivals=new Map()
  let work=0
  const image=path=>{
    if(!images.has(path))images.set(path,load(path))
    return images.get(path)
  }
  // What a sample needs to know of a texture. The pixels of one which only
  // lends its mean are not kept: keep says whether they are read one by one.
  async function summary(path,keep){
    let out=summaries.get(path)
    if(!out){
      const held=images.has(path),pixels=await image(path)
      summaries.set(path,out={width:pixels.width,height:pixels.height,...measure(pixels)})
      if(!held&&(out.uniform||!keep))images.delete(path)
    }
    return out
  }
  // A scope is a graph and, inside a function, the call which led there.
  const top={id:'',graph}
  const nodeOf=(scope,k)=>scope.graph.node(k)??fail('A connected expression is missing.')
  const kindOf=node=>node.cls.replace(/^MaterialExpression/,'')
  const parameter=(kind,name)=>name===undefined||name==='None'?undefined:parameters[kind](name)?.value
  const pathOf=node=>parameter('texture',node.values.ParameterName)??node.path('Texture')
  const branch=node=>parameter('switch',node.values.ParameterName)??node.values.DefaultValue===true?'A':'B'

  // Kept for the baker: every strip enters the same calls again, and the work
  // limit does not count what that takes. Equal ids are the same chain of calls.
  const calls=new Map(),inputsOf=new WeakMap()
  async function enter(scope,k,output){
    const id=scope.id+'>'+k,key=id+'/'+output,known=calls.get(key)
    if(known)return known
    const node=nodeOf(scope,k)
    const inner=await scope.graph.call(node)??fail('The function of an expression is not in the package.')
    const wanted=node.values.FunctionOutputs?.[output]?.ExpressionOutputId
    const end=inner.outputs.find(n=>{
      const found=inner.node(n)
      return found.cls==='MaterialExpressionFunctionOutput'&&found.values.Id===wanted
    })
    if(!end)fail('The output of a function is not found.')
    if(!inputsOf.has(node))
      inputsOf.set(node,new Map((node.values.FunctionInputs??[]).map(x=>[x.ExpressionInputId,x.Input])))
    const out=[{id,graph:inner,inputs:inputsOf.get(node),outer:scope},end]
    calls.set(key,out)
    return out
  }

  // Whether a factor of a multiplication is one.
  function isOne(scope,w,unconnected){
    if(!w?.node)return unconnected===1
    const node=nodeOf(scope,w.node),kind=kindOf(node),v=node.values
    if(kind==='Constant')return v.R===1
    return kind==='ScalarParameter'&&(parameter('scalar',v.ParameterName)??v.DefaultValue)===1
  }

  // 'plain' for the first UV set as it is, 'repeated' for one which is scaled,
  // turned or moved. Other sets and unknown sources fail. node: a texture
  // sample.
  async function coordinates(scope,node){
    const wire=node.values.Coordinates
    if(!wire?.node){
      if(node.values.ConstCoordinate)fail('A texture uses another UV set.')
      return 'plain'
    }
    let left=limits.walk
    const path=new Set()
    async function walk(at,w,depth){
      if(!w?.node)return 0
      const key=at.id+'/'+w.node+'/'+w.output
      let out=arrivals.get(key)
      if(out===undefined){
        if(path.has(key))fail('The expressions form a loop.')
        if(!left--||depth>=limits.depth)fail('The coordinates of a texture are too complex.')
        path.add(key)
        out=await step(at,w,depth+1)
        path.delete(key)
        arrivals.set(key,out)
      }
      // A mask which takes other channels than U and V changes them.
      return w.mask&&w.mask.join()!=='0,1'?out|moved:out
    }
    async function step(at,w,depth){
      const node=nodeOf(at,w.node),kind=kindOf(node),v=node.values
      if(kind==='TextureCoordinate'){
        if(v.CoordinateIndex)fail('A texture uses another UV set.')
        const changed=(v.UTiling??1)!==1||(v.VTiling??1)!==1||v.UnMirrorU===true||v.UnMirrorV===true
        return changed?reached|moved:reached
      }
      if(kind==='FunctionInput'){
        const outer=at.inputs?.get(v.Id)
        // An input which the call leaves open takes its preview.
        return outer?.node?walk(at.outer,outer,depth):walk(at,v.Preview,depth)
      }
      if(!ofCoordinates.test(node.cls))fail('The coordinates of a texture come from '+kind+'.')
      if(kind==='Reroute')return walk(at,v.Input,depth)
      if(kind==='StaticSwitchParameter')return walk(at,v[branch(node)],depth)
      if(kind==='MaterialFunctionCall'){
        const [inner,end]=await enter(at,w.node,w.output)
        return walk(inner,inner.graph.node(end).values.A,depth)
      }
      if(kind==='Multiply'){
        if(v.B?.node&&isOne(at,v.A,v.ConstA??0))return walk(at,v.B,depth)
        if(v.A?.node&&isOne(at,v.B,v.ConstB??1))return walk(at,v.A,depth)
      }
      let out=kind==='ComponentMask'&&v.R&&v.G&&!v.B&&!v.A?0:moved
      for(const x of Object.values(v))out|=await walk(at,x,depth)
      return out
    }
    const found=await walk(scope,wire,0)
    if(!(found&reached))fail('The coordinates of a texture are not known.')
    return found&moved?'repeated':'plain'
  }

  // Calls visit for every texture sample which the wire leads to, following the
  // chosen side of a static switch only.
  async function samples(wire,visit){
    const seen=new Set(),path=new Set()
    const walk=async(scope,w,depth)=>{
      if(!w?.node)return
      const key=scope.id+'/'+w.node+'/'+w.output
      if(path.has(key))fail('The expressions form a loop.')
      if(seen.has(key))return
      if(seen.size>=limits.walk||depth>=limits.depth)fail('The material has too many expressions.')
      seen.add(key)
      path.add(key)
      const node=nodeOf(scope,w.node),kind=kindOf(node),v=node.values
      if(sampled.test(node.cls))await visit(scope,node)
      else if(kind==='StaticSwitchParameter')await walk(scope,v[branch(node)],depth+1)
      else if(kind==='FunctionInput')await walk(scope.outer??scope,scope.inputs?.get(v.Id),depth+1)
      else if(kind==='MaterialFunctionCall'){
        const [inner,end]=await enter(scope,w.node,w.output)
        await walk(inner,inner.graph.node(end).values.A,depth+1)
      }else for(const x of Object.values(v))if(x&&typeof x==='object'&&'node' in x)await walk(scope,x,depth+1)
      path.delete(key)
    }
    await walk(top,wire,0)
  }

  // The side of the square to bake the wires at: that of the largest texture
  // which is read pixel by pixel. What fails here fails again in bake(). notes
  // is told when the side is cut to the limit.
  async function size(wires,notes){
    let side=0
    for(const wire of wires)try{
      await samples(wire,async(scope,node)=>{
        try{
          const path=pathOf(node)
          if(!path)return
          const plain=await coordinates(scope,node).then(where=>where==='plain',e=>{
            if(e instanceof RangeError)throw e
            return false
          })
          const found=await summary(path,plain)
          if(plain&&!found.uniform)side=Math.max(side,found.width,found.height)
        }catch(e){if(e instanceof RangeError)throw e}
      })
    }catch(e){if(e instanceof RangeError)throw e}
    if(side>limits.size)notes?.add('Maps above '+limits.size+' pixels are reduced.')
    return side?Math.min(side,limits.size):limits.constantSize
  }

  // The values of one strip of rows.
  function strip(side,from,rows,notes){
    const length=side*rows,memo=new Map(),open=Symbol('open')
    let depth=0
    async function input(scope,w,otherwise){
      if(!w?.node)return otherwise===undefined?fail('An input is not connected.'):stated([otherwise])
      const x=await value(scope,w.node,w.output)
      return w.mask?.length?pick(length,x,w.mask):x
    }
    async function value(scope,k,output){
      const key=scope.id+'/'+k+'/'+output,known=memo.get(key)
      if(known===open)fail('The expressions form a loop.')
      if(known)return known
      if(memo.size>=limits.nodes||depth>=limits.depth)fail('The material has too many expressions.')
      work+=length
      if(work>limits.work)fail('The material takes too much work to bake.')
      memo.set(key,open)
      depth++
      const out=await compute(scope,k,output)
      depth--
      memo.set(key,out)
      return out
    }
    async function sample(scope,node){
      const path=pathOf(node)??fail('A texture is not named.')
      if(node.values.TextureObject?.node)fail('A texture comes from another expression.')
      // Its stored values are not what the engine reads from it.
      if(node.values.SamplerType==='SAMPLERTYPE_Normal')fail('A normal map is read as a value.')
      const where=await coordinates(scope,node).catch(e=>e)
      if(where instanceof RangeError)throw where
      const reduced=node.values.MipValueMode==='TMVM_MipLevel'
      const {uniform,mean}=await summary(path,where==='plain'&&!reduced)
      // One colour is the same at any coordinates.
      if(uniform)return constant(mean)
      if(where instanceof Error)throw where
      if(where!=='plain'||reduced){
        notes.add('A repeated or reduced texture is replaced by its mean colour.')
        return constant(mean)
      }
      const {width,height,channels,depth:bits,srgb,data}=await image(path),max=bits===16?65535:255
      const read=srgb&&bits===8?i=>toLinear[data[i]]:i=>data[i]/max
      const a=new Float32Array(length*4)
      for(let y=0,o=0;y<rows;y++){
        const line=Math.min(height-1,Math.floor((from+y+.5)*height/side))*width
        for(let x=0;x<side;x++,o+=4){
          const p=(line+Math.min(width-1,Math.floor((x+.5)*width/side)))*channels
          if(channels===1){a[o]=a[o+1]=a[o+2]=read(p);a[o+3]=1}
          else{a[o]=read(p);a[o+1]=read(p+1);a[o+2]=read(p+2);a[o+3]=data[p+3]/max}
        }
      }
      return {n:4,a}
    }
    async function compute(scope,k,output){
      const node=nodeOf(scope,k),v=node.values,kind=kindOf(node)
      const get=(key,otherwise)=>input(scope,v[key],otherwise)
      const two=async(f,a,b)=>zip(length,f,await get('A',a),await get('B',b))
      const colour=({R=0,G=0,B=0,A=0}={})=>stated([R,G,B,A])
      switch(kind){
        case 'Constant':return stated([v.R??0])
        case 'Constant2Vector':return stated([v.R??0,v.G??0])
        case 'Constant3Vector':return constant(colour(v.Constant).c.slice(0,3))
        case 'Constant4Vector':return colour(v.Constant)
        case 'ScalarParameter':return stated([parameter('scalar',v.ParameterName)??v.DefaultValue??0])
        case 'VectorParameter':return colour(parameter('vector',v.ParameterName)??v.DefaultValue)
        case 'StaticSwitchParameter':return get(branch(node))
        case 'Reroute':return get('Input')
        case 'TextureSample':case 'TextureSampleParameter2D':return sample(scope,node)
        case 'Add':return two((a,b)=>a+b,v.ConstA??0,v.ConstB??1)
        case 'Subtract':return two((a,b)=>a-b,v.ConstA??1,v.ConstB??1)
        case 'Multiply':return two((a,b)=>a*b,v.ConstA??0,v.ConstB??1)
        case 'Divide':return two((a,b)=>b?a/b:0,v.ConstA??1,v.ConstB??2)
        case 'Max':return two((a,b)=>Math.max(a,b),v.ConstA??0,v.ConstB??1)
        case 'Power':return zip(length,(a,b)=>Math.max(a,0)**b,await get('Base'),await get('Exponent',v.ConstExponent??2))
        case 'OneMinus':return zip(length,a=>1-a,await get('Input'))
        case 'Saturate':return zip(length,unit,await get('Input'))
        case 'LinearInterpolate':return zip(length,(a,b,t)=>a+(b-a)*t,
          await get('A',v.ConstA??0),await get('B',v.ConstB??1),await get('Alpha',v.ConstAlpha??.5))
        case 'If':{
          const a=await get('A'),b=await get('B',v.ConstB??0)
          const more=await get('AGreaterThanB'),less=await get('ALessThanB')
          const equal=v.AEqualsB?.node?await get('AEqualsB'):more
          const [near]=stated([v.EqualsThreshold??threshold]).c
          return zip(length,(a,b,m,l,e)=>Math.abs(a-b)<=near?e:a>b?m:l,a,b,more,less,equal)
        }
        case 'ComponentMask':return pick(length,await get('Input'),['R','G','B','A'].flatMap((key,i)=>v[key]?[i]:[]))
        case 'AppendVector':return join(length,await get('A'),await get('B'))
        case 'Desaturation':{
          const x=await get('Input'),{R=.3,G=.59,B=.11}=v.LuminanceFactors??{}
          stated([R,G,B])
          if(x.n===1)return x
          const [r,g,b]=[0,1,2].map(i=>pick(length,x,[i]))
          const grey=zip(length,(r,g,b)=>r*R+g*G+b*B,r,g,b)
          return v.Fraction?.node?zip(length,(a,g,t)=>a+(g-a)*t,pick(length,x,[0,1,2]),grey,await get('Fraction')):grey
        }
        case 'FunctionInput':{
          const w=scope.inputs?.get(v.Id)
          return w?.node?input(scope.outer,w):fail('An input of a function is not connected.')
        }
        case 'MaterialFunctionCall':{
          const [inner,end]=await enter(scope,k,output)
          return input(inner,inner.graph.node(end).values.A)
        }
      }
      return fail('The expression '+kind+' is not supported.')
    }
    return wire=>input(top,wire)
  }

  // One output as side×side pixels of channels bytes each, 1 or 3. A wire which
  // is not connected takes its constant, else unset.
  async function bake(wire,{side,channels,encode,unset}){
    const out=new Uint8Array(side*side*channels),notes=new Set()
    for(let from=0;from<side;from+=limits.strip){
      const rows=Math.min(limits.strip,side-from)
      const x=wire?.node?await strip(side,from,rows,notes)(wire):
        stated(wire?.constant??[unset??fail('Nothing is connected.')])
      if(x.n!==1&&x.n<channels)fail('The output has too few channels.')
      for(let i=0,o=from*side*channels;i<side*rows;i++)
        for(let k=0;k<channels;k++,o++)out[o]=encode(x.c?x.c[channel(x,k)]:x.a[i*x.n+channel(x,k)])
    }
    return {data:out,notes:[...notes]}
  }

  return {size,bake,samples,coordinates,image,pathOf}
}
