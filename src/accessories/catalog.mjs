// Procedural starting shapes only. No character measurements, files or rig copies
// are needed to build the catalog. All lengths are metres in the socket frame.
export const archetypes = Object.freeze([
  'cat', 'fox', 'dog', 'wolf', 'bunny', 'elf', 'oni', 'succubus', 'dragon', 'merfolk'
])

const { cos, sin, PI } = Math
const add = (a, b) => a.map((x, i) => x + b[i])
const sub = (a, b) => a.map((x, i) => x - b[i])
const mul = (v, n) => v.map(x => x * n)
const mix = (a, b, t) => add(mul(a, 1 - t), mul(b, t))
const unit = v => mul(v, 1 / Math.hypot(...v))
const cross = ([x,y,z], [a,b,c]) => [y*c-z*b,z*a-x*c,x*b-y*a]
const rad = degrees => degrees * PI / 180
const zero = () => [0, 0, 0]
const curve = (a, b, c, d) => t =>
  mix(mix(mix(a,b,t),mix(b,c,t),t), mix(mix(b,c,t),mix(c,d,t),t), t)
const range = (n, fn) => Array.from({length:n+1}, (_, i) => fn(i/n,i))

function options(input) {
  const o = {
    length:1, thickness:1, segments:10, bend:0, lateral:0, lop:false,
    tails:1, horns:2, tusks:false, jewelry:true, ...input
  }
  for (const [key, min, max, integer] of [
    ['length',.5,1.5], ['thickness',.5,1.5], ['bend',-45,45], ['lateral',-.1,.1],
    ['segments',3,24,true], ['tails',1,9,true], ['horns',1,2,true]
  ]) {
    const n = o[key]
    if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
      throw new RangeError(key + ' must be ' + (integer ? 'an integer ' : '') + 'in [' + min + ', ' + max + ']')
    }
  }
  for (const key of ['lop','tusks','jewelry']) {
    if (typeof o[key] !== 'boolean') throw new TypeError('Expected a boolean for ' + key)
  }
  return o
}

function item(id, label, kind, anchor, side, offset, motion={}) {
  return {
    version:1, id, label, kind, anchor, side, offset, rotation:zero(), scale:[1,1,1],
    visible:true, source:{name:'Procedural ' + id + ' v1'}, joints:[], parts:[],
    motion:{curl:0, twist:0, fold:0, spread:0, sway:0, speed:1, link:0, ...motion}
  }
}

// Construct the left side once. Reflect the entire bind space, including its
// winding, rather than using negative scale in a skeleton.
function finish(a) {
  for (const p of a.parts) smooth(p)
  if (a.side === 'right') {
    // Keep zero canonical. JSON encodes -0 as 0 on a project round trip.
    const opposite = x => x === 0 ? 0 : -x
    a.offset[0] = opposite(a.offset[0])
    for (const joint of a.joints) joint.position[0] = opposite(joint.position[0])
    for (const {positions, indices, normals} of a.parts) {
      for (let i=0; i<positions.length; i+=3) {
        positions[i] = opposite(positions[i])
        normals[i] = opposite(normals[i])
      }
      for (let i=0; i<indices.length; i+=3) {
        const tmp = indices[i+1]
        indices[i+1] = indices[i+2]
        indices[i+2] = tmp
      }
    }
  }
  return a
}

const absolutes = new WeakMap()
function bone(a, name, point=zero(), parent=-1, role='root', gain=1) {
  const position = parent < 0 ? point.slice() : sub(point, absolutes.get(a.joints[parent]))
  const j = {name:a.id+'_'+name, parent, position, role, gain}
  absolutes.set(j,point)
  return a.joints.push(j)-1
}
function spine(a, at, segments, prefix, root=bone(a,'base')) {
  return range(segments,(t,i) => i === 0 ? root :
    bone(a,prefix+i,at(t),i===1 ? root : a.joints.length-1,i===segments ? 'tip' : 'segment'))
}

