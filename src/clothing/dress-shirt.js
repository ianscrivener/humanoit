import {Matrix4,Vector3} from 'three'
import {weld} from './pattern-weld.js'
import {arcSamples,edgeLength,sampleEdge} from './pattern.js'
import {shirtSettings} from './shirt-settings.js'

// All drafting dimensions are millimetres.
const clamp=(x,l,h)=>Math.max(l,Math.min(x,h))
const mix=(a,b,t)=>a+(b-a)*t
const ramp=(a,b,y)=>clamp((y-a)/(b-a),0,1)
const smooth=t=>t*t*(3-2*t)
const round=x=>Math.round(x*10)/10

// Convex girth of the points close to a plane through c with normal n.
function girth(points,c,n,reach,thick=9){
  const a=new Vector3(Math.abs(n.y)<.7?0:1,Math.abs(n.y)<.7?1:0,0).cross(n).normalize(),b=n.clone().cross(a)
  const v=new Vector3(),row=[]
  for(const p of points){
    v.subVectors(p,c)
    if(Math.abs(v.dot(n))<thick&&v.lengthSq()<reach*reach)row.push([v.dot(a),v.dot(b)])
  }
  if(row.length<6)throw Error('Cannot measure the shirt block on this body.')
  row.sort((p,q)=>p[0]-q[0]||p[1]-q[1])
  let sum=0
  for(const sign of [1,-1]){
    const hull=[]
    for(const p of row){
      while(hull.length>1){
        const [q,r]=[hull.at(-2),hull.at(-1)]
        if(sign*((r[0]-q[0])*(p[1]-r[1])-(r[1]-q[1])*(p[0]-r[0]))<0)break
        hull.pop()
      }
      hull.push(p)
    }
    for(let i=1;i<hull.length;i++)sum+=Math.hypot(hull[i][0]-hull[i-1][0],hull[i][1]-hull[i-1][1])
  }
  return sum
}

// Sample the unposed body, so raising an arm or sitting never changes size.
export function measureShirt(body,frame){
  const p=frame.restPositions??frame.positions,j=frame.restJoints??frame.joints
  const joint=name=>{
    const i=body.jointNames.indexOf(name)
    if(i<0)throw Error('A fitted body with neck, arm and hip joints is required.')
    return new Vector3().fromArray(j,3*i).multiplyScalar(1000)
  }
  const neck=joint('neck_01'),shoulder=joint('upperarm_l'),hip=joint('thigh_l')
  const scale=(neck.y-hip.y)/515
  if(!(scale>.45&&scale<2))throw Error('A fitted body with neck, arm and hip joints is required.')
  const trunk=[],arms={Left:[],Right:[]},right=joint('upperarm_r')
  for(let i=0;i<p.length;i+=3){
    const v=new Vector3(p[i]*1000,p[i+1]*1000,p[i+2]*1000),r=body.regions
    const limb=r?['arms','bicep','forearm','hand'].reduce((s,k)=>s+(r[k]?.[i/3]||0),0):0
    if(v.y<hip.y-160*scale||v.y>neck.y+130*scale)continue
    if(v.x>shoulder.x-12*scale)arms.Left.push(v)
    if(v.x<right.x+12*scale)arms.Right.push(v)
    if(limb<.35&&Math.abs(v.x)<shoulder.x+18*scale)trunk.push(v)
  }
  const up=new Vector3(0,1,0),middle=y=>new Vector3(0,y,neck.z)
  // Follow the top of the shoulder from the side of the neck to its tip.
  const top=x=>{
    let best=null
    for(const v of trunk)if(Math.abs(v.x-x)<8*scale&&v.y<neck.y+75*scale&&(!best||v.y>best.y))best=v
    return best??new Vector3(x,shoulder.y+45*scale,shoulder.z)
  }
  // Take the collar around the slanted column of the neck, at its narrowest
  // height between the shoulder muscles and the jaw.
  const head=joint('head'),axis=head.clone().sub(neck).normalize()
  const collar=Math.min(...[.2,.3,.4,.5,.6].map(t=>girth(trunk,neck.clone().lerp(head,t),axis,90*scale)))*1.04
  const tip=shoulder.x+20*scale,ridge=top(collar*.175+22*scale),edge=top(shoulder.x-4*scale)
  const slope=clamp((ridge.y-edge.y)/(edge.x-ridge.x),.12,.6)
  function sleeve(side,start,points){
    const elbow=joint('lowerarm_'+side),wrist=joint('hand_'+side)
    const upper=elbow.clone().sub(start).normalize(),lower=wrist.clone().sub(elbow).normalize()
    const bicep=girth(points,start.clone().lerp(elbow,.5),upper,95*scale)
    const cuff=girth(points,wrist.clone().addScaledVector(lower,-12*scale),lower,70*scale)
    return {bicep,cuff,arm:start.distanceTo(elbow)+elbow.distanceTo(wrist),joint:Math.abs(start.x)}
  }
  const sleeves={Left:sleeve('l',shoulder,arms.Left),Right:sleeve('r',right,arms.Right)}
  const bicep=Math.max(sleeves.Left.bicep,sleeves.Right.bicep)
  // Stay a little below the armpit, lower for a heavier arm.
  const chestY=shoulder.y-(bicep*.42+30*scale)
  const chest=Math.max(...[-20,0,20,40].map(d=>girth(trunk,middle(chestY-d*scale),up,400*scale)))
  const waistY=mix(hip.y,neck.y,.36)
  const waist=Math.min(...[-30,0,30].map(d=>girth(trunk,middle(waistY+d*scale),up,400*scale)))
  const seat=girth(trunk,middle(hip.y+25*scale),up,400*scale)
  // Skin at the center front and back of the neck, down to the chest line.
  const crest=ridge.y+slope*22*scale+5*scale,centre=trunk.filter(v=>Math.abs(v.x)<10*scale),front=[]
  for(let y=crest;y>chestY;y-=6*scale){
    const z=centre.filter(v=>Math.abs(v.y-y)<6*scale).map(v=>v.z)
    if(z.length)front.push({y,z:Math.max(...z),back:Math.min(...z)})
  }
  if(!front.length)throw Error('Cannot measure the neck of this body.')
  return {scale,collar,chest,waist,seat,bicep,sleeves,tip,slope,front,ridge:{x:ridge.x,z:ridge.z},edge:{x:edge.x,z:edge.z},
    top:ridge.y+5*scale,chestY,waistY,hipY:hip.y,z:(ridge.z+edge.z)/2,neck,
    joint:shoulder.x}
}

