// The parameter values of a material instance, as the engine resolves them: the
// nearest value up its chain of parents, otherwise the default of the parameter
// expression in the master material or in a function it calls. The values come
// from the user's files. None are kept here.
import {readWired,objectPath} from './uasset.js'

const maxDepth=16
const check=(ok,label)=>{if(!ok)throw Error('Unsupported material · '+label)}

const global=info=>!info?.Association||info.Association.endsWith('GlobalParameter')
// Parameter names are not case sensitive.
const key=name=>name.toLowerCase()
const colour=()=>({R:0,G:0,B:0,A:0})

// A class default is not stored: 0, black, false or no texture.
const expressions=[
  [/^MaterialExpressionScalarParameter$/,'scalar',v=>v.DefaultValue??0],
  [/^MaterialExpressionVectorParameter$/,'vector',v=>v.DefaultValue??colour()],
  [/^MaterialExpressionStatic(Switch|Bool)Parameter$/,'switch',v=>v.DefaultValue??false],
  [/^MaterialExpressionTexture\w*Parameter\w*$/,'texture',(v,path)=>path('Texture')??null]
]
const instanceLists=[
  ['ScalarParameterValues','scalar',v=>v.ParameterValue??0],
  ['VectorParameterValues','vector',v=>v.ParameterValue??colour()],
  ['TextureParameterValues','texture',(v,path,at)=>path(at+'.ParameterValue')??null]
]
// Properties without which a value or the chain would be wrong.
const needed=/^(Parent|MaterialFunction|ParameterName|DefaultValue|Texture|(Scalar|Vector|Texture)ParameterValues|StaticParametersRuntime)\b/

const kinds=()=>({scalar:new Map(),vector:new Map(),texture:new Map(),switch:new Map()})

function read(pkg,item){
  // With connections read, or those of a large graph would count as unread.
  const {values,unread,more,refs}=readWired(pkg,item)
  check(!more&&!unread.some(u=>needed.test(u.path)),'a value of '+item.name+' was not read')
  return {values,path:at=>refs.has(at)?objectPath(pkg,refs.get(at)):undefined}
}

// entry: that of the instance in the package. locate(path) gives the entry of an
// object path, or undefined when the package does not have it, and open(entry)
// its package, read with links. Returns scalar, vector, texture and switch, each
// giving {value} or undefined for a parameter name. A texture is its object
// path.
export async function resolveInstance(entry,{locate,open}){
  const overrides=kinds(),defaults=kinds(),seen=new Set(),functions=new Set()
  const find=path=>path?locate(path):undefined

  async function load(entry){
    const pkg=await open(entry),stem=key(entry.slice(entry.lastIndexOf('/')+1,-7))
    const item=pkg.exports.find(e=>key(e.name)===stem&&/^Material(InstanceConstant|Function(Instance)?)?$/.test(e.cls))
    check(item,'no material in '+entry)
    return {pkg,item}
  }

  // The defaults of the expressions of one asset and of the functions it calls.
  async function collect(pkg,entry,depth,stack){
    for(const item of pkg.exports){
      if(item.cls==='MaterialExpressionMaterialFunctionCall'){
        // A function which the package does not have, such as one of the
        // engine, gives no defaults.
        const next=find(read(pkg,item).path('MaterialFunction'))
        if(next)await visit(next,depth+1,stack)
        continue
      }
      const expression=expressions.find(([cls])=>cls.test(item.cls))
      if(!expression)continue
      const {values,path}=read(pkg,item)
      if(!values.ParameterName||values.ParameterName==='None')continue
      const [,kind,value]=expression,id=key(values.ParameterName),next=value(values,path)
      const known=defaults[kind].get(id)
      if(!known)defaults[kind].set(id,{value:next,from:entry})
      else if(JSON.stringify(known.value)!==JSON.stringify(next))known.conflict=entry
    }
  }

  async function visit(entry,depth,stack){
    const id=key(entry)
    check(!stack.has(id),'material functions call each other at '+entry)
    check(depth<=maxDepth,'material functions nested too deep')
    // The same function called from two places is read once. Its own depth is
    // that of its first call.
    if(functions.has(id))return
    const {pkg,item}=await load(entry)
    // An instance of a function is not read: it gives no defaults, and the baker
    // fails only the output which needs it.
    if(item.cls==='MaterialFunctionInstance'){functions.add(id);return}
    check(item.cls==='MaterialFunction','not a material function: '+entry)
    stack.add(id)
    await collect(pkg,entry,depth,stack)
    stack.delete(id)
    functions.add(id)
  }

  for(let at=entry;;){
    check(!seen.has(key(at)),'the parents form a loop at '+at)
    check(seen.size<=maxDepth,'more than '+maxDepth+' parents')
    seen.add(key(at))
    const {pkg,item}=await load(at)
    if(item.cls==='Material'){
      await collect(pkg,at,0,new Set())
      break
    }
    check(item.cls==='MaterialInstanceConstant','not a material: '+at)
    const {values,path}=read(pkg,item)
    const set=(kind,info,value)=>{
      if(!info?.Name||!global(info))return
      const id=key(info.Name)
      if(!overrides[kind].has(id))overrides[kind].set(id,{value})
    }
    for(const [list,kind,value] of instanceLists)
      (values[list]??[]).forEach((v,i)=>set(kind,v.ParameterInfo,value(v,path,list+'['+i+']')))
    for(const v of values.StaticParametersRuntime?.StaticSwitchParameters??[])
      if(v.bOverride)set('switch',v.ParameterInfo,v.Value??false)
    const parent=find(path('Parent'))
    check(parent,'the parent of '+at+' is not in the package')
    at=parent
  }

  const lookup=kind=>parameter=>{
    const id=key(parameter),own=overrides[kind].get(id)
    if(own)return own
    const found=defaults[kind].get(id)
    if(!found)return
    check(!found.conflict,'two defaults of '+parameter+', in '+found.from+' and '+found.conflict)
    return {value:found.value}
  }
  return {scalar:lookup('scalar'),vector:lookup('vector'),texture:lookup('texture'),switch:lookup('switch')}
}