function part(a, name, color, roughness=.58, metalness=0, opacity=1) {
  const p = {name:a.id+'_'+name, positions:[], indices:[], uv:[], joints:[], weights:[],
    material:{name, color, roughness, metalness, opacity}}
  a.parts.push(p)
  return p
}
const fixed = id => () => [[id,1]]
function weights(ids, t) {
  const u = Math.min(1,Math.max(0,t)) * (ids.length-1)
  const i = Math.floor(u)
  return u === i ? [[ids[i],1]] : [[ids[i],1-u+i],[ids[i+1],u-i]]
}
function vertex(p, v, u, t, row) {
  const ids = new Map()
  for (const [id,w] of row) if (w>0) ids.set(id,(ids.get(id) || 0)+w)
  if (ids.size<1 || ids.size>4) throw Error('Invalid procedural skin palette')
  const index = p.positions.length / 3
  p.positions.push(...v)
  p.uv.push(u,t)
  for (const [id,w] of ids) {
    p.joints.push(id)
    p.weights.push(w)
  }
  for (let i=ids.size; i<4; i++) {
    p.joints.push(0)
    p.weights.push(0)
  }
  return index
}

// Rotation-minimizing frames keep the UV seam on one side through the curl.
// Each cap gets its own planar UV island.
function sweep(p, at, radius, skin, steps=20, sides=12, shape, closed=false) {
  let normal
  let first
  const rings = range(steps, t => {
    const center = at(t)
    const tangent = unit(sub(at(closed ? t+.0001 : Math.min(1,t+.0001)),
                             at(closed ? t-.0001 : Math.max(0,t-.0001))))
    if (!normal) normal = Math.abs(tangent[0]) > .85 ? [0,1,0] : [1,0,0]
    const binormal = unit(cross(tangent,normal))
    normal = cross(binormal,tangent)
    const r = radius(t)
    const row = skin(t)
    const ring = range(sides, (u,i) => {
      if (closed && t===1) return vertex(p,p.positions.slice(3*first[i],3*first[i]+3),u,t,row)
      const x = cos(u*2*PI), y = sin(u*2*PI)
      const [w,h] = shape ? shape(t,x,y) : [x,y]
      return vertex(p,add(center,add(mul(normal,w*r),mul(binormal,h*r))),u,t,row)
    })
    if (!t) first=ring
    return ring
  })
  for (let k=1; k<=steps; k++) {
    const a = rings[k-1], b = rings[k]
    for (let j=0; j<sides; j++) p.indices.push(a[j],a[j+1],b[j], b[j],a[j+1],b[j+1])
  }
  if (closed) return
  if (!caps.has(p)) caps.set(p,new Map())
  for (const t of [0,1]) {
    const row = skin(t)
    const center = vertex(p,at(t),.5,.5,row)
    const rim = rings[t*steps].slice(0,sides).map((id,i) =>
      vertex(p,p.positions.slice(3*id,3*id+3),.5+.5*cos(i*2*PI/sides),.5+.5*sin(i*2*PI/sides),row))
    for (const i of [center,...rim]) caps.get(p).set(i,t)
    for (let j=0; j<sides; j++) {
      const a = rim[j], b = rim[(j+1)%sides]
      p.indices.push(center,t ? a : b,t ? b : a)
    }
  }
}

const caps = new WeakMap()
const coats = {
  cat:'#51424a', fox:'#ab512a', wolf:'#716860', dog:'#a57650', bunny:'#dbcabc',
  succubus:'#4b2136', dragon:'#29574d', elf:'#be846b'
}