const placket=17,gap=8,stand=[30,37],cuffHeight=66,forward=28
// Depth of the shoulder line, from the side of the neck to its tip.
const ridgeAt=(m,x)=>mix(m.ridge.z,m.edge.z,ramp(m.ridge.x,m.edge.x,Math.abs(x)))
function dimensions(m,s){
  const k=m.scale,N=m.collar+s.collarEase
  const neckX=N*.175,top=m.top+m.slope*(m.ridge.x-neckX),ridge=ridgeAt(m,neckX)
  // The back neckline runs to the nape. Then find how far down the front
  // the rest of the collar reaches, along the skin of the throat.
  const nape=m.front[0].back-5*k,backNeck=clamp(ridge-nape,14*k,48*k)
  const quarter=(a,b)=>Math.PI/4*(3*(a+b)-Math.sqrt((3*a+b)*(a+3*b)))
  const need=(N-2*quarter(neckX,backNeck))/2,row=(y,z)=>({y,z,length:Math.hypot(z-ridge,top-y)})
  const rows=m.front.map(({y,z})=>row(y,z+7*k)).filter(p=>p.y<top-14*k&&p.y>top-105*k)
  const pit=rows.find(p=>quarter(neckX,p.length)>=need)??rows.at(-1)??row(top-60*k,m.front[0].z)
  const frontNeck=pit.length
  const chest=(m.chest+s.chestEase)/4
  const waist=Math.max(chest*.84,(m.waist+s.waistEase)/4),seat=Math.max(waist,(m.seat+s.chestEase*.7)/4)
  const drop=m.slope*(m.tip-neckX)
  // The straight distance to the chest line, plus the extra cloth that
  // travels over the chest in front and the shoulder blades behind.
  const depth=top-m.chestY
  const frontChest=depth+42*k,backChest=depth+32*k
  const waistDrop=m.chestY-m.waistY,hem=m.chestY-m.hipY+75*k+s.length
  return {k,N,top,pit,nape,neckX,frontNeck,backNeck,chest,waist,seat,drop,depth,frontChest,backChest,waistDrop,hem,
    tail:52*k,yoke:drop+42*k}
}
// Stitches around the neck, starting just past the centre front so that the
// two ends of the collar meet beside the top button.
const middle=(placket-gap)/(2*placket)
const neckline=[['placket',0,middle,1],['frontLeft',8],['yoke',4],['yoke',5],['yoke',6],['yoke',7],
  ['frontRight',8,1,0],['placket',0,0,middle]]
const dropAt=(d,m,x)=>m.slope*Math.max(0,Math.abs(x)-d.neckX)

// Pair two sewing chains by distance along them. Curved spans are converted
// through their arc length, and split wherever either side changes edge.
function sewChains(panels,seams,a,b,extra){
  const read=chain=>{
    let total=0
    const parts=chain.map(([id,edge,start=0,end=1])=>{
      const panel=panels.find(p=>p.id===id),length=edgeLength(panel,edge,start,end),from=total
      total+=length
      const arc=arcSamples(panel,{edge,start,end})
      const at=f=>clamp(mix(start,end,arc?arc.at(f):f),0,1)
      return {id,edge,from,to:total,at}
    })
    return parts.map(p=>({...p,from:p.from/total,to:p.to/total}))
  }
  const [x,y]=[read(a),read(b)]
  const cuts=[...new Set([...x,...y].flatMap(p=>[p.from,p.to]))].sort((p,q)=>p-q)
  const span=(parts,l,r)=>{
    const p=parts.find(p=>p.to>=r-1e-6),f=t=>(t-p.from)/(p.to-p.from)
    return {panel:p.id,edge:p.edge,start:p.at(f(l)),end:p.at(f(r))}
  }
  for(let i=1;i<cuts.length;i++)if(cuts[i]-cuts[i-1]>1e-4)
    seams.push({a:span(x,cuts[i-1],cuts[i]),b:span(y,cuts[i-1],cuts[i]),...extra})
}

