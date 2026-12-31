// Three synthetic tubes in metres. The paired forearms slope down, so a
// global horizontal or sagittal slice cannot give the expected wrist rings.
import {bodyPacket} from '../../scripts/fit/room-packet.mjs'

export function syntheticPacket({torsoRadius=125,armRadius=32,open=false,double=false,legacy=false}={}){
  const positions=[],triangles=[],arms=[],jointNames=[],joints=[],rotations=[]
  function tube(rows,arm){
    const n=16
    const first=arms.length
    for(const row of rows){
      for(let i=0;i<n;i++){
        const a=i*2*Math.PI/n
        positions.push(...row(Math.sin(a),Math.cos(a)).map(x=>x*.001))
        arms.push(arm)
      }
    }
    for(let r=1;r<rows.length;r++){
      for(let i=0;i<n;i++){
        if(open&&!arm&&i===2)continue
        const a=first+(r-1)*n+i,b=first+(r-1)*n+(i+1)%n
        triangles.push(a,b,a+n,b,b+n,a+n)
      }
    }
  }
  const trunk=r=>tube([820,1000,1300].map(y=>(s,c)=>[s*r,y,c*r*.8]),0)
  trunk(torsoRadius)
  if(double)trunk(torsoRadius*.7)
  for(const sign of [1,-1]){
    const side=sign>0?'l':'r'
    const shoulder=180,elbow=425,wrist=elbow+Math.sqrt(250**2-60**2)
    const points=[[shoulder,1330],[elbow,1330],[wrist,1270]]
    for(const [i,[x,y]] of points.entries()){
      jointNames.push(['upperarm','lowerarm','hand'][i]+'_'+side)
      joints.push(sign*x*.001,y*.001,0)
      rotations.push(0,0,0,1)
    }
    tube([...points,[wrist+15,1266]].map(([x,y])=>(s,c)=>[sign*x,y+s*armRadius,c*armRadius]),1)
  }
  const body={triangles,jointNames}
  if(!legacy)Object.assign(body,{anchor:positions,regions:{arms}})
  const tapes={waist:{samples:[[16,17,18,1,0,0]]}}
  return bodyPacket(body,{positions,joints,rotations,stature:170,tapes})
}