function horn(key, side, o, tusk=false) {
  const single = side==='center'
  const a = item(key+'_'+(tusk?'tusk':'horn')+'_'+side,
    (tusk ? 'Tusk' : 'Horn')+' · '+side,'rigid',tusk?'FACIAL_C_Jaw':'head',side,
    [o.lateral+(tusk ? .017:single?0:.048),tusk?-.048:single ? .13:.12,tusk ? .069:.039])
  const id = bone(a,'socket')
  const path = tusk ? curve(zero(),[.002,0,.018],[.01,.016,.022],[.007,.033,.02]) :
    key==='dragon' ? curve(zero(),[.037,.077,0],[.072,.082,-.101],[.082,.136,-.227]) :
    key==='succubus' ? curve(zero(),[.075,.048,-.025],[.106,.135,-.129],[.051,.164,-.044]) :
    curve(zero(),[.013,.035,.013],[.026,.09,.009],[.014,.139,-.038])
  const at = t => {
    const [x,y,z] = path(t)
    return mul([(single ? 0 : x)+y*sin(rad(o.bend)*t),y,z],o.length)
  }
  const r = t => (tusk ? .0068:.023)*o.thickness*(.027+.973*(1-t)**.9)
  const keratin = part(a,'Keratin',tusk?'#eedbb4':key==='dragon'?'#635046':'#352531',.32)
  sweep(keratin,at,t=>r(t)*(1+(tusk?0:.047)*sin(26*PI*t)),fixed(id),tusk?12:58,16)
  if (!tusk) {
    sweep(part(a,'Horn_cuff','#ba8346',.31,.73),t=>at(.07+.055*t),
      t=>1.09*r(.07+.055*t),fixed(id),4,16)
  }
  return finish(a)
}

// Split contiguous material zones using the original rings, including their
// UVs, skin rows and smooth normals. No secondary shell or duplicate faces.
function zone(p, accent, choose) {
  const main = {positions:[], uv:[], weights:[], joints:[], indices:[], normals:[]}
  const ids = new Map(), other = new Map()
  accent.normals = []
  for (let i=0; i<p.indices.length; i+=3) {
    const tri=p.indices.slice(i,i+3)
    const [u,v]=[0,1].map(axis=>tri.reduce((s,k)=>s+p.uv[k*2+axis],0)/3)
    const painted=choose(u,caps.get(p)?.get(tri[0]) ?? v)
    const dst=painted?accent:main, map=painted?other:ids
    for (const k of tri) {
      if (!map.has(k)) {
        map.set(k,dst.positions.length/3)
        for (const [field,width] of Object.entries({positions:3, uv:2, normals:3, weights:4, joints:4})) {
          dst[field].push(...p[field].slice(width*k,width*(k+1)))
        }
      }
      dst.indices.push(map.get(k))
    }
  }
  Object.assign(p,main)
}

function smooth(p) {
  if (p.normals) return
  const sums = new Map()
  const normals = []
  for (let i=0;i<p.positions.length/3;i++) {
    const key=caps.get(p)?.has(i) ? 'cap'+i :
      p.positions.slice(3*i,3*i+3).map(v=>Math.round(v*1e8)).join(',')
    if (!sums.has(key)) sums.set(key,zero())
    normals.push(sums.get(key))
  }
  const point=i=>p.positions.slice(i*3,i*3+3)
  for (let i=0;i<p.indices.length;i+=3) {
    const tri=p.indices.slice(i,i+3)
    const [a,b,c]=tri.map(point)
    const n=cross(sub(b,a),sub(c,a))
    for (const k of tri) for(let j=0;j<3;j++) normals[k][j]+=n[j]
  }
  p.normals=normals.flatMap(n=>unit(n))
}