export function draftShirt(body,frame,options={}){
  const shirt=shirtSettings(options),m=measureShirt(body,frame),d=dimensions(m,shirt)
  const {k}=d,panels=[],seams=[]
  const at=(x0,y0,side=1)=>(x,y,cx,cy)=>({x:round(x0+side*x),y:round(y0+y),
    ...(cx==null?{}:{cx:round(x0+side*cx),cy:round(y0+cy)})})
  const add=(id,name,placement,x,y,points,extra)=>panels.push({id,name,placement,layout:{x,y},points,...extra})
  const seam=(a,i,b,j,reverse=false)=>seams.push({a:{panel:a,edge:i},b:{panel:b,edge:j,...(reverse?{start:1,end:0}:{})}})

  // Front. The yoke wraps forward over the shoulder, so its seam sits
  // in front of the shoulder line.
  const neckAt=y=>d.neckX*Math.sqrt(1-(y/d.frontNeck)**2)
  const seamY=forward*k,neckTop=neckAt(seamY),neckEnd=d.frontNeck*Math.sqrt(1-(placket/d.neckX)**2)
  const across=m.tip-17*k,F=d.frontChest,B=d.backChest
  const hem=y=>y+d.hem
  for(const side of [1,-1]){
    const p=at(side>0?700:300,0,side),id=side>0?'frontLeft':'frontRight'
    add(id,(side>0?'Left':'Right')+' front','front',side>0?700:300,0,[
      p(neckTop,seamY),
      p(m.tip-3*k,d.drop+seamY*.86,across-1*k,mix(d.drop,F,.4)),
      p(across,mix(d.drop,F,.6),across+2*k,F-3*k),
      p(d.chest,F,mix(d.chest,d.waist,.6),mix(F,F+d.waistDrop,.5)),
      p(d.waist,F+d.waistDrop,mix(d.waist,d.seat,.3),mix(F+d.waistDrop,hem(F)-d.tail,.5)),
      p(d.seat,hem(F)-d.tail,d.seat*.8,hem(F)-d.tail+6*k),
      p(d.seat*.57,hem(F)+(6*k-d.tail)/2,d.seat*.34,hem(F)),
      p(placket,hem(F)),
      p(placket,neckEnd,neckTop*.86,neckEnd-1*k)
    ])
  }
  const c=at(500,0)
  add('placket','Button placket','front',500,0,[
    c(-placket,neckEnd,0,d.frontNeck+2),c(placket,neckEnd),c(placket,hem(F)),c(-placket,hem(F))
  ],{spacing:8.5})
  const yb=d.yoke,tipY=d.drop-seamY*.86,bx=m.tip-8*k
  const y=at(500,-190*k)
  const half=side=>[
    y(side*(m.tip-3*k),tipY),y(side*neckTop,-seamY)
  ]
  add('yoke','Yoke','back',500,-190*k,[
    y(-bx,yb),y(bx,yb,m.tip+1*k,mix(d.drop,yb,.45)),y(m.tip,d.drop),...half(1).slice(0,1),
    {...y(neckTop,-seamY,mix(neckTop,d.neckX,.85),-seamY*.5),pin:true},{...y(d.neckX,0,d.neckX*.8,d.backNeck),pin:true},
    {...y(0,d.backNeck,-d.neckX*.8,d.backNeck),pin:true},{...y(-d.neckX,0,-mix(neckTop,d.neckX,.85),-seamY*.5),pin:true},
    y(-neckTop,-seamY),y(-(m.tip-3*k),tipY),y(-m.tip,d.drop,-m.tip-1*k,mix(d.drop,yb,.45))
  ],{spacing:9})
  const b=at(1180,0),ab=m.tip-12*k
  const side=(s,flip)=>{
    // Walk the armhole and the side down on the left, then up on the right.
    const rows=[[bx,yb,ab,mix(yb,B,.35)],[ab,mix(yb,B,.52),ab+3*k,B-3*k],
      [d.chest,B,mix(d.chest,d.waist,.6),B+d.waistDrop*.5],
      [d.waist,B+d.waistDrop,mix(d.waist,d.seat,.3),mix(B+d.waistDrop,hem(B)-d.tail,.5)],
      [d.seat,hem(B)-d.tail,d.seat*.8,hem(B)-d.tail+6*k],[d.seat*.57,hem(B)+(22*k-d.tail)/2,d.seat*.34,hem(B)+16*k],[0,hem(B)+16*k]]
    if(!flip)return rows.slice(0,6).map(([x,h,cx,cy])=>b(s*x,h,s*cx,cy))
    return rows.slice(1).reverse().map(([x,h],i)=>{
      const prev=rows[rows.length-2-i]
      return b(s*x,h,s*prev[2],prev[3])
    })
  }
  add('back','Back','back',1180,0,[b(-bx,yb),...side(1),...side(-1,true)])
  // back edges: 0 yoke, 1-2 left armhole, 3-4 left side, 5-6 hem,
  // 7-8 hem, 9-10 right side, 11-12 right armhole.
  for(const i of [0,1]){
    seam('frontLeft',3+i,'back',3+i)
    seam('frontRight',3+i,'back',10-i,true)
  }
  seam('yoke',0,'back',0)
  seam('yoke',3,'frontLeft',0,true)
  seam('yoke',8,'frontRight',0)
  seam('placket',1,'frontLeft',7,true)
  seam('placket',3,'frontRight',7)

  // Sleeve. Match the cap to the measured armhole by adjusting its height
  // around the chosen upper arm width, as a cutter would.
  const holes={
    Left:{front:[['yoke',2],['frontLeft',1],['frontLeft',2]],back:[['yoke',1,1,0],['back',1],['back',2]]},
    Right:{front:[['yoke',9,1,0],['frontRight',1],['frontRight',2]],back:[['yoke',10],['back',12,1,0],['back',11,1,0]]}
  }
  const length=chain=>chain.reduce((sum,[id,...e])=>sum+edgeLength(panels.find(p=>p.id===id),...e),0)
  const cuffButtons=[]
  for(const [index,id] of ['Left','Right'].entries()){
    const sleeve=m.sleeves[id]
    const target=(length(holes[id].front)+length(holes[id].back))/2+3*k
    const w=(sleeve.bicep+shirt.sleeveEase)/2
    const cap=h=>[[0,0,w*.28,0],[w*.5,h*.44,w*.742,h*.924],[w,h]]
    let lo=30*k,hi=230*k
    for(let i=0;i<24;i++){
      const h=(lo+hi)/2,q=cap(h).map(([x,y,cx,cy])=>({x,y,cx,cy}))
      if(edgeLength({points:q},0)+edgeLength({points:q},1)<target)lo=h;else hi=h
    }
    const rise=(lo+hi)/2,wrist=(sleeve.cuff+shirt.cuffEase)/2
    // The shoulder joint is the origin of the arm. The cap starts at the tip.
    const start=m.tip-sleeve.joint,cuffTop=sleeve.arm+shirt.sleeveLength+4*k-cuffHeight*k-start
    const opening=wrist+27*k
    const s=id==='Left'?1:-1,x=1880+index*480
    const p=at(x,0),[,mid,end]=cap(rise)
    const placement=s>0?'leftArm':'rightArm'
    // Draft x turns towards the back on the left arm, the front on the right.
    add('sleeve'+id,id+' sleeve',placement,x,-start,[
      p(-end[0],end[1],-mid[2],mid[3]),p(-mid[0],mid[1],-w*.28,0),p(0,0,w*.28,0),p(mid[0],mid[1],mid[2],mid[3]),
      p(end[0],end[1],mix(w,opening,.45)-6*k,mix(rise,cuffTop,.55)),p(opening,cuffTop),p(-opening,cuffTop,-mix(w,opening,.45)+6*k,mix(rise,cuffTop,.55))
    ])
    add('cuff'+id,id+' cuff',placement,x,-start,[
      p(-wrist,cuffTop),p(wrist,cuffTop),p(wrist,cuffTop+cuffHeight*k),p(-wrist,cuffTop+cuffHeight*k)
    ],{spacing:9})
    cuffButtons.push({panel:'cuff'+id,...p(s*wrist*.55,cuffTop+cuffHeight*k*.5)})
    const front=s>0?[['sleeve'+id,1,1,0],['sleeve'+id,0,1,0]]:[['sleeve'+id,2],['sleeve'+id,3]]
    const back=s>0?[['sleeve'+id,2],['sleeve'+id,3]]:[['sleeve'+id,1,1,0],['sleeve'+id,0,1,0]]
    sewChains(panels,seams,holes[id].front,front)
    sewChains(panels,seams,holes[id].back,back)
    seam('sleeve'+id,4,'sleeve'+id,6,true)
    seam('sleeve'+id,5,'cuff'+id,0,true)
    seams.at(-1).ease={side:'a',count:4,reach:55,profile:'soft'}
    seam('cuff'+id,1,'cuff'+id,3,true)
  }

  // Collar. The stand follows the neckline from the edge of the button
  // side, across the placket and around the neck back to the placket.
  const L=length(neckline),[low,high]=stand.map(h=>h*k)
  const q=at(500,-420*k)
  add('collarStand','Collar stand','front',500,-420*k,[
    q(0,-low,L*.25,-high-2*k),q(L*.5,-high,L*.75,-high-2*k),q(L,-low),q(L,0),q(0,0)
  ],{spacing:7.5})
  const leaf=high+5*k,point=shirt.collarPoint*k
  const r=at(500,-640*k)
  const l0=2*gap,l1=L
  add('collar','Collar','front',500,-640*k,[
    r(l0,0),r(L*.5,0),r(l1,0),r(l1-7*k,point,L*.8,leaf-9*k),r(L*.5,leaf,L*.2,leaf-9*k),r(l0+7*k,point)
  ],{spacing:7.5})
  sewChains(panels,seams,[['collarStand',3,1,0]],neckline)
  seam('collarStand',2,'collarStand',4,true)
  seams.push({a:{panel:'collar',edge:0},b:{panel:'collarStand',edge:0,start:l0/(L/2),end:1}})
  seam('collar',1,'collarStand',1)

  // One button closes the stand. The rest run down the placket at an even
  // pitch and stop well above the curved hem.
  const buttons=[{panel:'collarStand',...q(gap,-low*.5)}]
  const first=neckEnd+62*k,last=hem(F)-125*k,rows=Math.max(1,Math.round((last-first)/(88*k)))
  for(let i=0;i<=rows;i++)buttons.push({panel:'placket',...c(0,mix(first,last,i/rows))})
  buttons.push(...cuffButtons)
  return {kind:'custom',shirt,panels,seams,pins:[],spacing:14,buttons:buttons.map(b=>({...b,size:11}))}
}

