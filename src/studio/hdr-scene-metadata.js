// Radiance headers permit comment lines. Keep our namespaced payload on
// short ASCII comment lines so ordinary RGBE readers ignore it; do not
// re-encode pixels, modify unrelated header fields, or hash a file into itself.
import {backgroundLimit,checkedCalibration} from './background-settings.js'
import {panoramaSize} from './background-texture.js'

const prefix='# HUMANOIT_SCENE_'
const begin=prefix+'BEGIN',end=prefix+'END',data=prefix+'DATA '
const limit=16384,headerLimit=65536,encodedLimit=4*Math.ceil(limit/3)
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true})
const error=()=>Error('Invalid embedded Humanoit HDR scene metadata.')
function header(raw){
  if(!(raw instanceof Uint8Array)||!raw.length||raw.length>backgroundLimit)throw Error('Invalid HDR file size.')
  const {width,height}=panoramaSize(raw,'hdr')
  // Only inspect header lines, never decode binary RGBE scanlines.
  const scan=raw.subarray(0,headerLimit)
  let pos=0,blank=-1,resolution=-1,first=-1,last=-1,closed=false,encoded=''
  const text=new TextDecoder()
  while(pos<scan.length){
    const start=pos,nl=scan.indexOf(10,pos)
    if(nl<0||nl>=headerLimit)break
    pos=nl+1
    const line=text.decode(raw.subarray(start,nl)).replace(/\r$/,'')
    if(/^-Y\s+\d+\s+\+X\s+\d+\s*$/.test(line)){
      resolution=start;break
    }
    if(line==='')blank=start
    if(line===begin){
      if(first!==-1||blank!==-1)throw error()
      first=start
    }else if(line.startsWith(data)){
      if(first===-1||closed||blank!==-1)throw error()
      const chunk=line.slice(data.length)
      if(!/^[A-Za-z0-9+/=]{1,96}$/.test(chunk))throw error()
      encoded+=chunk
      if(encoded.length>encodedLimit)throw error()
    }else if(line===end){
      if(first===-1||closed||!encoded||blank!==-1)throw error()
      last=pos;closed=true
    }else if(line.startsWith(prefix)||first!==-1&&!closed)throw error()
  }
  if(resolution===-1||first!==-1&&!closed)throw error()
  return {insert:blank===-1?resolution:blank,first,last,encoded,width,height,
    newline:scan[scan.indexOf(10)-1]===13?'\r\n':'\n'}
}
function assetFor(raw,h){
  return {id:'0'.repeat(64),name:'embedded.hdr',format:'hdr',size:raw.length,width:h.width,height:h.height}
}
function unpack(h,raw){
  if(!h.encoded)return null
  let item
  try{
    const binary=atob(h.encoded)
    if(binary.length>limit||btoa(binary)!==h.encoded)throw error()
    item=JSON.parse(decoder.decode(Uint8Array.from(binary,c=>c.charCodeAt(0))))
  }catch{throw error()}
  if(!item||item.version!==1||!item.settings||Object.hasOwn(item.settings,'id')||
    Object.keys(item).some(k=>!['version','settings','metadata','fov'].includes(k)))throw error()
  const asset=assetFor(raw,h)
  const checked=checkedCalibration({...item,version:3,id:asset.id,settings:{...item.settings,id:asset.id}},asset)
  const {id,...settings}=checked.settings
  return {version:1,settings,...(checked.fov===undefined?{}:{fov:checked.fov}),
    ...(checked.metadata===undefined?{}:{metadata:checked.metadata})}
}
export function readEmbeddedHdrScene(raw){
  return unpack(header(raw),raw)
}
// Convert an embedded record to a local, exact-content-ID calibration only
// after the asset itself has been imported and its hash calculated.
export function embeddedCalibration(scene,asset){
  if(!scene)return null
  if(asset.format!=='hdr'||scene.version!==1)throw error()
  return checkedCalibration({...scene,version:3,id:asset.id,settings:{...scene.settings,id:asset.id}},asset)
}
export function embedHdrScene(raw,asset,record){
  const h=header(raw)
  // Reject damaged existing metadata rather than silently overwriting it.
  unpack(h,raw)
  if(asset.format!=='hdr'||asset.size!==raw.length||asset.width!==h.width||asset.height!==h.height)throw Error('HDR attachment does not match the original file.')
  const valid=checkedCalibration(record,asset),{id,...settings}=valid.settings
  // The old wire field remains only for legacy calibration compatibility.
  const scene={version:1,settings,...(valid.fov===undefined?{}:{fov:valid.fov}),
    ...(valid.metadata===undefined?{}:{metadata:valid.metadata})}
  const bytes=encoder.encode(JSON.stringify(scene))
  if(bytes.length>limit)throw Error('Embedded scene metadata exceeds 16 KiB.')
  const b64=btoa(String.fromCharCode(...bytes))
  const lines=[begin,...b64.match(/.{1,96}/g).map(part=>data+part),end]
  const block=encoder.encode(lines.join(h.newline)+h.newline)
  const start=h.first===-1?h.insert:h.first,stop=h.last===-1?start:h.last
  if(h.insert+block.length-(stop-start)>=headerLimit||raw.length+block.length-(stop-start)>backgroundLimit)
    throw Error('Calibrated HDR exceeds the supported file or header size.')
  const out=new Uint8Array(raw.length+block.length-(stop-start))
  out.set(raw.subarray(0,start));out.set(block,start);out.set(raw.subarray(stop),start+block.length)
  return out
}