// A concave inner shell follows the same section weights as the outer ear.
// The flexible tip can be folded in the bind shape independent of the pose.
function ear(key, side, o) {
  const elf = key==='elf'
  const lop = o.lop && (key==='dog'||key==='bunny')
  const a = item(key+'_ear_'+side,'Ear · '+side,'chain','head',side,
    [o.lateral+(elf ? .066:.053),elf ? .012:.122,elf ? .01:.012],
    {sway:elf?0:lop?7:3, speed:key==='bunny'?1:.75, twist:elf?0:4})
  const [height,width,splay] = {
    cat:[.087,.033,.027], fox:[.123,.039,.047], dog:[.109,.039,.044],
    wolf:[.118,.042,.036], bunny:[.241,.033,.027], elf:[.043,.022,.062]
  }[key]
  const center = lop ?
    curve(zero(),[.022,.111,-.005],[.121,.084,-.022],[.098,-height*.68,.008]) :
    curve(zero(),[splay*.26,height*.36,-.006],[splay*.74,height*.76,-.015],
      [splay,height,elf?-.041:-.017])
  const at = t => {
    const [x,y,z] = center(t)
    return mul([x,y,z+sin(rad(o.bend))*height*.55*t*t],o.length)
  }
  const chain = spine(a,at,Math.max(3,Math.ceil(o.segments/2)),'bend')
  const radius = t => o.thickness*width*(.045+(key==='bunny'||lop ?
    (.53+.5*sin(t*PI))*(1-t*t)**.39 : (1-t)**.71*(1+.31*sin(PI*t))))
  const skin = t => weights(chain,t)
  // Section binormal generally points aft. Hollow the front of the ear.
  sweep(part(a,elf?'Skin':'Pelt',coats[key],.79), at,radius,skin,28,24,
    (t,x,y) => lop ? [.31*x,.89*y] : [x,.38*y+(y<0 ? .46*(1-x*x)**2*sin(PI*t):0)])
  if (!elf) {
    const lining = part(a,'Inner_ear',key==='wolf'?'#b0877b':'#d39489',.72)
    const shell = a.parts[0]
    smooth(shell)
    // Use whole quads at the lining edge. Classifying triangles separately
    // left a sawtooth border along both sides and across the tip.
    zone(shell,lining,(u,v)=>v>=3/28 && v<24/28 && u>=14/24 && u<22/24)
  }
  return finish(a)
}

function hoop(side,o,ear) {
  // Pierce the lower rim of the generated lobe. Its width varies with
  // thickness and its bind space has already been mirrored on the right.
  const rim=ear.parts[0].positions.slice(0,3)
  const socket=add(ear.offset,rim)
  if(side==='right')socket[0]*=-1
  const a = item('elf_hoop_'+side,'Ear hoop · '+side,'rigid','head',side,
    socket)
  const id = bone(a,'post')
  const at = t => [.011*cos(2*PI*t),.014*sin(2*PI*t)-.011,.003*cos(2*PI*t)]
  sweep(part(a,'Brushed_gold','#c89856',.26,.85),at,()=>.0015*o.thickness,fixed(id),28,8,null,true)
  return finish(a)
}