// The farthest skin in front of and behind the shoulders, on a coarse grid.
// Widen each sample to its neighbors, then smooth the steps between them.
function bodyRelief({positions:p},m){
  const step=8*m.scale,half=Math.ceil((m.tip+30*m.scale)/step),cols=2*half+1
  const low=m.chestY-40*m.scale,rows=Math.ceil((m.top+60*m.scale-low)/step)+1
  const grids=[1,-1].map(sign=>{
    let grid=new Float32Array(cols*rows).fill(-Infinity)
    for(let i=0;i<p.length;i+=3){
      const c=Math.round(p[i]*1000/step)+half,r=Math.round((p[i+1]*1000-low)/step)
      if(c>=0&&c<cols&&r>=0&&r<rows)grid[r*cols+c]=Math.max(grid[r*cols+c],sign*(p[i+2]*1000-m.z))
    }
    const pass=(from,f)=>from.map((_,i)=>{
      const near=[],r=Math.floor(i/cols),c=i%cols
      for(let y=Math.max(0,r-1);y<=Math.min(rows-1,r+1);y++)
        for(let x=Math.max(0,c-1);x<=Math.min(cols-1,c+1);x++)near.push(from[y*cols+x])
      return f(near)
    })
    const widest=near=>Math.max(...near)
    const average=near=>near.reduce((s,v)=>s+v,0)/near.length
    grid=pass(pass(grid,widest),widest).map(v=>Math.max(0,v))
    return pass(pass(grid,average),average)
  })
  return (x,y,back)=>{
    const c=clamp(x/step+half,0,cols-1.001),r=clamp((y-low)/step,0,rows-1.001),i=Math.floor(c),j=Math.floor(r)
    const g=grids[Number(back)],at=(a,b)=>g[b*cols+a]
    const v=mix(mix(at(i,j),at(i+1,j),c-i),mix(at(i,j+1),at(i+1,j+1),c-i),r-j)
    return m.z+(back?-v:v)
  }
}

