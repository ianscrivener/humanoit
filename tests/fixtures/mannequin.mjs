import {attachSoles} from '../../src/epic/soles.js'

// A coarse synthetic body with named joints. It contains no character data.
export function mannequin(){
  const jointNames=[],parents=[],joints=[],rotations=[],reg={}
  const J=(n,p,x,y,z)=>{const i=jointNames.length;jointNames.push(n);parents.push(p==null?i:jointNames.indexOf(p));joints.push(x,y,z);rotations.push(0,0,0,1);return i}
  J('root',null,0,0,0);parents[0]=-1
  J('pelvis','root',0,.96,0)
  let prev='pelvis';for(let i=1;i<=5;i++){J('spine_0'+i,prev,0,.98+.08*i,0);prev='spine_0'+i}
  J('neck_01','spine_05',0,1.45,0);J('neck_02','neck_01',0,1.5,0);J('head','neck_02',0,1.55,0)
  for(const [s,g] of [['_l',1],['_r',-1]]){
    J('thigh'+s,'pelvis',.09*g,.88,0);J('calf'+s,'thigh'+s,.09*g,.48,.004);J('foot'+s,'calf'+s,.09*g,.08,-.01);J('ball'+s,'foot'+s,.09*g,.02,.12)
    for(const [d,t] of ['bigtoe','indextoe','middletoe','ringtoe','littletoe'].entries()){J(t+'_01'+s,'ball'+s,(.07+.015*d)*g,.015,.135);J(t+'_02'+s,t+'_01'+s,(.07+.015*d)*g,.012,.16)}
    J('clavicle'+s,'spine_05',.05*g,1.42,0);J('upperarm'+s,'clavicle'+s,.17*g,1.4,0);J('lowerarm'+s,'upperarm'+s,.34*g,1.2,0);J('hand'+s,'lowerarm'+s,.5*g,1.0,0)
    for(const f of ['thumb','index','middle','ring','pinky'])for(let k=1;k<=3;k++)J(f+'_0'+k+s,k===1?'hand'+s:f+'_0'+(k-1)+s,(.5+.03*k)*g,1-.03*k,({thumb:.04,index:.02,middle:0,ring:-.02,pinky:-.04})[f])
  }
  const id=n=>jointNames.indexOf(n)
  const p=[],tri=[],off=[0],jid=[],w=[],R_={thigh:[],calf:[],gluteus:[],bicep:[],forearm:[],hand:[],arms:[]}
  const N=20
  function tube(path,radius,bones,flip,tags={}){ // path(k)->[center,u,v], bones(k)->[[id,w]..]
    const {rows,at}=path
    for(let k=0;k<=rows;k++){
      const start=p.length/3,[c,u,v]=at(k),r=radius(k)
      for(let i=0;i<N;i++){
        const a=2*Math.PI*i/N
        for(let d=0;d<3;d++)p.push(c[d]+r*(u[d]*Math.cos(a)+v[d]*Math.sin(a)))
        for(const [b,x] of bones(k))if(x>0){jid.push(b);w.push(x)}
        off.push(w.length)
        for(const key in R_)R_[key].push(tags[key]?.(k)??0)
        if(k){const A=start+i,B=start+(i+1)%N;const t=[A-N,A,B-N,B-N,A,B];tri.push(...(flip?t.reverse():t))}
      }
    }
  }
  const S=(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t)}
  const mixb=(a,b,t)=>[[a,1-t],[b,t]]
  for(const [s,g] of [['_l',1],['_r',-1]]){
    const y=k=>.07+.0115*k
    tube({rows:72,at:k=>[[.09*g,y(k),0],[g,0,0],[0,0,1]]},k=>{const h=y(k);return (.034+.026*Math.exp(-(((h-.35)/.12)**2))+.035*S(.5,.8,h))},
      k=>{const h=y(k);return h<.14?mixb(id('foot'+s),id('calf'+s),S(.05,.12,h)):h<.75?mixb(id('calf'+s),id('thigh'+s),S(.44,.52,h)):mixb(id('thigh'+s),id('pelvis'),S(.84,.93,h))},g<0,
      {thigh:k=>S(.5,.6,y(k)),calf:k=>S(.1,.2,y(k))*S(.5,.45,y(k)),gluteus:k=>S(.8,.9,y(k))})
    const z=k=>-.055+.011*k
    tube({rows:20,at:k=>[[.09*g,.03,z(k)],[g,0,0],[0,.9,0]]},k=>.033-.0004*k,k=>z(k)<.13?mixb(id('foot'+s),id('ball'+s),S(.09,.13,z(k))):mixb(id('ball'+s),id('indextoe_01'+s),S(.13,.15,z(k))),g>0)
    tube({rows:30,at:k=>[[(.17+.011*k)*g,1.4-.0133*k,0],[0,1,0],[0,0,1]]},()=>.03,k=>k<16?mixb(id('upperarm'+s),id('lowerarm'+s),S(13,16,k)):mixb(id('lowerarm'+s),id('hand'+s),S(27,30,k)),g<0,{arms:()=>1,bicep:k=>k<14?1:0,forearm:k=>k>=14?1:0})
  }
  tube({rows:24,at:k=>[[0,.86+.03*k,0],[1,0,0],[0,0,.7]]},()=>.13,k=>[[id('pelvis'),k<6?1:0],[id('spine_03'),k>=6&&k<16?1:0],[id('spine_05'),k>=16?1:0]],false)
  const positions=Float32Array.from(p),F=Float32Array.from
  const skin={offsets:Uint32Array.from(off),jointIds:Uint16Array.from(jid),weights:F.call(Float32Array,w)}
  const triangles=Uint32Array.from(tri)
  const rest={positions,joints:Float32Array.from(joints),rotations:Float32Array.from(rotations),globals:new Float32Array(15),head:{raw:new Float32Array(263)}}
  const regions=Object.fromEntries(Object.entries(R_).map(([k,v])=>[k,Float32Array.from(v)]))
  const body={engine:'epic',jointNames,parents:Int16Array.from(parents),anchor:positions.slice(),triangles,...skin,regions,jointBase:rest.joints.slice(),jointRotation:rest.rotations.slice()}
  attachSoles(body)
  return {body,rest,skin}
}