function tail(key,o) {
  const count = key==='fox'?o.tails:1
  const a = item(key+'_tail',count>1?'Tail fan':'Tail',count>1?'branch':'chain','pelvis','center',
    [o.lateral,.01,-.093], {sway:key==='dog'?31:key==='wolf'?5:11,
      speed:key==='dog'?1.25:key==='bunny'?1:.5, twist:6, curl:key==='cat'?9:0})
  const base = bone(a,'base',zero(),-1,'root',count>1 ? .1:.35)
  const tuft = ['fox','wolf','dog','bunny'].includes(key)
  const coat = part(a,key==='dragon'?'Scales':tuft?'Undercoat':'Tail',coats[key],tuft ? .81:.48)
  const paths = {
    cat:[[0,-.115,-.32],[.17,-.72,-.53],[.24,-.28,-.61]],
    fox:[[0,-.04,-.28],[.08,-.12,-.6],[.1,.22,-.8]],
    wolf:[[0,-.035,-.17],[.05,-.37,-.5],[.1,-.48,-.62]],
    dog:[[0,-.056,-.21],[.044,.16,-.37],[.08,.216,-.21]],
    bunny:[[0,.006,-.036],[0,.01,-.064],[0,.043,-.083]],
    dragon:[[0,-.06,-.34],[.17,-.58,-.65],[.29,-.58,-1.16]],
    succubus:[[0,-.18,-.225],[.16,-.99,-.47],[.35,-.47,-.62]]
  }
  const center = curve(zero(),...paths[key])
  const radius = {
    cat:t=>.016*(1-.44*t), dog:t=>.024*(1-.56*t)+.006*sin(PI*t),
    fox:t=>.023*(1-t)+.061*sin(PI*t)**.72, wolf:t=>.031*(1-t)+.036*sin(PI*t)**.65,
    bunny:t=>.027+.023*sin(PI*t),
    succubus:t=>.014*(1-.62*t), dragon:t=>.076*(1-t)**1.5+.006
  }[key]
  const tips = key==='fox' ? part(a,'Guard_hair','#ecdfc9',.85) :
    key==='dragon'||key==='succubus' ? part(a,'Keratin','#482c37',.38) : null
  for (let k=0;k<count;k++) {
    const fan = count>1 ? (k/(count-1)-.5)*Math.min(2.45,.62*(count-1)) : 0
    const at = t => {
      const [x,y,z] = center(t)
      const angle = fan+rad(o.bend)*t
      const dx = count===1 ? x : 0
      const lift = count>1 ? (.22*(1-Math.abs(fan))+.065*(k%2))*t : 0
      return mul([dx*cos(angle)-z*sin(angle),y+lift,z*cos(angle)+dx*sin(angle)],o.length)
    }
    const chain = spine(a,at,o.segments,'plume'+k+'_',base)
    const skin = t => weights(chain,t)
    const size = t => o.thickness*(.0009+radius(t)*(1-t**12)**.42)
    const steps = Math.max(24,3*o.segments)
    const fur = (t,x,y) => [x*(1+.035*sin(t*12*PI)),y*1.13]
    sweep(coat,at,size,skin,steps,14,tuft?fur:null)
    if (key==='succubus') {
      const end = at(1), dir = unit(sub(end,at(.99)))
      sweep(tips,t=>add(end,mul(dir,(t-.08)*.093*o.length)),
        t=>.001+.032*o.thickness*(1-t)*(.4+1.1*sin(PI*t)**.8),
        fixed(chain.at(-1)),15,12,(t,x,y)=>[x*.45,y])
    }
    if (key==='dragon') for (let i=1;i<o.segments;i++) {
      const t=i/o.segments, r=size(t)
      sweep(tips,u=>add(at(t),[0,r*(.78+.95*u),-r*.87*u*u]),
        u=>r*(.035+.44*(1-u)),fixed(chain[i]),7,8)
    }
  }
  if (key==='fox') {
    smooth(coat)
    zone(coat,tips,(u,v)=>v>.72)
  }
  return finish(a)
}

// Every pair of neighbouring rays shares one shoulder/wrist pivot. A membrane
// sample is a convex combination of the two corresponding rail samples. At
// either boundary its weights and bind position are exactly those of the rib.
function canopy(a, wristId, lines, frame, film, width, bend, leadingEdge) {
  const steps=16, across=8
  const rays=lines.map((at,i) => {
    const mid=bone(a,'ray'+i,at(.5),wristId,'rib',.45+i*.22)
    const tip=bone(a,'end'+i,at(1),mid,'tip',.75)
    const skin=t=>weights([wristId,mid,tip],t)
    sweep(frame,at,t=>width*(1-.82*t)*Math.min(1,.035+4*t),skin,steps,10)
    return {at,skin}
  })
  if (leadingEdge) rays.unshift(leadingEdge)
  for (let i=1;i<rays.length;i++) {
    const l=rays[i-1], r=rays[i]
    const apex=vertex(film,l.at(0),.5,0,[[wristId,1]])
    let last
    for (let row=1;row<=steps;row++) {
      const t=row/steps
      const current=range(across,u=>{
        const scallop=sin(PI*u)
        const v=t-.105*scallop*t**4
        const p=mix(l.at(v),r.at(v),u)
        p[2]-=bend*scallop*sin(PI*t)
        return vertex(film,p,(i-1+u)/(rays.length-1),v,
          [...l.skin(v).map(([j,w])=>[j,w*(1-u)]),...r.skin(v).map(([j,w])=>[j,w*u])])
      })
      for (let k=0;k<across;k++) {
        if (last) film.indices.push(last[k],current[k],last[k+1],last[k+1],current[k],current[k+1])
        else film.indices.push(apex,current[k],current[k+1])
      }
      last=current
    }
  }
}