// Convert the flat pattern to a shirt that is already closed around the
// unposed body. The solver keeps this arrangement as its rest shape, so
// the chest, shoulders and collar need their real volume before draping.
export function shirtLayout(pattern,body,frame,fit,sections){
  const s=pattern.shirt,m=measureShirt(body,frame),d=dimensions(m,s),{k}=d
  const rest={...frame,positions:frame.restPositions??frame.positions,joints:frame.restJoints??frame.joints}
  const spacious=1+.01*(fit.ease??0),clearance=(fit.offset??3)-3
  const {at}=sections(body,rest,m.waistY*.001,.004)
  const cache=new Map()
  // The body section at a height, let out evenly to the cut circumference.
  function ring(h){
    const id=Math.round(h/3)
    if(!cache.has(id)){
      const rows=[0,1].map(side=>Array.from({length:41},(_,i)=>{
        const p=at(id*.003,i/40,side)
        return new Vector3(p.x*1000,0,p.z*1000)
      }))
      const c=new Vector3((rows[0][0].x+rows[0][40].x)/2,0,(rows[0][0].z+rows[0][40].z)/2)
      let length=0
      for(const row of rows)for(let i=1;i<41;i++)length+=row[i].distanceTo(row[i-1])
      cache.set(id,{rows,c,length})
    }
    return cache.get(id)
  }
  function around(h,u,back,room){
    const {rows,c,length}=ring(h)
    const f=clamp(.5+u*.5,0,1)*40,i=Math.min(39,Math.floor(f))
    const p=rows[Number(back)][i].clone().lerp(rows[Number(back)][i+1],f-i)
    const out=p.clone().sub(c),r=out.length()||1
    return p.addScaledVector(out,(Math.max(5*k,(room-length)/(2*Math.PI))+clearance)/r)
  }
  const width=(y,F)=>{
    const w=F+d.waistDrop,e=F+d.hem-d.tail
    return y<w?mix(d.chest,d.waist,smooth(ramp(F,w,y))):mix(d.waist,d.seat,smooth(ramp(w,e,y)))
  }
  // Slope of the bust or chest above the armhole. Distances along this
  // curve match the draft, instead of measuring straight down the body.
  const profile=back=>{
    const F=back?d.backChest:d.frontChest,points=[]
    let sum=0,prev
    for(let i=0;i<=40;i++){
      const t=i/40*Math.PI/2,p={h:1-Math.cos(t),z:Math.sin(t)**(back?.8:.95)}
      const q=around(m.chestY,0,back,4*d.chest),dz=Math.abs(q.z-m.z)
      if(prev)sum+=Math.hypot((p.h-prev.h)*d.depth,(p.z-prev.z)*dz)
      points.push({...p,s:sum});prev=p
    }
    return y=>{
      const v=ramp(0,F,y)*sum
      let i=1
      while(i<40&&points[i].s<v)i++
      const a=points[i-1],b=points[i],t=(v-a.s)/(b.s-a.s||1)
      return {h:mix(a.h,b.h,t),z:mix(a.z,b.z,t)}
    }
  }
  const curves=[profile(false),profile(true)]
  const relief=bodyRelief(rest,m)
  // Torso cloth at draft position x, y. A negative y on the yoke runs over
  // the shoulder line and down the front.
  function torso(x,y,back){
    const drop=dropAt(d,m,x)
    let along=y-drop
    if(back&&along<0){back=false;along=-along}
    const F=back?d.backChest:d.frontChest,total=along+drop
    if(total>=F){
      const h=m.chestY-(total-F),w=width(total,F)
      const p=around(h,x/w,back,4*w*spacious)
      p.y=h
      return p
    }
    const f=along/(F-drop),{h,z}=curves[Number(back)](f*F)
    const p=around(m.chestY,clamp(x/d.chest,-1,1),back,4*d.chest*spacious)
    const crest=d.top-drop,turn=f**3,ridge=ridgeAt(m,x)
    // Hang the armhole in front of and behind the arm, rather than cutting
    // straight across it to the side of the chest.
    const arm=smooth(ramp(m.tip*.55,m.tip*.93,Math.abs(x)))
    const room=m.bicep/(2*Math.PI)+13*k,sign=back?-1:1
    p.z=mix(p.z,ridge+sign*Math.max(room,sign*(p.z-ridge)),arm)
    const bow=mix(z,Math.sqrt(1-(1-f)**2.4),arm)
    const out=new Vector3(mix(x,p.x,turn),mix(crest,m.chestY,h),mix(ridge,p.z,bow))
    // The neckline is a slanted oval in the plane from the shoulders to the
    // throat or the nape. Below it, the cloth falls towards the chest.
    const middle=1-smooth(ramp(d.neckX*.85,d.neckX*1.9,Math.abs(x)))
    if(middle){
      const reach=back?d.backNeck:d.frontNeck,end=back?{y:d.top,z:d.nape}:d.pit
      const a=clamp(total/reach,0,1),b=ramp(reach,F,total)
      const flat={y:mix(d.top,end.y,a),z:mix(ridgeAt(m,0),end.z,a)}
      if(b){flat.y=mix(end.y,m.chestY,b);flat.z=mix(end.z,p.z,Math.sin(b*Math.PI/2)**.9)}
      out.y=mix(out.y,flat.y,middle);out.z=mix(out.z,flat.z,middle)
    }
    p.copy(out)
    // Shoulder blades and chest can stand proud of that curve. Ease the
    // cloth over them, leaving the neckline and the shoulder ridge alone.
    const need=sign*(relief(p.x,p.y,back)-p.z)+6*k,t=ramp(.06,.22,f)*(1-middle*(1-ramp(1,1.35,total/(back?d.backNeck:d.frontNeck))))
    if(need>-6*k)p.z+=sign*t*(need>6*k?need:(need+6*k)**2/(24*k))
    return p
  }
  // Neckline, in the direction of the collar stand.
  const find=id=>pattern.panels.find(p=>p.id===id)
  const line=[]
  let length=0
  for(const [id,edge,start=0,end=1] of neckline){
    const panel=find(id)
    if(!panel?.points[edge])return ()=>undefined
    let prev
    for(let i=0;i<=16;i++){
      const q=sampleEdge(panel,edge,mix(start,end,i/16))
      const x=q.x-panel.layout.x,y=q.y-panel.layout.y
      if(prev)length+=Math.hypot(x-prev.x,y-prev.y)
      prev={x,y}
      // Panels share the stitch where one ends and the next begins.
      if(i||!line.length)line.push({s:length,x,y,back:id==='yoke',p:torso(x,y,id==='yoke')})
    }
  }
  // Where the neckline turns the corner of the shoulder, equal steps along
  // the cut are uneven in space. Slide the stitches along the same curve so
  // the stand does not stretch there, and take the nearby cloth with them.
  const arc=[0]
  for(let i=1;i<line.length;i++)arc.push(arc[i-1]+line[i].p.distanceTo(line[i-1].p))
  const even=line.map(({s})=>{
    const v=s/length*arc.at(-1)
    let i=1
    while(i<line.length-1&&arc[i]<v)i++
    return line[i-1].p.clone().lerp(line[i].p,(v-arc[i-1])/(arc[i]-arc[i-1]||1))
  })
  for(const [i,row] of line.entries()){row.slide=even[i].clone().sub(row.p);row.p=even[i]}
  function cloth(x,y,back){
    // Round the turn at the chest line, where the two surfaces meet.
    const F=back?d.backChest:d.frontChest,turn=smooth(1-ramp(0,95*k,Math.abs(y-F)))*48*k,p=torso(x,y,back)
    if(turn>1)p.multiplyScalar(2).add(torso(x,y-turn,back)).add(torso(x,y+turn,back)).multiplyScalar(.25)
    let near=Infinity,sum=0
    const row=[],slide=new Vector3()
    for(const q of line)if(q.back===back){
      const d=(q.x-x)**2+(q.y-y)**2
      row.push([d,q]);near=Math.min(near,d)
    }
    const fade=1-smooth(ramp(0,70*k,Math.sqrt(near)))
    if(!fade)return p
    for(const [d,q] of row){
      const w=1/(d-near+.5+near*.2)**2
      sum+=w;slide.addScaledVector(q.slide,w)
    }
    return p.addScaledVector(slide,fade/sum)
  }
  const [low,high]=stand.map(h=>h*k)
  const up=new Vector3(0,1,0),centre=new Vector3(0,0,m.neck.z)
  const interpolate=(rows,s,key)=>{
    const v=clamp(s,0,length)
    let i=1
    while(i<rows.length-1&&rows[i].s<v)i++
    const a=rows[i-1],b=rows[i]
    return a[key].clone().lerp(b[key],(v-a.s)/(b.s-a.s||1))
  }
  // The collar is one smooth band. Give it evenly spaced rows around the
  // closed neckline, as the short spans at the placket have many samples.
  const count=Math.max(24,Math.round(length/5)),band=[]
  for(let i=0;i<=count;i++)band.push({s:length*i/count,p:interpolate(line,length*i/count,'p')})
  for(let pass=0;pass<3;pass++){
    const next=band.map((_,i)=>band[(i+count-1)%count].p.clone().add(band[(i+1)%count].p).multiplyScalar(.5).lerp(band[i%count].p,.5))
    for(const [i,row] of band.entries())row.p=next[i]
  }
  // The neck leans forward and widens under the jaw. Measure how far out
  // the fold has to stand in each direction.
  const lanes=24,neckSkin=Array.from({length:lanes},()=>[])
  for(let i=0;i<rest.positions.length;i+=3){
    const x=rest.positions[i]*1000,y=rest.positions[i+1]*1000,z=rest.positions[i+2]*1000-m.neck.z,r=Math.hypot(x,z)
    if(r>105*k||y<d.pit.y-20*k||y>d.top+60*k)continue
    neckSkin[Math.floor((Math.atan2(x,z)/(2*Math.PI)+1)*lanes)%lanes].push({y,r})
  }
  const clearNeck=(p,room)=>{
    const angle=Math.floor((Math.atan2(p.x,p.z-m.neck.z)/(2*Math.PI)+1)*lanes),r=Math.hypot(p.x,p.z-m.neck.z)
    let skin=0
    for(const j of [-1,0,1])for(const q of neckSkin[(angle+j+lanes)%lanes])if(Math.abs(q.y-p.y)<7*k)skin=Math.max(skin,q.r)
    const push=clamp(skin+room-r,0,16*k)/(r||1)
    p.x+=p.x*push;p.z+=(p.z-m.neck.z)*push
  }
  for(const row of band){
    row.out=row.p.clone().sub(centre).setY(0).normalize()
    // The stand leans in with the neck.
    const height=mix(low,high,smooth(clamp(.5-row.out.z*.6,0,1)))
    row.height=height
    row.fold=row.p.clone().addScaledVector(up,height).addScaledVector(row.out,-height*mix(.16,.26,clamp(row.out.z,0,1)))
    clearNeck(row.fold,7*k)
  }
  for(let pass=0;pass<4;pass++){
    const next=band.map((_,i)=>band[(i+count-1)%count].fold.clone().add(band[(i+1)%count].fold).multiplyScalar(.5).lerp(band[i%count].fold,.5))
    for(const [i,row] of band.entries())row.fold=next[i]
  }
  for(const [i,row] of band.entries()){
    const a=band[(i+count-2)%count].fold,b=band[(i+2)%count].fold
    const along=b.clone().sub(a).normalize()
    // Rows run from the front to the wearer's left, then behind the neck.
    row.normal=row.out.clone().addScaledVector(along,-along.dot(row.out)).normalize()
    row.down=along.clone().cross(row.normal).normalize()
    if(row.down.y>0)row.down.negate()
  }
  // Lay the collar over the shirt. Nearby points of the shoulder and chest
  // show how far each part of the leaf has to be lifted.
  const under=[]
  for(const back of [false,true])for(let x=-168;x<=168;x+=8)for(let t=0;t<=136;t+=8){
    const at=(x,t)=>torso(x*k,dropAt(d,m,x*k)+t*k,back)
    const p=at(x,t),normal=at(x+2,t).sub(p).cross(at(x,t+2).sub(p)).normalize()
    if(!back)normal.negate()
    under.push({p,normal})
  }
  // Blend the surrounding planes, as the nearest one alone would leave a
  // step in the edge of the collar wherever it changes.
  const delta=new Vector3(),facing=new Vector3()
  function above(p){
    let near=Infinity,sum=0,room=0
    for(const q of under)near=Math.min(near,q.p.distanceToSquared(p))
    facing.set(0,0,0)
    for(const q of under){
      const w=Math.exp((near-q.p.distanceToSquared(p))/(90*k*k))
      if(w<.002)continue
      sum+=w;room+=w*delta.subVectors(p,q.p).dot(q.normal)
      facing.addScaledVector(q.normal,w)
    }
    facing.normalize()
    return room/sum
  }
  // Fold the collar down as far as the shirt lets it, then even out the
  // angle so its edge stays a clean line.
  const leaf=high+5*k,probe=new Vector3()
  const hang=(p,row,dy,flare)=>{
    const roll=1-Math.exp(-dy/3)
    return p.addScaledVector(row.normal,2.8*roll+dy*Math.sin(flare)).addScaledVector(row.down,dy*Math.cos(flare)-1.8*roll)
  }
  let angles=band.map(row=>{
    const end=mix(mix(leaf-5*k,leaf,Math.abs(row.out.z)),leaf+28*k,smooth(ramp(.6,.95,row.out.z)))
    for(let flare=.26;flare<1.2;flare+=.04)
      if([.5,.75,.95].every(t=>above(hang(probe.copy(row.fold),row,end*t,flare))>3.5*k))return flare
    return 1.2
  })
  const wrap=i=>(i+count)%count,step=Math.max(1,Math.round(count/40))
  angles=angles.map((_,i)=>Math.max(...[-step,0,step].map(j=>angles[wrap(i+j)])))
  for(let pass=0;pass<count/5;pass++)angles=angles.map((v,i)=>v*.5+.25*(angles[wrap(i-1)]+angles[wrap(i+1)]))
  for(const [i,row] of band.entries())row.flare=angles[wrap(i)]
  const pose=torsoPose(body,rest,frame,m)
  const metres=wrap=>(dx,dy)=>pose(wrap(dx,dy).multiplyScalar(.001))
  const lap=layOnLap(body,rest,frame,d,m)
  return panel=>{
    const {id,layout}=panel
    if(!layout)return
    if(id==='collarStand')return metres((dx,dy)=>{
      const p=interpolate(line,dx,'p'),fold=interpolate(band,dx,'fold')
      const t=clamp(-dy/mix(low,high,Math.sin(Math.PI*clamp(dx/length,0,1))),0,1.1)
      return p.lerp(fold,t)
    })
    if(id==='collar')return metres((dx,dy)=>{
      const p=interpolate(band,dx,'fold')
      const normal=interpolate(band,dx,'normal').normalize(),down=interpolate(band,dx,'down').normalize()
      const over=dx-clamp(dx,0,length),v=clamp(dx,0,length)/length*count,i=Math.min(count-1,Math.floor(v))
      hang(p,{normal,down},dy,mix(band[i].flare,band[i+1].flare,v-i))
      if(over)p.addScaledVector(down.clone().cross(normal),over)
      // Only a corner that still dips under the shirt needs to move.
      const room=above(p),need=3*k-room
      if(dy>16*k&&need>0)p.addScaledVector(facing,need)
      return p
    })
    if(!['frontLeft','frontRight','placket','yoke','back'].includes(id))return
    const back=id==='yoke'||id==='back',wrap=metres((dx,dy)=>cloth(dx,dy,back))
    return lap&&!back?lap(wrap):wrap
  }
}

