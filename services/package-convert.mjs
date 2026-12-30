// This converter takes verified publisher inputs. Never write an archive
// member to disk. The caller checks the final bytes before installation.
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {inflateRawSync} from 'node:zlib'
import {MeshoptSimplifier} from 'meshoptimizer'
import {deflateSync} from 'fflate'
import assert from 'node:assert/strict'
import {anatomyArchive} from './anatomy-source.mjs'

// BodyParts3D, © The Database Center for Life Science, CC BY 4.0.
// https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html
const records=[
  ['leftSclera','FJ1317',3312514,731942,'3c455a83af15ca6465a381370a1f50fe38b8fe1dded2d5218afc8dbb567813b4'],
  ['rightSclera','FJ1368',7347754,738718,'4496dc14776327963099d46a2c0d79fdb15071fde103ad573e43b432848834b0'],
  ['ethmoid','FJ3199',122845429,437272,'695b3068a1baa854723d94aa8351469d0b47f3fff076aec8bfb67234a3f74913'],
  ['frontal','FJ3200',123282809,295357,'c1b6006a7512f12a5ced0a16bfd51d937599d48855aedb31b8329c22c6c4cbbf'],
  ['leftLacrimal','FJ3265',127202301,13114,'63a323409de37a396f5843d913582883ee010fb99b30bfb9c0829e19f1a9e306'],
  ['leftMaxilla','FJ3269',127240010,116808,'4b2fc7ca9807f2ff698356bd6db32d4eb784fd399c0aa14b032bb8c01ce34626'],
  ['leftNasal','FJ3272',127381901,9372,'3d2d6e0108168bea26afe6ecbc67ac071ac9d36554c779537d458a91beab6798'],
  ['leftPalatine','FJ3273',127391381,39750,'6cc647347d365728a110aecdeee0b04c7e2942e222f11943584114e5153739a4'],
  ['leftZygoma','FJ3287',128484034,30629,'f980079df389bd6022ee8c62ee6a86fd7295a7de4df04c6c86161d05fec9404c'],
  ['rightLacrimal','FJ3371',131493469,14333,'35ad9b8362703d264d263b9ef3e748b7fa057102254793168a326f710191ab27'],
  ['rightMaxilla','FJ3375',131531676,116971,'57c6fc64a4de7ee70888609dae3e61304e6fafb0cbd103b40133e8f2dcb47f9c'],
  ['rightNasal','FJ3378',131674255,9265,'0f520a998385d99a6690ae1210ef772ff42668290f7cb9f680663d9ba859dd1c'],
  ['rightPalatine','FJ3379',131683628,37350,'1afc5cf78d1e04ba48644f19c2cf160cc2aaaf214c6a0b3701cd75ba5f27689e'],
  ['rightZygoma','FJ3392',132725922,31993,'f57ad5a328448831906197c664eb6f867a5129686118ec13ad2fe266397af263'],
  ['sphenoid','FJ3394',132958543,171647,'a26bc20212d6be9d94f59b9dd73f52fe243084542008041abe559e8eb1fe70aa'],
]

async function readSurfaces(selection,{directory,signal,progress=()=>{}}={}){
  let total=0
  async function source([name,id,offset,size,sha]){
    let bytes
    if(directory)bytes=await readFile(directory+'/'+id+'.obj')
    else{
      const range=offset+'-'+(offset+size+180)
      const timeout=AbortSignal.timeout(90000)
      const request=await fetch(anatomyArchive.url,{headers:{Range:'bytes='+range},redirect:'error',
        signal:signal?AbortSignal.any([signal,timeout]):timeout})
      assert.equal(request.status,206,'Range download unavailable. Supply verified OBJ files.')
      assert.equal(request.headers.get('content-range'),'bytes '+range+'/'+anatomyArchive.bytes)
      const part=Buffer.alloc(size+181)
      let written=0
      for await(const chunk of request.body){
        part.set(chunk,written)
        written+=chunk.length
        progress(total+=chunk.length)
      }
      assert.equal(written,part.length)
      assert.equal(part.readUInt32LE(0),0x04034b50,'Wrong ZIP record, check release')
      const n=part.readUInt16LE(26),start=30+n+part.readUInt16LE(28)
      assert.equal(part.toString('utf8',30,30+n),'isa_BP3D_4.0_obj_99/'+id+'.obj')
      bytes=inflateRawSync(part.subarray(start,start+size),{maxOutputLength:4000000})
    }
    assert.equal(createHash('sha256').update(bytes).digest('hex'),sha,id)
    const vertices=[],indices=[]
    for(const line of bytes.toString().split('\n')){
      if(line.startsWith('v '))vertices.push(line.trim().split(/\s+/).slice(1).map(Number))
      if(line.startsWith('f ')){
        const f=line.trim().split(/\s+/).slice(1).map(s=>parseInt(s,10)-1)
        assert.equal(f.length,3)
        indices.push(...f)
      }
    }
    assert.ok(indices.every(i=>i>=0&&i<vertices.length))
    return {name,vertices,indices}
  }
  const parts=[]
  for(let i=0;i<selection.length;i+=4)parts.push(...await Promise.all(selection.slice(i,i+4).map(source)))
  return parts
}