function wing(key, side, o) {
  const dragon=key==='dragon'
  const a=item(key+'_wing_'+side,'Wing · '+side,'branch','spine_05',side,
    [.071+o.lateral,.002,-.092], {fold:9, spread:5, sway:5, speed:.5, link:.55})
  const d=o.length*(dragon?1.18:1)
  const scale=v=>mul(v,d)
  const wrist=scale([.354,.223,-.194])
  const arm=curve(zero(),scale([.083,.042,-.17]),scale([.22,.165,-.173]),wrist)
  const root=bone(a,'socket')
  const elbow=bone(a,'elbow',arm(.5),root,'segment')
  const joint=bone(a,'wrist',wrist,elbow,'segment')
  const frame=part(a,dragon?'Scales':'Wing_ridge',coats[key],.43)
  sweep(frame,arm,t=>o.thickness*(.009+.015*(1-t)**2),t=>weights([root,elbow,joint],t),32,14)
  const film=part(a,'Flight_membrane',dragon?'#418272':'#9a4056',.52,0,.79)
  const ends=[[.085,-.19,-.174],[.245,-.303,-.27],[.45,-.265,-.319],
    [.65,-.123,-.327],[.807,.072,-.226]]
  const lines=ends.map(([x,y,z],i)=>{
    const end=scale([x,y,z+sin(rad(o.bend))*.29])
    return curve(wrist,add(mix(wrist,end,.35),scale([.026*i,.033,-.023])),
      add(mix(wrist,end,.74),scale([.009*i,.113,-.019])),end)
  })
  canopy(a,joint,lines,frame,film,.008*o.thickness,.023*d,
    {at:t=>arm(1-t),skin:t=>weights([joint,elbow,root],t)})
  sweep(part(a,'Wing_spur','#9f7958',.34),
    t=>add(wrist,scale([.05*t,.057*t,.025*t*t])),t=>o.thickness*(.011*(1-t)+.0006),
    fixed(joint),10,10)
  return finish(a)
}

function fin(side,o,ear) {
  const suffix=side==='left'?'l':'r'
  const a=item('merfolk_'+(ear?'ear_':'fin_')+side,(ear?'Ear fin':'Forearm fin')+' · '+side,
    'branch',ear?'head':'lowerarm_'+suffix,side,
    [o.lateral+(ear ? .069:.031),ear ? .012:-.017,ear ? .014:-.006],
    {sway:5, speed:.75, fold:4})
  const root=bone(a,'socket')
  const frame=part(a,'Fin_rays','#3e756e',.44)
  const film=part(a,'Fin_web','#57ad9a',.37,0,.59)
  const rays=range(3,t=>{
    const end=mul(ear ? [.061+.024*t,-.032+.113*t,-.039-.022*t] :
      [.105+t*.043,-.179+.209*t,-.035-.07*t],o.length)
    end[2]+=sin(rad(o.bend))*end[0]
    return curve(zero(),mul(end,.4),add(mul(end,.8),[.006,.009,-.008]),end)
  })
  canopy(a,root,rays,frame,film,(ear ? .002:.0038)*o.thickness,ear ? .004:.012)
  return finish(a)
}