// Seated, the front of the shirt reaches the crease at the top of the legs
// and turns onto them. Follow each column of the cloth down to that point,
// then lay the rest of its length forward along the lap.
function layOnLap(body,rest,frame,d,m){
  const k=m.scale,read=name=>new Vector3().fromArray(frame.joints,3*body.jointNames.indexOf(name))
  const forward=new Vector3()
  for(const side of ['_l','_r'])forward.add(read('calf'+side).sub(read('thigh'+side)).normalize().multiplyScalar(.5))
  if(!body.jointNames.includes('calf_l')||forward.y<-.6)return
  forward.setY(0).normalize()
  const across=new Vector3(0,1,0).cross(forward),origin=read('thigh_l').lerp(read('thigh_r'),.5)
  const size=.012*k,heights=new Map(),v=new Vector3(),a=rest.positions,p=frame.positions
  const cell=(u,w)=>Math.round(u/size)+','+Math.round(w/size),{hand,forearm}=body.regions??{}
  for(let i=0;i<a.length;i+=3){
    if(a[i+1]>m.hipY*.001||a[i+1]<m.hipY*.001-.36*k||(hand?.[i/3]||0)+(forearm?.[i/3]||0)>.1)continue
    v.fromArray(p,i).sub(origin)
    const id=cell(v.dot(across),v.dot(forward))
    heights.set(id,Math.max(heights.get(id)??-Infinity,v.y))
  }
  // The highest skin nearby, which bridges the gap between the legs.
  const surface=new Map()
  const level=(u,w)=>{
    const id=cell(u,w)
    if(!surface.has(id)){
      let sum=0,weight=0
      for(let i=-3;i<4;i++)for(let j=-2;j<3;j++){
        const h=heights.get(cell(u+i*size,w+j*size))
        if(h!=null){const q=Math.exp(h*90/k);sum+=q*h;weight+=q}
      }
      surface.set(id,weight?sum/weight:-Infinity)
    }
    return surface.get(id)
  }
  const ground=q=>{v.copy(q).sub(origin);return origin.y+level(v.dot(across),v.dot(forward))+.012*k}
  const pitch=6*k,from=d.frontChest+d.waistDrop*.75,rows=Math.ceil((d.frontChest+d.hem+60*k-from)/pitch)
  return wrap=>{
    const columns=new Map()
    const column=index=>{
      if(columns.has(index))return columns.get(index)
      const line=[],x=index*10*k
      for(let j=0;j<=rows;j++)line.push(wrap(x,from+j*pitch))
      // The side seams stay beside the hips.
      const share=1-smooth(ramp(.62,.98,Math.abs(x)/d.seat))
      const turn=line.findIndex(q=>q.y<ground(q))
      if(turn>0&&share){
        const flat=line.map(q=>q.clone())
        flat[turn].y=ground(flat[turn])
        for(let j=turn+1;j<=rows;j++){
          const q=flat[j].copy(flat[j-1]),step=pitch*.001
          q.addScaledVector(forward,step*.5)
          const rise=clamp(ground(q)-flat[j-1].y,-step*.8,step*.8)
          q.copy(flat[j-1]).addScaledVector(forward,Math.sqrt(step*step-rise*rise));q.y+=rise
        }
        for(let pass=0;pass<16;pass++)for(let j=Math.max(1,turn-6);j<rows;j++)
          flat[j].multiplyScalar(2).add(flat[j-1]).add(flat[j+1]).multiplyScalar(.25)
        for(const [j,q] of line.entries())q.lerp(flat[j],share)
      }
      columns.set(index,line)
      return line
    }
    return (x,y)=>{
      if(y<=from)return wrap(x,y)
      const u=x/(10*k),i=Math.floor(u),v=Math.min(rows-1e-6,(y-from)/pitch),j=Math.floor(v)
      const a=column(i),b=column(i+1)
      return a[j].clone().lerp(a[j+1],v-j).lerp(b[j].clone().lerp(b[j+1],v-j),u-i)
    }
  }
}