export async function convertAtlas(options){
  const parts=await readSurfaces(records,options)
  // Algebraic sphere fit to same-side sclera only. FJ1368 also contains contralateral vertices.
  function center({vertices},side){
    const a=Array.from({length:4},()=>[0,0,0,0,0])
    for(const [x,y,z] of vertices)if(x*side>0){
      const v=[2*x,2*y,2*z,1,x*x+y*y+z*z]
      for(let i=0;i<4;i++)for(let j=0;j<5;j++)a[i][j]+=v[i]*v[j]
    }
    for(let i=0;i<4;i++){
      const d=a[i][i]
      for(let j=i;j<5;j++)a[i][j]/=d
      for(let k=0;k<4;k++)if(k!==i){
        const scale=a[k][i]
        for(let j=i;j<5;j++)a[k][j]-=scale*a[i][j]
      }
    }
    return a.slice(0,3).map(r=>r[4])
  }
  const l=center(parts[0],1),r=center(parts[1],-1)
  const [cx,cy,cz]=l.map((x,i)=>(x+r[i])/2)
  const map=([x,y,z])=>[x-cx,z-cz,cy-y]
  await MeshoptSimplifier.ready
  const data={}
  for(const {name,vertices,indices} of parts.slice(2)){
    // The source OBJ duplicates positions at hard normal seams. Weld exact matches
    // before simplification, then verify the topology on the *decoded* triangles.
    const welded=[],lookup=new Map()
    const ids=vertices.map(v=>{
      const key=v.join(',')
      if(!lookup.has(key)){lookup.set(key,welded.length);welded.push(v)}
      return lookup.get(key)
    })
    const points=Float32Array.from(welded.flatMap(map))
    // Collapsing the small canals in either maxilla introduces duplicate edges.
    // Retain those two meshes at original resolution.
    const tris=Uint32Array.from(indices,j=>ids[j])
    const [f]=name.endsWith('Maxilla')?[tris,0]:MeshoptSimplifier.simplify(tris,points,3,
      3*Math.max(120,Math.floor(indices.length/12)),.22,['ErrorAbsolute'])
    const [remap,count]=MeshoptSimplifier.compactMesh(f)
    assert.ok(count<65536&&points.every(x=>Math.abs(x)<127))
    const buffer=Buffer.alloc(2*(count*3+f.length))
    for(let i=0;i<remap.length;i++)if(remap[i]<count)
      for(let j=0;j<3;j++)buffer.writeInt16LE(Math.round(points[3*i+j]*256),6*remap[i]+2*j)
    for(let j=0;j<f.length;j++)buffer.writeUInt16LE(f[j],6*count+2*j)
    data[name]=[count,Buffer.from(deflateSync(buffer,{level:9})).toString('base64')]
  }
  return Buffer.from(JSON.stringify(data))
}

