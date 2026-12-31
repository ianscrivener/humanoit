// Plain data only. Keep validation independent of the renderer, editor and filesystem.
export const accessoryBudget = 48_000_000
const fail = field => { throw new Error('Invalid accessory ' + field) }
const own = (v, keys, field) => {
  if (!v || typeof v !== 'object' || Object.getPrototypeOf(v) !== Object.prototype ||
      Object.keys(v).some(k => !keys.includes(k))) fail(field)
}
function text(s, field) {
  if (typeof s !== 'string' || !s.trim() || s.length>128 || /[\0-\x1f\x7f]/.test(s)) fail(field)
}
function scalar(n, min, max, field) {
  if (!Number.isFinite(n) || n<min || n>max) fail(field)
}
function vector(a, n, min, max, field, integer=false) {
  if (!Array.isArray(a) || a.length!==n) fail(field)
  for(let i=0;i<n;i++){
    const x=a[i]
    if (!Number.isFinite(x) || x<min || x>max || (integer && !Number.isInteger(x))) fail(field)
  }
}
function unit(q,i) {
  if (Math.abs(1-Math.hypot(q[i],q[i+1],q[i+2],q[i+3]))>.001) fail('quaternion')
}
function material(m,source) {
  own(m,['name','color','opacity','roughness','metalness','alphaTest','map','normalMap','mapImage','normalImage','unlit','doubleSided'],'material')
  text(m.name,'material label')
  if (typeof m.color!=='string'||!/^#[0-9a-f]{6}$/i.test(m.color)) fail('color')
  for(const k of ['opacity','roughness','metalness','alphaTest']) if(k in m) scalar(m[k],0,1,k)
  for(const k of ['unlit','doubleSided']) if(k in m && typeof m[k]!=='boolean') fail(k)
  for(const [image,data] of [['mapImage','map'],['normalImage','normalMap']]){
    if(image in m && (!Number.isInteger(m[image])||m[image]<0||m[image]>4095||!source.slot||!source.sha256)) fail(image)
    if(data in m && (typeof m[data]!=='string'||m[data].length>32e6||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(m[data]))) fail(data)
  }
}
export function validateAccessory(item) {
  own(item,['version','id','label','kind','side','visible','anchor','offset','rotation','scale','source','joints','parts','motion','tracks','mounts'],'record')
  if(item.version!==1||typeof item.id!=='string'||!/^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(item.id)) fail('version or id')
  text(item.label,'label')
  text(item.anchor,'anchor')
  if(!['left','right','center'].includes(item.side)||!['rigid','chain','branch'].includes(item.kind)||typeof item.visible!=='boolean') fail('kind, side or visibility')
  vector(item.offset,3,-3,3,'offset')
  vector(item.rotation,3,-360,360,'rotation')
  vector(item.scale,3,.05,5,'scale')
  const {source,joints,parts,motion,tracks=[]}=item
  own(source,['slot','name','sha256'],'source')
  text(source.name,'source name')
  if('sha256' in source&&(typeof source.sha256!=='string'||!/^[a-f0-9]{64}$/.test(source.sha256))) fail('source digest')
  if('slot' in source && (typeof source.slot!=='string'||!/^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(source.slot)||!source.sha256)) fail('source slot')
  own(motion,['curl','twist','spread','fold','sway','speed','link','sourceGain','socketFlap','sourceRate'],'motion')
  for(const [k,v] of Object.entries(motion)){
    if(k==='sourceRate')scalar(v,.1,4,k)
    else if(k==='socketFlap')scalar(v,-90,90,k)
    else if(k==='speed'||k==='link'||k==='sourceGain') scalar(v,0,k==='speed'?10:1,k)
    else scalar(v,-360,360,k)
  }
  if(!Array.isArray(joints)||!joints.length||joints.length>256||(item.kind==='rigid' ? joints.length!==1 : joints.length<2)) fail('joint count')
  const names=new Set()
  for(const [i,b] of joints.entries()){
    own(b,['name','parent','position','quaternion','pose','role','gain'],'joint')
    text(b.name,'joint name')
    if(names.has(b.name)) fail('duplicate joint')
    names.add(b.name)
    if(!Number.isInteger(b.parent)||(i===0 ? b.parent!==-1 : b.parent<0||b.parent>=i)) fail('joint parent')
    vector(b.position,3,-10,10,'joint position')
    if('quaternion' in b){vector(b.quaternion,4,-1.001,1.001,'quaternion');unit(b.quaternion,0)}
    if('pose' in b)vector(b.pose,3,-360,360,'joint pose')
    if('gain' in b)scalar(b.gain,-10,10,'gain')
    if('role' in b&&!['root','segment','rib','tip'].includes(b.role)) fail('joint role')
  }
  if(!Array.isArray(tracks)||tracks.length>joints.length)fail('tracks')
  const driven=new Set()
  for(const t of tracks){
    own(t,['joint','times','values'],'track')
    if(!Number.isInteger(t.joint)||!joints[t.joint]||driven.has(t.joint))fail('track target')
    driven.add(t.joint)
    const n=t.times?.length
    if(!n||n>3600)fail('track size')
    vector(t.times,n,0,120,'track time')
    vector(t.values,n*4,-1.001,1.001,'track values')
    for(let k=0;k<n;k++){
      if(k&&t.times[k]<=t.times[k-1])fail('key order')
      unit(t.values,k*4)
    }
  }
  if(!Array.isArray(parts)||!parts.length||parts.length>128)fail('mesh parts')
  const labels=new Set()
  let total=0
  for(const p of parts){
    own(p,['name','sourceMesh','positions','indices','uv','normals','colors','joints','weights','material'],'part')
    text(p.name,'part label')
    if(labels.has(p.name))fail('duplicate part label')
    labels.add(p.name)
    if('sourceMesh' in p)text(p.sourceMesh,'mesh label')
    const n=p.positions?.length/3
    if(!Number.isInteger(n)||n<3||(total+=n)>350000)fail('vertex count')
    vector(p.positions,n*3,-30,30,'positions')
    if(!p.indices?.length||p.indices.length%3||p.indices.length>2400000)fail('triangles')
    vector(p.indices,p.indices.length,0,n-1,'index',true)
    if('uv' in p)vector(p.uv,n*2,-1000,1000,'uv')
    if('normals' in p)vector(p.normals,n*3,-1.001,1.001,'normals')
    if('colors' in p)vector(p.colors,n*3,0,1,'colors')
    vector(p.joints,n*4,0,joints.length-1,'skin index',true)
    vector(p.weights,n*4,0,1,'skin weight')
    for(let k=0;k<n*4;k+=4){
      const a=p.weights
      if(Math.abs(1-a[k]-a[k+1]-a[k+2]-a[k+3])>1e-5)fail('weight sum at vertex '+k/4)
      for(let x=k;x<k+4;x++)if(a[x])for(let y=k;y<x;y++)if(a[y]&&p.joints[x]===p.joints[y])fail('duplicate influence')
    }
    material(p.material,source)
  }
  if('mounts' in item){
    if(!Array.isArray(item.mounts)||item.mounts.length>8)fail('mounts')
    for(const zone of item.mounts){
      own(zone,['part','center','radius'],'mount')
      if('part' in zone&&!labels.has(zone.part))fail('mount part')
      vector(zone.center,3,-3,3,'mount center')
      scalar(zone.radius,.0001,.05,'mount radius')
    }
  }
  return item
}
export function validateSet(items,attachments,anchors) {
  if(!Array.isArray(items)||items.length>64)fail('set')
  const ids=new Set()
  for(const item of items){
    validateAccessory(item)
    if(ids.has(item.id))fail('duplicate id')
    ids.add(item.id)
    if(anchors&&!anchors.includes(item.anchor))fail('unavailable anchor '+item.anchor)
    const {slot,sha256}=item.source
    if(slot&&(!Object.hasOwn(attachments??{},slot)||attachments[slot]?.id!==sha256))fail('missing or changed source for '+item.label)
  }
  return items
}
export function encodeSet(items,attachments) {
  const bytes=new TextEncoder().encode(JSON.stringify(validateSet(items,attachments)))
  if(bytes.length>accessoryBudget)fail('set exceeds 48 MB')
  return bytes
}
export function decodeSet(bytes,attachments) {
  if(!(bytes instanceof Uint8Array)||bytes.byteLength>accessoryBudget)fail('record size')
  return validateSet(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)),attachments)
}