// Carry the closed shirt into the pose with the hips and the ribcage. Arms
// are left to the sleeves, which follow their own joints. What the skin does
// beyond that, above all at a raised or lowered shoulder, moves the cloth
// over it by the same amount.
function torsoPose(body,rest,frame,m){
  const read=(f,name)=>new Vector3().fromArray(f.joints,3*body.jointNames.indexOf(name))
  const has=name=>body.jointNames.includes(name)
  const basis=(f,left,right,from,to)=>{
    const l=read(f,left),r=read(f,right),x=l.clone().sub(r).normalize()
    const z=x.clone().cross(read(f,to).sub(read(f,from))).normalize()
    return new Matrix4().makeBasis(x,z.clone().cross(x),z).setPosition(l.lerp(r,.5))
  }
  const move=(...names)=>basis(frame,...names).multiply(basis(rest,...names).invert())
  const hips=move('thigh_l','thigh_r','pelvis','spine_03')
  const chest=has('clavicle_l')?move('clavicle_l','clavicle_r','spine_03','neck_01'):hips
  const low=read(rest,'spine_01').y,high=read(rest,'spine_04').y,v=new Vector3()
  const carry=p=>{
    const t=smooth(ramp(low,high,p.y))
    v.copy(p).applyMatrix4(chest)
    return p.applyMatrix4(hips).lerp(v,t)
  }
  if(rest.positions===frame.positions)return carry
  const a=rest.positions,b=frame.positions,cells=new Map(),size=.028*m.scale,limit=(m.joint+30*m.scale)*.001,floor=(m.hipY-120*m.scale)*.001
  const hand=body.regions?.hand,forearm=body.regions?.forearm
  for(let i=0;i<a.length;i+=3){
    if(Math.abs(a[i])>limit||a[i+1]<floor||a[i+1]>(m.top+15*m.scale)*.001||(hand?.[i/3]||0)+(forearm?.[i/3]||0)>.1)continue
    const id=[0,1,2].map(c=>Math.floor(a[i+c]/size)).join()
    const cell=cells.get(id)??{p:new Vector3(),d:new Vector3(),n:0}
    cells.set(id,cell)
    const q=new Vector3(a[i],a[i+1],a[i+2])
    cell.p.add(q);cell.d.add(new Vector3(b[i],b[i+1],b[i+2]).sub(carry(q)));cell.n++
  }
  const nodes=[...cells.values()].map(({p,d,n})=>({p:p.divideScalar(n),d:d.divideScalar(n)})),moved=new Vector3()
  return p=>{
    let near=Infinity,sum=0
    for(const q of nodes)near=Math.min(near,q.p.distanceToSquared(p))
    moved.set(0,0,0)
    // Turn gradually from the belly onto the lap.
    const spread=mix(.0064,.0016,ramp((m.hipY-30*m.scale)*.001,(m.hipY+90*m.scale)*.001,p.y))*m.scale**2
    for(const q of nodes){
      const w=Math.exp((near-q.p.distanceToSquared(p))/spread)
      if(w<.004)continue
      sum+=w;moved.addScaledVector(q.d,w)
    }
    return carry(p).addScaledVector(moved,1/sum)
  }
}

// Close the seams exactly before the cloth is lifted off the skin.
export function finishShirt(mesh,{body,frame}){
  closeSeams(mesh)
  for(let pass=0;pass<3;pass++)partSleeves(mesh,body,frame)
}
function closeSeams(mesh){
  const p=mesh.positions
  for(const ids of weld(mesh).groups)if(ids.length>1){
    for(let k=0;k<3;k++){
      const value=ids.reduce((sum,i)=>sum+p[3*i+k],0)/ids.length
      for(const i of ids)p[3*i+k]=value
    }
  }
}