// BodyParts3D 20130619 IS-A · original left-side IDs from isa_element_parts.txt.
const lowerLegRecords=[
  ['tibia','FJ3282',128408223,34106,'75e0119fc1098a30c2b966776ac7da5b745bff99152d61c9948d6a7bc1aca671'],
  ['fibula','FJ3260',127066320,22928,'2f29bdb59023acfd8cb20cbbef459efd3bd155529be2460486d997b329c9368c'],
  ['femur','FJ3259',127003497,62715,'103d637aa4c949b20dc9306b1cc0da64625cfddcf8df82719eda73d35ad00183'],
  ['patella','FJ3275',127720208,6767,'fe0a91f542fc67684ae5342a0060acac3e7f8034e327ed1ee73cb3796dfb7806'],
  ['talus','FJ3280',128275516,28843,'5bcb46b17a6a643adf640059649a1ab53a246a832cc833827a44232f8980f70f'],
  ['calcaneus','FJ3256',126948586,27409,'a0c180d356dd7c86a1e6286070bf200fff94b3f6b50a1157e2db111c19e866a7'],
  ['navicular','FJ3307',128825365,16441,'6c530e2f65e2441be6dc744d08ed6434bda1c30b9390ffaa297d4a2d7fd24547'],
  ['cuboid','FJ3258',126984665,18724,'9622434ddb2fca15c92cd45f63678bd6b8e025b708b1cb6970e2a54e3471b708'],
  ['medialCuneiform','FJ3271',127360553,21240,'cd966dfb9c9d340fe9e16adf4339f3519669c8bb6e1aa1f0ca20474ee223db92'],
  ['intermediateCuneiform','FJ3264',127191512,10681,'c47a9d4cb7f1babac7c47ff7c6079980d432fcb5c80d4ac6aa073e2f5f55f806'],
  ['lateralCuneiform','FJ3267',127218360,14712,'57262d53b1de495c6689aeb130b5bdf548aa798bc58e9a63e8d9b687190a9097'],
  ['medial','FJ1397M',9940830,81600,'742feb22411fd9bc9e1c8d9497aadb56494a41dfbbd6b1fcded5e9e094413617'],
  ['lateral','FJ1394M',9523872,64427,'66c438114ee4478c4f8f425aa1e1fed77e4f12c6756a5677214c358e7e5240fe'],
  ['soleus','FJ1437M',15406898,95599,'036fb1338d91871b43a0043ba6504cd3b065bf572c3d28e3dc7fc58f2c201ce2'],
  ['achilles','FJ1405M',10835717,109970,'5aca025cb74c7489e0ee0781db77c86958a126fa4a4be27cfde7c345e5429535'],
  ['plantaris','FJ1429M',14196460,53786,'573794245b128064e35bdd081586fe03eda26caa5c1605ddca6ff744c6352813'],
  ['popliteus','FJ1430M',14270616,20113,'ae9e4221aadb8d8f07d0dd430b73df5b7266301bb4371fb56084139f0006c937'],
  ['anterior','FJ1439M',15631797,65684,'6b9f70455665ae6d9bc02c9369e95b6cb4908242c4036e59c27913dc3318c5d6'],
  ['posterior','FJ1440M',15844484,146287,'185c210ee024c0530d89fad9e62c1b3ca2922bcc7b9630b9efb9dfd5c7441ced'],
  ['extensorHallucis','FJ1408M',11296804,41288,'bc47e53d73247c2e348e441d40dbd089fc6af0b0c8a0849b816abb502b009ff7'],
  ['extensorDigitorum','FJ1406M',11066998,120751,'7bdf7dff5a7aac2800a375e443860449b2cf129e48933992a277545bade15428'],
  ['flexorHallucis','FJ1415M',12147021,63088,'2594c01e8a2df5ac3ea1722f73358bda2baa61ddc36b493853e52011f3cc6ee4'],
  ['flexorDigitorum','FJ1414M',11984366,99191,'2f2d9ed5ef3ffe98cb9bed57e2fc38863e33b04ce8790762a946c5a7862a158a'],
  ['fibularisLongus','FJ1410M',11523548,94214,'42b47f54620584223ff5b2fdd603ed2c79365dd99657cc59c2f448fb374c9a6c'],
  ['fibularisBrevis','FJ1409M',11383480,45073,'f6a6ad2b564ae98221ec62e58101cf8b083bdbfaac025e9650278ff35ecc086c'],
  ['fibularisTertius','FJ1411M',11656967,38959,'e55775f5d08e94b3e70f7e82b22e1289ef83c9a7a27742909774f3218b2b69d7'],
  ['metatarsal1','FJ3241',126669756,23877,'4d4def837e2afdec9c1fb9f5af65c29baf8af3cb861641ea582c144a80377ab1'],
  ['metatarsal2','FJ3244',126721472,17025,'88d28aabf75d183a4d8645b5d1b33380d77edce8c3dba9e3243a4b8f98938062'],
  ['metatarsal3','FJ3247',126765389,15766,'38d552d13cab8d4ee20aed8fc10cdf98fcd7496579f8f3368b49cf17156faaeb'],
  ['metatarsal4','FJ3250',126806217,16127,'ee341842eb0a4613e5778ce8803a1f8ce4e2757202d07b0decaa41bfd2eb406f'],
  ['metatarsal5','FJ3253',126854788,17324,'888853ba3541bad4089df26f8b99d578b5d1c3b6b65167ce92709ee1deace8a2'],
  ['proximal1','FJ3329',129273331,11411,'3c93663f05b71fef6cebd1f7be3ec65e3e854e19c731d7e447e37b53117bf084'],
  ['proximal2','FJ3328',129264832,8391,'398c36bd83674e7fc242eeb0948061a933e880def331f6c29e239ddcb8f59189'],
  ['proximal3','FJ3311',129121239,8923,'a84e5ff08977765f272e37f92f9a84809a970917229331834de52086e14d93e7'],
  ['proximal4','FJ3312',129130270,9303,'cd16b13d39c3c3053d0987a3d999890538f353be9a69fe1a0145bab39508f5c7'],
  ['proximal5','FJ3315',129154130,8456,'2acf3f2351a9690603cb82d9f202a77801edc125707d7b1f58bb2c918f1d7daa'],
  ['middle2','FJ3293',128733728,7117,'26ac7f3c209580f1fb2bddd84b8e73ac96104f0e3c16944f043dcdacad8bd824'],
  ['middle3','FJ3294',128740953,6559,'fa620df1a692433f1c20f4166a0d897eca8204f3c71ed4fca75a63f24970a661'],
  ['middle4','FJ3295',128747620,6411,'553a80eea3b7de0e04f182ffa384d92f1f3dbccaee9412eafd18bba793d18097'],
  ['middle5','FJ3298',128767249,5141,'7f026d887e4bfb606a18872eef79edb36cd4fadea2a0f2a286a6ed474bd45fd5'],
  ['distal1','FJ3182',122744397,8777,'078d5a5a504ac381f8346418508b2124142b8524bc509bfe2db88f5bae4a2e15'],
  ['distal2','FJ3179',122726143,5726,'ee99a117f62caf264c34b8617483f26ea9f9ad5dc2d5be0ff98dbe1b7b184ce6'],
  ['distal3','FJ3180',122731977,7028,'e26693c87ee7623471d3298a9e2978349c81c760a009656d430b0c0c2a3b9923'],
  ['distal4','FJ3181',122739113,5176,'f8583fc244ebba1cd60f679c7cedace902cd7ef7f10e0ac296ec11a4fe9fca8f'],
  ['distal5','FJ3185',122765577,5263,'18caaff0a65c8c3639d9e354674a3f8e46f2c6cabeb24e1c8052e2aa434baff6']
]

