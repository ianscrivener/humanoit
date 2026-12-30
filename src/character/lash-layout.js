// A ribbon is one connected two-column UV chart. Read the rest geometry
// once so a blink or a change of style cannot swap eyelids or stations.
export function lashLayout({cardfaces,cardQuads,carduv:uv,lashSurface,lashOrder},points){
  if(lashOrder!==undefined&&(lashOrder!==1||lashSurface!==2))throw Error('Invalid lash order')
  const step=lashSurface===2?4:3,faces=step===4?cardQuads:cardfaces
  const n=points.length/3
  if(!Number.isInteger(n)||n<8||n>65536||!points.every(Number.isFinite)||
     uv.length!==2*n||!uv.every(x=>x>=0&&x<=1&&Number.isFinite(x))||
     !faces?.length||faces.length%step||faces.length>step*n||
     !faces.every(x=>Number.isInteger(x)&&x>=0&&x<n))throw Error('Invalid lash surface')
  const neighbors=Array.from({length:n},()=>new Set())
  for(let i=0;i<faces.length;i+=step)for(let j=0;j<step;j++){
    const a=faces[i+j],b=faces[i+(j+1)%step]
    if(a===b)throw Error('Degenerate lash triangle')
    neighbors[a].add(b)
    neighbors[b].add(a)
  }
  const seen=new Uint8Array(n),charts=[]
  // A tucked row shares UVs with the exposed root. The exposed row
  // connects directly into the blade, so put it first for lid binding.
  const exposed=id=>Number(Array.from(neighbors[id]).some(j=>uv[2*j+1]<uv[2*id+1]))
  const order=(a,b)=>uv[2*b+1]-uv[2*a+1]||exposed(b)-exposed(a)
  for(let start=0;start<n;start++){
    if(seen[start])continue
    const chart=[start]
    seen[start]=1
    for(const id of chart)for(const next of neighbors[id])if(!seen[next]){
      chart.push(next)
      seen[next]=1
    }
    const rows=chart.length/2
    if(!Number.isInteger(rows)||rows<2||rows>255)throw Error('Invalid lash chart')
    chart.sort((a,b)=>uv[2*a]-uv[2*b])
    const left=chart.slice(0,rows).sort(order),right=chart.slice(rows).sort(order)
    const ids=[]
    for(let j=0;j<rows;j++){
      const a=left[j],b=right[j]
      if(uv[2*a]>=uv[2*b]||!neighbors[a].has(b))throw Error('Unpaired lash station')
      ids.push(a,b)
    }
    const mid=k=>(points[3*left[0]+k]+points[3*right[0]+k])/2
    charts.push({ids,rows,x:mid(0),y:mid(1)})
  }
  if(faces.length!==(step===4?4:6)*(n/2-charts.length))throw Error('Invalid lash chart faces')
  // An open-eye bind splits at the largest gap between roots. For fitted
  // cards locate each eye first, so one tilted lid cannot bias the other.
  function split(group,axis){
    const values=group.map(row=>row[axis]).sort((a,b)=>a-b)
    let gap=0,boundary
    for(let i=1;i<values.length;i++)if(values[i]-values[i-1]>gap){
      gap=values[i]-values[i-1]
      boundary=values[i-1]
    }
    if(!gap)throw Error('Missing lash margin')
    return boundary
  }
  const divider=lashOrder?split(charts,'x'):Infinity
  const eyes=[charts.filter(row=>row.x<=divider),charts.filter(row=>row.x>divider)]
  const strips=[],stripCounts=[],stripTop=[]
  for(const [side,eye] of eyes.entries()){
    if(!eye.length)continue
    const lower=split(eye,'y')
    // Traverse upper, then lower margin from the nasal corner outwards.
    // Keep the actual guide addresses for imported sculpts and rig weights.
    if(lashOrder)eye.sort((a,b)=>Number(b.y>lower)-Number(a.y>lower)||(side?1:-1)*(a.x-b.x))
    for(const {ids,rows,y} of eye){
      strips.push(...ids)
      stripCounts.push(rows)
      stripTop.push(+(y>lower))
    }
  }
  return {strips,stripCounts,stripTop,cardvertex:Array.from({length:n},(_,i)=>i)}
}

// A saved seed consumes one sequence across all cards. Original charts
// were discovered from the lowest unused guide address. Keep that sequence
// for pigmentation, strand generation and migrated curl, even when the
// attachment solver and the atlas visit the cards in anatomical order.
export function seededLashRows({strips,stripCounts,stripTop,lashFans,lashAtlas}){
  const rows=[],ordered=lashFans?.ordered||lashAtlas?.fans?.ordered
  let cursor=0
  for(const [i,steps] of stripCounts.entries()){
    const row={cursor,steps,top:stripTop[i]}
    if(ordered){
      row.address=strips[cursor]
      for(let j=1;j<steps*2&&cursor+j<strips.length;j++)row.address=Math.min(row.address,strips[cursor+j])
    }
    rows.push(row)
    cursor+=steps*2
  }
  if(ordered)rows.sort((a,b)=>a.address-b.address)
  return rows
}
