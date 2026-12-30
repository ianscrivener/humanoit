import {Matrix4} from 'three'
import {wrapInertia} from './wrap-inertia.js'

// All turns resting against one another have a common sliding direction.
// Around the upper torso this is down and in. In cylindrical coordinates
// (angle, y - slope*r, r), an offset along this direction only changes r.
// A shared displacement field lets even very close folds move together.
// Work in the spine frame so a lean or a tilted shoulder moves the support.
const {min,max,hypot,atan2,PI,exp,sqrt,floor}=Math
const sectors=64,rows=48,size=sectors*rows,step=.014,low=-.41
const clamp=x=>max(0,min(1,x))
const smooth=x=>{const u=clamp(x);return u*u*(3-2*u)}
const cell=(i,j)=>j*sectors+(i&(sectors-1))
const field=()=>new Float32Array(size)
const angle=(x,z)=>atan2(x,z)*(sectors/(2*PI))+sectors/2
const fall=new Float64Array(7),wrap=new Int32Array(7)

// Tension-only links. Short projected distances represent gathered fabric.
// The maximum unstrained lengths come from the flat rectangle, independent
// of the initial fold, mannequin measurements and arm pose.
export function shawlLinks(cut,s){
  const links=[]
  const {w,h,cols,rows,start}=s
  const vertex=(x,y)=>start+y*(w+1)*(h/rows)+x*(w/cols)
  function connect(i,j,kind){
    const uv=cut.uv
    links.push({i,j,kind,length:hypot(uv[i*2]-uv[j*2],uv[i*2+1]-uv[j*2+1])})
  }
  for(let y=0;y<=rows;y++)for(let x=0;x<=cols;x++){
    const i=vertex(x,y)
    if(x)connect(i,vertex(x-1,y),0)
    if(y)connect(i,vertex(x,y-1),1)
    if(x&&y){
      connect(i,vertex(x-1,y-1),2)
      connect(vertex(x-1,y),vertex(x,y-1),2)
    }
  }
  return links
}