// Lowered arms can press into the ribs, or even pass through them where the
// muscles would flatten. Two layers of cloth still have to fit in between.
// Give the skin that much room, for the arrangement and the solver only.
function skinNormals(p,t){
  const normals=new Float32Array(p.length),a=new Vector3(),b=new Vector3(),c=new Vector3()
  for(let i=0;i<t.length;i+=3){
    a.fromArray(p,3*t[i]);b.fromArray(p,3*t[i+1]).sub(a);c.fromArray(p,3*t[i+2]).sub(a);b.cross(c)
    for(let k=i;k<i+3;k++)for(let e=0;e<3;e++)normals[3*t[k]+e]+=b.getComponent(e)
  }
  return normals
}
export function armClearance(body,frame,room=14){
  const p=frame.positions,rest=frame.restPositions,t=body.triangles
  if(!rest||rest===p||!t?.length||!body.jointNames)return p
  const joint=name=>3*body.jointNames.indexOf(name),joints=frame.restJoints
  const scale=(joints[joint('neck_01')+1]-joints[joint('thigh_l')+1])/.515,out=p.slice()
  const floor=joints[joint('thigh_l')+1]-.05*scale,top=joints[joint('upperarm_l')+1]-.03*scale
  const normals=skinNormals(p,t),a=new Vector3(),b=new Vector3()
  for(const side of [1,-1])for(let round=0;round<3;round++){
    const limit=Math.abs(joints[joint('upperarm_l')])+.015*scale,arm=[],trunk=[]
    let pit=Infinity
    for(let i=0;i<rest.length;i+=3){
      const x=side*rest[i],y=rest[i+1]
      if(x<.25*limit)continue
      if(x>limit){if(x<limit+.36*scale)arm.push(i)}
      else if(y>floor&&y<top)trunk.push(i)
      if(Math.abs(x-limit)<.01*scale)pit=Math.min(pit,y)
    }
    const move=new Map(),size=.03*scale,wide=room*.001*scale
    const press=(own,other)=>{
      const cells=new Map(),key=(x,y,z)=>x+','+y+','+z,at=(i,k)=>Math.floor(out[i+k]/size)
      for(const i of other){
        const id=key(at(i,0),at(i,1),at(i,2))
        cells.has(id)?cells.get(id).push(i):cells.set(id,[i])
      }
      for(const i of own){
        // The skin is one piece at the armpit, so begin a little below it.
        const free=smooth(ramp(.008,.05,Math.hypot(side*rest[i]-limit,rest[i+1]-pit)/scale))
        if(!free)continue
        let best=Infinity,near
        for(let x=-2;x<3;x++)for(let y=-1;y<2;y++)for(let z=-2;z<3;z++)
          for(const j of cells.get(key(at(i,0)+x,at(i,1)+y,at(i,2)+z))??[]){
            const d=(out[i]-out[j])**2+(out[i+1]-out[j+1])**2+(out[i+2]-out[j+2])**2
            if(d<best){best=d;near=j}
          }
        if(near==null)continue
        a.fromArray(normals,i).normalize();b.fromArray(normals,near).normalize()
        const gap=(out[i]-out[near])*b.x+(out[i+1]-out[near+1])*b.y+(out[i+2]-out[near+2])*b.z
        // Skin past the rim of the other side is not facing it.
        const past=Math.sqrt(Math.max(0,best-gap*gap))/scale
        const push=(wide-gap)/2*free*smooth(ramp(.3,-.4,a.dot(b)))*smooth(ramp(.02,.008,past))
        if(push>0)move.set(i,b.clone().multiplyScalar(push))
      }
    }
    press(arm,trunk);press(trunk,arm)
    if(!move.size)break
    const near=new Map()
    for(let i=0;i<t.length;i+=3)for(let e=0;e<3;e++){
      const j=3*t[i+e]
      if(!move.has(j)&&!move.has(3*t[i+(e+1)%3])&&!move.has(3*t[i+(e+2)%3]))continue
      if(!near.has(j))near.set(j,new Set())
      near.get(j).add(3*t[i+(e+1)%3]).add(3*t[i+(e+2)%3])
    }
    let field=move
    for(let pass=0;pass<8;pass++){
      const next=new Map()
      for(const [i,ring] of near){
        const v=new Vector3()
        for(const j of ring)if(field.has(j))v.add(field.get(j))
        next.set(i,v.multiplyScalar(.5/ring.size).addScaledVector(field.get(i)??a.set(0,0,0),.5))
      }
      field=next
    }
    for(const [i,v] of field){out[i]+=v.x;out[i+1]+=v.y;out[i+2]+=v.z}
  }
  return out
}

// With the arms down there is less space beside the ribs than the ease of
// the body and the sleeve together. Keep each on its own side of that gap,
// as cloth that starts entangled takes the solver minutes to sort out.
function partSleeves(mesh,body,frame){
  const rest=frame.restPositions??frame.positions,q=frame.positions,joints=frame.restJoints??frame.joints
  const joint=name=>3*body.jointNames.indexOf(name)
  const scale=(joints[joint('neck_01')+1]-joints[joint('thigh_l')+1])/.515
  const limit=joints[joint('upperarm_l')]+.015*scale,floor=joints[joint('thigh_l')+1]-.12*scale,size=.012*scale
  const skin=[[],[],[]],cells=new Map(),normals=skinNormals(q,body.triangles)
  for(let i=0;i<rest.length;i+=3){
    const x=rest[i],part=x>limit?1:x<-limit?2:0
    if(!part&&rest[i+1]<floor)continue
    const id=part+','+[0,1,2].map(k=>Math.floor(q[i+k]/size)).join()
    let cell=cells.get(id)
    if(!cell){cells.set(id,cell=[0,0,0,0,0,0,0]);skin[part].push(cell)}
    const length=Math.hypot(normals[i],normals[i+1],normals[i+2])||1
    for(let k=0;k<3;k++){cell[k]+=q[i+k];cell[4+k]+=normals[i+k]/length}
    cell[3]++
  }
  for(const part of skin)for(const c of part){
    const length=Math.hypot(c[4],c[5],c[6])||1
    for(let k=0;k<3;k++){c[k]/=c[3];c[4+k]/=length}
  }
  const p=mesh.positions,{map,groups}=weld(mesh)
  const isArm=i=>/^(sleeve|cuff)/.test(mesh.groups[mesh.panelIds[i]].id)
  const nearest=(points,i)=>{
    let best=(.09*scale)**2,hit=null
    for(const c of points){
      const d=(c[0]-p[i])**2+(c[1]-p[i+1])**2+(c[2]-p[i+2])**2
      if(d<best){best=d;hit=c}
    }
    // Height above the skin, negative once the cloth has sunk into it.
    return {hit,far:Math.sqrt(best),d:hit?[0,1,2].reduce((sum,k)=>sum+(p[i+k]-hit[k])*hit[4+k],0):Infinity}
  }
  // Move a stitch only while it is squeezed between the two, with skin on
  // opposite sides. The armhole itself settles halfway.
  const held=[]
  let moves=groups.map((ids,g)=>{
    const i=3*ids[0],move=[0,0,0]
    if(mesh.groups[mesh.panelIds[ids[0]]].id.startsWith('collar'))return move
    const sleeve=ids.filter(isArm).length,seam=sleeve&&sleeve<ids.length,arm=skin[p[i]>0?1:2]
    let own=nearest(sleeve?arm:skin[0],i),other=nearest(sleeve?skin[0]:arm,i)
    if(!own.hit||!other.hit)return move
    if(seam&&own.d<other.d)[own,other]=[other,own]
    held[g]=own
    const facing=[4,5,6].reduce((sum,k)=>sum+own.hit[k]*other.hit[k],0)
    const squeeze=smooth(ramp(.2,-.4,facing))*smooth(ramp(.07,.035,Math.max(own.far,other.far)/scale)),step=(own.d-other.d+(seam?0:.0045))/2
    if(!squeeze||step<=0)return move
    const amount=squeeze*Math.min(step,Math.max(0,own.d-.004))
    return move.map((_,k)=>-own.hit[4+k]*amount)
  })
  if(!moves.some(v=>v[0]||v[1]||v[2]))return
  // Spread the push into the cloth around it to avoid a crease.
  const near=groups.map(()=>new Set())
  for(let k=0;k<mesh.indices.length;k+=3)for(let e=0;e<3;e++){
    const a=map[mesh.indices[k+e]],b=map[mesh.indices[k+(e+1)%3]]
    if(a!==b){near[a].add(b);near[b].add(a)}
  }
  for(let pass=0;pass<4;pass++)moves=moves.map((v,i)=>v.map((x,k)=>{
    let sum=0
    for(const j of near[i])sum+=moves[j][k]
    return x*.6+.4*sum/(near[i].size||1)
  }))
  for(const [g,ids] of groups.entries()){
    const v=moves[g],own=held[g]
    if(own){
      const n=own.hit.slice(4),down=-v.reduce((sum,x,k)=>sum+x*n[k],0),over=down-Math.max(0,own.d-.004)
      if(down>0&&over>0)for(let k=0;k<3;k++)v[k]+=n[k]*over
    }
    for(const i of ids)for(let k=0;k<3;k++)p[3*i+k]+=v[k]
  }
}
