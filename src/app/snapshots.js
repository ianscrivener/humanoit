const plain=value=>{
  const proto=Object.getPrototypeOf(value)
  return proto===Object.prototype||proto===null
}
const typed=value=>ArrayBuffer.isView(value)&&!(value instanceof DataView)

function sameBytes(a,b){
  if(a.byteLength!==b.byteLength)return false
  const W=a.byteOffset%4||b.byteOffset%4||a.byteLength%4?Uint8Array:Int32Array
  const n=a.byteLength/W.BYTES_PER_ELEMENT
  const x=new W(a.buffer,a.byteOffset,n),y=new W(b.buffer,b.byteOffset,n)
  for(let i=0;i<n;i++)if(x[i]!==y[i])return false
  return true
}

function assign(target,key,value){
  if(key==='__proto__')Object.defineProperty(target,key,{value,enumerable:true,writable:true,configurable:true})
  else target[key]=value
}

export function freeze(live,prev){
  if(typeof live!=='object'||live===null)return live
  if(Array.isArray(live)){
    const n=live.length,same=Array.isArray(prev)&&prev.length===n
    let out=same?null:new Array(n)
    for(let i=0;i<n;i++){
      const item=live[i]
      const value=item!==null&&typeof item==='object'?freeze(item,same?prev[i]:undefined):item
      if(out)out[i]=value
      else if(!Object.is(value,prev[i])){out=prev.slice(0,i);out[i]=value}
    }
    return out??prev
  }
  if(typed(live)){
    if(typed(prev)&&prev.constructor===live.constructor&&prev.length===live.length&&sameBytes(prev,live))return prev
    return live.slice()
  }
  if(!plain(live))return structuredClone(live)
  const keys=Object.keys(live)
  const base=prev!==null&&typeof prev==='object'&&!Array.isArray(prev)&&plain(prev)?prev:null
  const prevKeys=base?Object.keys(base):null
  let out=prevKeys?.length===keys.length?null:{}
  for(let i=0;i<keys.length;i++){
    const key=keys[i]
    const before=base&&Object.hasOwn(base,key)?base[key]:undefined
    const value=freeze(live[key],before)
    if(out){assign(out,key,value);continue}
    if(prevKeys[i]===key&&Object.is(value,before))continue
    out={}
    for(let j=0;j<i;j++)assign(out,keys[j],base[keys[j]])
    assign(out,key,value)
  }
  return out??base
}

const omitted=value=>value===undefined||typeof value==='function'||typeof value==='symbol'
const entry=value=>omitted(value)?null:value

const custom=value=>value!==null&&typeof value==='object'&&(!plain(value)&&!Array.isArray(value)||typeof value.toJSON==='function')
const serialized=(value,skip)=>JSON.stringify(skip!==undefined&&value!==null&&typeof value==='object'&&plain(value)?without(value,skip):value)

export function sameValue(a,b,skip){
  if(a===b)return true
  if(typed(a)&&typed(b)&&a.length===b.length&&typeof a[0]==='number'&&typeof b[0]==='number'){
    for(let i=0;i<a.length;i++)if(a[i]!==b[i]&&(Number.isFinite(a[i])||Number.isFinite(b[i])))return false
    return true
  }
  if(custom(a)||custom(b))return serialized(a,skip)===serialized(b,skip)
  const ta=typeof a,tb=typeof b
  if(ta==='number'||tb==='number'){
    const x=ta==='number'&&!Number.isFinite(a)?null:a,y=tb==='number'&&!Number.isFinite(b)?null:b
    return x===y
  }
  if(ta!=='object'||tb!=='object'||a===null||b===null)return false
  const listA=Array.isArray(a),listB=Array.isArray(b)
  if(listA||listB){
    if(!listA||!listB||a.length!==b.length)return false
    for(let i=0;i<a.length;i++)if(!sameValue(entry(a[i]),entry(b[i])))return false
    return true
  }
  let i=0,j=0
  const keysA=Object.keys(a),keysB=Object.keys(b)
  for(;;){
    while(i<keysA.length&&(keysA[i]===skip||omitted(a[keysA[i]])))i++
    while(j<keysB.length&&(keysB[j]===skip||omitted(b[keysB[j]])))j++
    if(i===keysA.length||j===keysB.length)return i===keysA.length&&j===keysB.length
    if(keysA[i]!==keysB[j]||!sameValue(a[keysA[i]],b[keysB[j]]))return false
    i++;j++
  }
}
function without(value,key){
  const {[key]:_,...rest}=value
  return rest
}