export function shawlSolve(cut,s){
  const {mobility,slope,under=[]}=s.wrap
  const layers=cut.sheets.filter(q=>under.includes(q.region))
  const level=(y,r)=>(y-slope*r-low)/step
  const links=shawlLinks(cut,s)
  const contact=field(),skin=field(),inner=field(),limit=field(),mass=field(),load=field()
  const slide=field(),previous=field(),tmp=field(),tension=field(),samples=field()
  const toLocal=new Matrix4(),toWorld=new Matrix4()
  const n=s.end,gridEnd=s.start+(s.w+1)*(s.h+1)
  // Limit support to the reach of this sheet. Extended forearms and
  // the flared ends of underskirts can otherwise catch the wrong fold.
  const reach=new Float32Array(sectors)
  for(let i=s.start*3;i<gridEnd*3;i+=3){
    const x=cut.positions[i],z=cut.positions[i+2],a=Math.round(angle(x,z))
    const radius=.001*hypot(x,z)+step
    for(let u=a-2;u<=a+2;u++)reach[cell(u,0)]=max(reach[cell(u,0)],radius)
  }
  const nodes=new Set()
  for(const {i,j} of links){nodes.add(i);nodes.add(j)}
  const local=new Float32Array(n*3),axis=new Float32Array(n*3)
  const index=new Int32Array(n),du=new Float32Array(n),dv=new Float32Array(n)
  const delta=new Float32Array(n),clearance=new Float32Array(n)
  const gravity=new Float32Array(sectors)
  let ready=false

  function sample(grid,i){
    const k=index[i],next=k%sectors===sectors-1?k-sectors+1:k+1
    return (grid[k]*(1-du[i])+grid[next]*du[i])*(1-dv[i])+
      (grid[k+sectors]*(1-du[i])+grid[next+sectors]*du[i])*dv[i]
  }
  function blur(grid,times,rate=.15){
    for(let pass=0;pass<times;pass++){
      for(let j=0;j<rows;j++)for(let i=0;i<sectors;i++){
        const k=cell(i,j)
        tmp[k]=(1-4*rate)*grid[k]+rate*(grid[cell(i-1,j)]+grid[cell(i+1,j)]+
          grid[max(0,j-1)*sectors+i]+grid[min(rows-1,j+1)*sectors+i])
      }
      grid.set(tmp)
    }
  }
  const inertiaField=wrapInertia(cut,s)
  // Support is a maximum, so the contribution of a stationary surface
  // can be reused even when the other surfaces move. A posed rig and
  // each clothing layer can mutate their position buffers in place.
  const footprints=[],previousPose=new Matrix4()
  let previousScale
  function solve(out,physical,dt,body,scale,spine,controls){
    const reset=!ready||!(dt>0&&dt<=.15)
    toWorld.makeRotationFromQuaternion(spine.q).setPosition(spine.p)
    const e=toLocal.copy(toWorld).invert().elements
    const rot=toWorld.elements
    // Sample the outside of the actual posed skin on oblique rays. A
    // small tangent footprint spans gaps between neighbouring skin samples.
    const changed=scale!==previousScale||!previousPose.equals(toWorld)
    previousScale=scale
    previousPose.copy(toWorld)
    let slot=0
    function support(p,start,end,extra=0){
      let map=skin
      if(start===0&&end===p.length){
        const saved=footprints[slot]??={depth:field()}
        slot++
        let matched=!changed&&saved.extra===extra&&saved.points?.length===end
        if(matched){
          const points=saved.points
          for(let i=0;i<end;i++)if(points[i]!==p[i]){matched=false;break}
        }
        map=saved.depth
        if(matched){
          for(let i=0;i<size;i++)skin[i]=max(skin[i],map[i])
          return
        }
        if(saved.points?.length===end)saved.points.set(p)
        else saved.points=p.slice()
        saved.extra=extra
        map.fill(0)
      }
      for(let k=start;k<end;k+=3){
        const X=p[k],Y=p[k+1],Z=p[k+2]
        const y=(e[1]*X+e[5]*Y+e[9]*Z+e[13])/scale
        if(y<low||y>low+step*rows)continue
        const x=(e[0]*X+e[4]*Y+e[8]*Z+e[12])/scale
        const z=(e[2]*X+e[6]*Y+e[10]*Z+e[14])/scale
        const r=sqrt(x*x+z*z)
        if(r<.01)continue
        const a=angle(x,z),v=level(y,r),ra=Math.round(a)
        if(r>reach[cell(ra,0)])continue
        for(let k=0;k<7;k++){
          const i=ra-3+k
          fall[k]=.004*(a-i)**2;wrap[k]=i&(sectors-1)
        }
        for(let j=max(0,Math.round(v)-3);j<=min(rows-1,Math.round(v)+3);j++){
          const dr=r+extra-.0035*(v-j)**2,o=j*sectors
          for(let k=0;k<7;k++){
            const q=o+wrap[k]
            map[q]=max(map[q],dr-fall[k])
          }
        }
      }
      if(map!==skin)for(let i=0;i<size;i++)skin[i]=max(skin[i],map[i])
    }
    skin.fill(0)
    for(const layer of layers)support(out,layer.start*3,3*(layer.start+(layer.w+1)*(layer.h+1)),.009)
    // A tucked end rests on the outside of the garments worn below it.
    // Include the same support layers as the free-hanging panels before
    // smoothing the body surface, so a narrow fold can still make contact.
    for(const layer of controls?.layers??[])if(layer.outward){
      support(layer.positions,0,layer.positions.length,(layer.thickness||0)/scale)
    }
    contact.set(skin)
    support(body.positions,0,body.positions.length)
    footprints.length=slot
    blur(skin,9)
    inner.fill(Infinity);mass.fill(0);load.fill(0)
    for(let i=s.start,k=i*3;i<n;i++,k+=3){
      const X=out[k],Y=out[k+1],Z=out[k+2]
      const x=e[0]*X+e[4]*Y+e[8]*Z+e[12]
      const y=e[1]*X+e[5]*Y+e[9]*Z+e[13]
      const z=e[2]*X+e[6]*Y+e[10]*Z+e[14]
      const radius=max(.0001,sqrt(x*x+z*z)),r=radius/scale
      const a=angle(x,z),v=min(rows-1.001,max(0,level(y/scale,r)))
      const u=floor(a),j=floor(v),q=cell(Math.round(a),Math.round(v))
      index[i]=cell(u,j);du[i]=a-u;dv[i]=v-j
      const free=mobility(cut.positions[k+1],z/radius)
      local[k]=x;local[k+1]=y;local[k+2]=z
      axis[k]=free*x/radius;axis[k+1]=free*slope;axis[k+2]=free*z/radius
      clearance[i]=radius-scale*sample(skin,i)
      if(i>=gridEnd||free<.002)continue
      inner[q]=min(inner[q],r)
      load[q]+=free;mass[q]++
    }
    const {bend,weight,damping,warp,weft,shear,thickness,friction,selfCollision}=physical
    const gap=.012+thickness*.001*(selfCollision?2:1)
    // Resolve world gravity along each slide direction in the posed frame.
    for(let i=0;i<sectors;i++){
      const a=2*PI*(i/sectors-.5)
      gravity[i]=9.81*(rot[1]*Math.sin(a)+rot[5]*slope+rot[9]*Math.cos(a))/(1+slope*slope)
    }
    // Stop the inside turn at the body. Shared motion preserves the
    // wrap order. Self contact reserves additional space between layers.
    for(let j=0;j<rows;j++)for(let i=0;i<sectors;i++){
      const k=cell(i,j)
      let r=inner[k],f=mass[k]?load[k]/mass[k]:0
      if(!mass[k]){
        for(let b=max(0,j-3);b<=min(rows-1,j+3);b++)for(let a=i-3;a<=i+3;a++){
          const l=cell(a,b),d=inner[l]+.004*((i-a)**2+(j-b)**2)
          if(d<r){r=d;f=load[l]/mass[l]}
        }
      }
      limit[k]=f?max(-.06,min(.13,(r-skin[k]-gap)/max(.56,f)))*scale:0
    }
    blur(limit,8)
    // Smoothing can miss a narrow contact at a layered hem.
    // Propagate the unilateral contact limit into neighbouring cells before
    // displacing the sheet, so both turns stay outside the obstruction.
    for(let k=0;k<size;k++)if(mass[k]&&contact[k]){
      const f=load[k]/mass[k]
      const hard=(inner[k]-contact[k]-gap)/max(.56,f)*scale
      limit[k]=min(limit[k],max(-.08*scale,hard))
    }
    blur(limit,2)
    // Take up slack between turns without collapsing the distance between
    // adjacent folds. Feed this contraction back into the tension pass.
    const gather=.70-.003*bend
    // Gathering is bounded by the tension in the warp. Where there
    // is air underneath a taut length of cloth it bridges the hollow
    // rather than collapsing all the way onto the nearest body point.
    const slackLimit=scale*(.040+.085*(1-warp*.01))
    function displacement(i){
      const dr=sample(slide,i),free=axis[3*i+1]/slope
      const slack=clearance[i]-gap*scale-free*dr
      const travel=dr+(selfCollision?gather:1)*max(0,slack)
      return travel>0?slackLimit*Math.tanh(travel/slackLimit):travel
    }
    if(reset){slide.fill(0);previous.fill(0)}
    const steps=reset?24:Math.ceil(dt*60),h=reset?1/60:dt/steps
    const drag=exp(-h*(4+.28*damping)),stiff=[warp,weft,shear].map(a=>.14+.006*a)
    const inertia=92/weight
    for(let step=0;step<steps;step++){
      for(const i of nodes)delta[i]=displacement(i)
      tension.fill(0);samples.fill(0)
      for(const {i,j,length,kind} of links){
        const a=3*i,b=3*j
        const dx=local[a]-local[b]-delta[i]*axis[a]+delta[j]*axis[b]
        const dy=local[a+1]-local[b+1]-delta[i]*axis[a+1]+delta[j]*axis[b+1]
        const dz=local[a+2]-local[b+2]-delta[i]*axis[a+2]+delta[j]*axis[b+2]
        const d=sqrt(dx*dx+dy*dy+dz*dz)
        if(d<=length)continue
        const force=stiff[kind]*(1-length/d)/(1+slope*slope)
        tension[index[i]]+=force*(dx*axis[a]+dy*axis[a+1]+dz*axis[a+2])
        tension[index[j]]-=force*(dx*axis[b]+dy*axis[b+1]+dz*axis[b+2])
        samples[index[i]]++;samples[index[j]]++
      }
      for(let k=0;k<size;k++){
        const near=smooth(1-(limit[k]-slide[k])/.012)
        const speed=(slide[k]-previous[k])*drag*exp(-near*friction*h)
        const pull=tension[k]/max(1,samples[k])
        previous[k]=slide[k]
        const acceleration=gravity[k%sectors]+min(12,max(-4,pull*520*inertia))
        slide[k]=max(-reach[k%sectors]*scale,min(limit[k],slide[k]+speed+h*h*acceleration))
      }
      // Curvature resistance across the footprint of the woven sheet.
      blur(slide,1,.07+.0013*bend)
    }
    if(reset)previous.set(slide)
    ready=true
    for(let i=s.start,k=3*i;i<n;i++,k+=3){
      const slip=displacement(i)
      const x=axis[k]*slip,y=axis[k+1]*slip,z=axis[k+2]*slip
      out[k]-=rot[0]*x+rot[4]*y+rot[8]*z
      out[k+1]-=rot[1]*x+rot[5]*y+rot[9]*z
      out[k+2]-=rot[2]*x+rot[6]*y+rot[10]*z
    }
    inertiaField.step(out,physical,dt,scale,controls)
  }
  return Object.assign(solve,{owns:inertiaField.owns,active:inertiaField.active,
    reset(){ready=false;inertiaField.reset()}})
}