function claw(side, o, finger) {
  const thumb=finger==='thumb'
  const suffix=side==='left'?'l':'r'
  const a=item('dragon_'+finger+'_'+side,'Claw · '+finger+' '+side,'rigid',finger+'_03_'+suffix,side,
    [o.lateral+(thumb?-.003:.009),-.013,thumb ? .006:.003])
  const root=bone(a,'nail')
  const at=thumb ? curve(zero(),[-.005,-.013,.009],[-.011,-.022,.012],[-.017,-.034,.012]) :
    curve(zero(),[.009,-.009,.002],[.01,-.022,.003],[0,-.038,.005])
  sweep(part(a,'Claw_keratin','#594b46',.27),t=>mul(at(t),o.length),
    t=>o.thickness*(.0004+.0062*(1-t**1.8)),fixed(root),12,10,(t,x,y)=>[x,y*.74])
  return finish(a)
}

export function makeKit(key, input={}) {
  if (!archetypes.includes(key)) throw new RangeError('Unknown accessory archetype: '+key)
  if (key==='merfolk' && input.lowerBody) {
    throw new Error('Merfolk fins only. A continuous tail requires a separate lower-body locomotion rig.')
  }
  const main=options(input)
  const kit=[]
  if (['cat','fox','wolf','dog','bunny','succubus','dragon'].includes(key)) kit.push(tail(key,main))
  if (key==='oni' && main.horns===1) kit.push(horn(key,'center',main))
  for (const side of ['left','right']) {
    const o=options({...main,...input[side]})
    if (['cat','fox','wolf','dog','bunny','elf'].includes(key)) kit.push(ear(key,side,o))
    if (key==='elf' && o.jewelry) kit.push(hoop(side,o,kit.at(-1)))
    if ((key==='oni' && main.horns===2) || key==='succubus' || key==='dragon') kit.push(horn(key,side,o))
    if (key==='oni' && o.tusks) kit.push(horn(key,side,o,true))
    if (key==='succubus'||key==='dragon') kit.push(wing(key,side,o))
    if (key==='dragon') for (const finger of ['thumb','index','middle','ring','pinky']) {
      kit.push(claw(side,o,finger))
    }
    if (key==='merfolk') kit.push(fin(side,o,true),fin(side,o,false))
  }
  return kit
}

// Small explicit examples double as importer smoke tests. The membrane has
// two distinct moving rays, including a true blend along the trailing edge.
export function fixtures() {
  return ['rigid','chain','branch'].map(kind=>{
    const a=item('sample_'+kind,'Sample '+kind,kind,
      kind==='rigid'?'head':kind==='chain'?'pelvis':'spine_05',
      kind==='branch'?'left':'center',
      kind==='rigid'?[0,.14,.04]:kind==='chain'?[0,.01,-.095]:[.07,0,-.095],
      kind==='rigid'?{}:{sway:10, speed:.5, fold:kind==='branch'?8:0})
    const p=part(a,'Sample','#965761')
    const root=bone(a,'root')
    if (kind==='rigid') {
      const v=[[-.02,0,.011],[.02,0,.011],[0,0,-.02],[0,.07,.005]]
      v.forEach((xyz,i)=>vertex(p,xyz,i%2,i>>1,[[root,1]]))
      p.indices.push(0,2,1,0,1,3,1,2,3,2,0,3)
    } else if (kind==='chain') {
      const at=t=>t===0 ? zero() : [0,-.075*t*t,-.15*t]
      const chain=spine(a,at,2,'link',root)
      sweep(p,at,t=>.016-.01*t,t=>weights(chain,t),4,4)
    } else {
      const l=bone(a,'lower',[.14,-.06,-.03],root,'rib')
      const r=bone(a,'upper',[.14,.06,-.03],root,'rib')
      vertex(p,zero(),0,.5,[[root,1]])
      vertex(p,[.14,-.06,-.03],1,0,[[l,1]])
      vertex(p,[.13,0,-.04],1,.5,[[l,.5],[r,.5]])
      vertex(p,[.14,.06,-.03],1,1,[[r,1]])
      p.indices.push(0,1,2,0,2,3)
    }
    return finish(a)
  })
}
