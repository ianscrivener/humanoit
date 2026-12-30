// A visitor creates each anatomical joint and returns its handle. Handles may
// be names, objects, or indices in an existing animation's channel order.
const number=i=>String(i).padStart(2,'0')

function finger(add,hand,digit){
  const thumb=digit==='thumb'
  let parent=hand
  if(!thumb){
    parent=add(digit+'_metacarpal',hand)
    add(digit+'_metacarpal_slide',parent)
  }
  for(let i=1;i<=3;i++){
    const name=digit+'_'+number(i)
    parent=add(name,parent)
    if(thumb||i<3){
      add(name+'_side_inn',parent)
      add(name+'_side_out',parent)
    }
    // The thumb's first segment serves as its metacarpal.
    if(thumb&&i===1)continue
    if(i===1)add(name+'_palmMid',parent)
    add(name+'_bulge',parent)
    const half=add(name+'_half',parent)
    add(name+(i===1?'_palm':'_in'),half)
    const knuckle=i-(thumb?1:0)
    if(knuckle===1)add(name+'_mcp',half)
    if(knuckle===2)add(name+'_pip',half)
    // The distal crease is named for the preceding segment but follows
    // flexion of the tip.
    if(knuckle===3)add(digit+'_'+number(i-1)+'_dip',half)
  }
}

// The third argument lets the segment own its entire skin response. The
// twist and swing joints still supply the local controls for those leaves.
function segment(add,parent,name){
  const bone=add(name,parent)
  const proximal=name==='upperarm'||name==='thigh'
  for(let i=1;i<=2;i++){
    const twist=add(name+'_twist_'+number(i),bone)
    if(proximal||name==='calf'&&i===2)add(name+'_twistCor_'+number(i),twist,bone)
    if(name==='upperarm'&&i===2){
      add(name+'_bicep',twist,bone)
      add(name+'_tricep',twist,bone)
    }
  }
  const center=add(name+'_correctiveRoot',bone)
  const directions=name==='calf'?['knee','kneeBack']:['in','out','fwd','bck']
  for(const direction of directions){
    const prefix=name+'_'+direction
    add(prefix,center,bone)
    if(name==='thigh'&&(direction==='fwd'||direction==='bck'))add(prefix+'_lwr',center,bone)
  }
  return bone
}

export function visitBodyAnatomy(attach){
  const pelvis=attach('pelvis',attach('root',-1))
  const levels=5
  let chest=pelvis
  for(let i=1;i<=levels;i++)chest=attach('spine_'+number(i),chest)
  let neck=chest
  for(let i=1;i<=2;i++)neck=attach('neck_'+number(i),neck)
  attach('head',neck)
  for(const side of ['l','r']){
    const add=(name,parent,segment)=>attach(name+'_'+side,parent,segment)
    // Chest-wall helpers move with the thorax as the clavicle elevates.
    add('spine_'+number(levels-1)+'_latissimus',chest)
    add('clavicle_pec',chest)
    const shoulder=add('clavicle',chest)
    add('clavicle_out',shoulder)
    add('clavicle_scap',shoulder)
    const arm=segment(add,shoulder,'upperarm')
    const forearm=segment(add,arm,'lowerarm')
    const hand=add('hand',forearm)
    add('wrist_inner',hand)
    add('wrist_outer',hand)
    for(const digit of ['thumb','index','middle','ring','pinky'])finger(add,hand,digit)

    const thigh=segment(add,pelvis,'thigh')
    const shin=segment(add,thigh,'calf')
    const foot=add('foot',shin)
    add('ankle_fwd',foot)
    add('ankle_bck',foot)
    const ball=add('ball',foot)
    for(const toe of ['big','index','middle','ring','little']){
      const base=add(toe+'toe_01',ball)
      add(toe+'toe_02',base)
    }
  }
}

export function buildBodyTree(jointNames,version){
  if(version!==1&&version!==2)throw Error('Invalid procedural body hierarchy')
  if(!Array.isArray(jointNames)||jointNames[0]!=='root'||jointNames.length>32768)
    throw Error('Invalid body joint layout')
  const ids=new Map(jointNames.map((name,index)=>[name,index]))
  if(ids.size!==jointNames.length)throw Error('Duplicate body joint name')
  const parents=new Int16Array(jointNames.length).fill(-2)
  const segmentDrivers={}
  visitBodyAnatomy((name,parent,segment)=>{
    const id=ids.get(name)
    if(id===undefined||parents[id]!==-2||parent>=id)
      throw Error('Missing or out-of-order body joint '+name)
    if(version===2&&segment!==undefined){
      if(parents[parent]!==segment||segment>=parent)throw Error('Invalid body segment')
      segmentDrivers[id]=parent
      parents[id]=segment
    }else parents[id]=parent
    return id
  })
  if(parents.includes(-2))throw Error('Unexpected body joint')
  return version===2?{parents,segmentDrivers}:{parents}
}

export function buildBodyParents(jointNames){
  return buildBodyTree(jointNames,1).parents
}

// Saved local translations, scan targets and native DNA are expressed in
// their authored control frames, independently of the output skeleton.
export function controlFrame(body,i){
  return body.segmentDrivers?.[i]??body.parents[i]
}
