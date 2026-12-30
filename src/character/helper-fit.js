// The predictor's neutral mesh and joints are in centimetres. The fitted
// character pivots are in metres. Measure attachments in their own frame.
const secondary=/(?:_correctiveRoot|_half|_twist(?:Cor)?_\d+)_[lr]$/

// Find the closest neutral point for each near-surface joint. A compact
// vertical bin avoids a full scan of the mesh for every interior pivot.
function surfacePoints({base,jointBase},candidates){
  const radius=.05,buckets=new Map(),pending=new Map()
  for(const i of candidates){
    const k=3*i,key=Math.floor(jointBase[k+1]/radius)
    const value={i,k,d2:radius*radius,vertex:-1}
    for(let h=key-1;h<=key+1;h++){
      if(!buckets.has(h))buckets.set(h,[])
      buckets.get(h).push(value)
    }
    pending.set(i,value)
  }
  for(let k=0;k<base.length;k+=3){
    const rows=buckets.get(Math.floor(base[k+1]/radius))
    if(!rows)continue
    for(const row of rows){
      const j=row.k
      const d2=(base[k]-jointBase[j])**2+(base[k+1]-jointBase[j+1])**2+(base[k+2]-jointBase[j+2])**2
      if(d2<row.d2){row.d2=d2;row.vertex=k/3}
    }
  }
  return [...pending.values()].filter(x=>x.vertex>=0)
}

// Choose the incident triangle facing the predicted pivot. The attachment
// sits just inside that face, so a vertex drag can transport the adjacent
// support too. Bound each edge contribution by 0.00004 mm at neutral.
function attachments({triangles,base,jointBase},rows){
  const byVertex=new Map(rows.map(row=>[row.vertex,row]))
  if(byVertex.size!==rows.length)throw Error('Ambiguous surface helper')
  for(let k=0;k<triangles.length;k++){
    const v=triangles[k],row=byVertex.get(v)
    if(!row)continue
    const u=triangles[k%3===2?k-2:k+1],w=triangles[k%3===0?k+2:k-1]
    const x=base[3*u]-base[3*v],y=base[3*u+1]-base[3*v+1],z=base[3*u+2]-base[3*v+2]
    const a=base[3*w]-base[3*v],b=base[3*w+1]-base[3*v+1],c=base[3*w+2]-base[3*v+2]
    const du=Math.hypot(x,y,z),dw=Math.hypot(a,b,c)
    if(!(du>0&&dw>0&&Math.hypot(y*c-z*b,z*a-x*c,x*b-y*a)>1e-8*du*dw))continue
    const dx=x/du+a/dw,dy=y/du+b/dw,dz=z/du+c/dw
    const score=((jointBase[row.k]-base[3*v])*dx+(jointBase[row.k+1]-base[3*v+1])*dy+
      (jointBase[row.k+2]-base[3*v+2])*dz)/Math.hypot(dx,dy,dz)
    if(score>(row.score??-Infinity)){
      row.score=score
      row.support=[v,u,w,Math.min(.1,.000004/du),Math.min(.1,.000004/dw)]
    }
  }
  return rows.map(({i,support})=>{
    if(!support)throw Error('No valid triangle for surface helper')
    return [support,i]
  })
}

// Fit each twist to its segment in the current neutral body. Regularize
// projections to a percentage of limb length, then let the measured pivot
// pull the result by at most 0.0001 mm. Coincident controls on the seed
// joint sample the same segment, with support just inside the endpoint.
function constraints({parents,originJoints:p,jointNames:n},helpers,core){
  return helpers.map(i=>{
    let a=parents[i]
    while(a>=0&&!core.has(a))a=parents[a]
    if(!(a>=0))throw Error('Missing primary joint for helper')
    const twist=n[i].includes('_twist')
    const children=[...core].filter(j=>parents[j]===a)
    const b=children.length===1?children[0]:parents[a]
    if(!core.has(b)||twist&&children.length!==1)throw Error('Missing helper segment')
    let norm=0,dot=0
    for(let k=0;k<3;k++){
      const v=p[3*b+k]-p[3*a+k]
      dot+=v*(p[3*i+k]-p[3*a+k])
      norm+=v*v
    }
    const t=dot/norm,center=twist?Math.round(100*t)/100:0
    const step=Math.min(.001,1e-7/Math.sqrt(norm))
    const gain=twist?center+Math.max(-step,Math.min(step,t-center)):step
    if(!(norm>0&&gain>0&&gain<1&&Math.abs(t-center)<.01))throw Error('Invalid helper projection')
    return [i,[[a,1-gain],[b,gain]]]
  })
}

export function fitHelpers(body,descriptor){
  const {vertexCount,jointNames:n,originJoints,parents,base,jointBase,triangles}=body
  if(descriptor?.version!==1||body.surface!==undefined||body.dependent!==undefined||
    !n.length||parents.length!==n.length||parents[0]!==-1||parents.some((p,i)=>i&&(!Number.isInteger(p)||p<0||p>=i))||
    base.length!==3*vertexCount||jointBase.length!==3*n.length||originJoints.length!==3*n.length||
    !originJoints.every(Number.isFinite)||triangles.length%3)throw Error('Invalid body helper calibration')
  const helpers=[],primary=[]
  for(let i=0;i<n.length;i++)(secondary.test(n[i])?helpers:primary).push(i)
  const rows=surfacePoints(body,primary)
  if(rows.length!==descriptor.surfaceCount||helpers.length!==descriptor.dependentCount)
    throw Error('Unexpected number of body helpers')
  const core=new Set(primary)
  for(const row of rows)core.delete(row.i)
  return {surface:attachments(body,rows),dependent:constraints(body,helpers,core)}
}