// Same publisher release as the face. Keep the full welded surfaces: a
// small simplification error can erase the long, thin tendon insertions.
// Axis order after conversion: lateral, superior, anterior; 1/32 mm.
export async function convertLeg(options){
  const parts=await readSurfaces(lowerLegRecords,options)
  const chunks=[Buffer.from('LEG1')]
  for(const {name,vertices,indices} of parts){
    const ids=[],lookup=new Map(),coords=[]
    for(const [x,y,z] of vertices){
      const point=[x,z,-y].map(n=>Math.round(n*32)),key=point.join(',')
      if(!lookup.has(key)){
        assert.ok(point.every(n=>Number.isInteger(n)&&n>=-32768&&n<32768))
        lookup.set(key,coords.length/3)
        coords.push(...point)
      }
      ids.push(lookup.get(key))
    }
    const faces=[]
    for(let j=0;j<indices.length;j+=3){
      const a=ids[indices[j]],b=ids[indices[j+1]],c=ids[indices[j+2]]
      if(a!==b&&a!==c&&b!==c)faces.push(a,b,c)
    }
    const n=coords.length/3
    assert.ok(n>0&&n<=65535&&faces.length>0)
    const record=Buffer.alloc(8+2*(coords.length+faces.length))
    record.writeUInt32LE(n,0);record.writeUInt32LE(faces.length,4)
    coords.forEach((value,i)=>record.writeInt16LE(value,8+2*i))
    faces.forEach((value,i)=>record.writeUInt16LE(value,8+2*(coords.length+i)))
    chunks.push(Buffer.from(name+'\0'),record)
  }
  return Buffer.from(deflateSync(Buffer.concat(chunks),{level:9}))
}
