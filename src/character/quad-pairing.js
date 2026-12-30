// A triangle may exchange its partner with a neighbor from the same chart.
// Alternating closed walks let each original pair give up both halves at
// once. The original triangles, vertex IDs and all their UVs survive.
const next=i=>i%3===2?i-2:i+1
const prev=i=>i%3===0?i+2:i-1

export function pairQuads(data,out,blocked,valid){
  const {vertexCount:n,headEnd}=data
  const {quads,diagonal,triangles,indices}=out
  const t=triangles.slice(),m=indices.slice()
  const count=t.length/3
  const first=new Int32Array(n).fill(-1),link=new Int32Array(t.length)
  const degree=new Uint8Array(n)
  for(const v of quads)degree[v]++
  // Each triangle has exactly two external edges. An opposite half-edge
  // points into one triangle. Its current partner is the next search state.
  const opposite=new Int32Array(t.length).fill(-1),choices=new Uint8Array(count)
  for(let i=0;i<t.length;i++){
    const f=Math.floor(i/3)
    if(blocked[f>>1])continue
    const a=t[i],c=t[next(i)]
    for(let j=first[c];j>=0;j=link[j])if(t[next(j)]===a){
      const g=Math.floor(j/3)
      if((f>>1)===(g>>1)||(i<headEnd)!==(j<headEnd)||m[i]!==m[next(j)]||m[next(i)]!==m[j])break
      const ring=[i,prev(j),next(i),prev(i)]
      if(valid(ring.map(k=>t[k]),ring.map(k=>m[k]))){
        opposite[i]=j;opposite[j]=i
        choices[f]++;choices[g]++
      }
      break
    }
    link[i]=first[a];first[a]=i
  }
  // A missing exit on either side rules out a closed walk through that
  // quad. Remove dead ends before searching the much smaller cyclic core.
  const dead=[],done=new Uint8Array(count/2)
  for(let f=0;f<count;f++)if(!choices[f])dead.push(f>>1)
  for(const q of dead){
    if(done[q])continue
    done[q]=1
    for(let i=q*6;i<q*6+6;i++){
      const j=opposite[i]
      if(j<0)continue
      opposite[j]=-1
      const g=Math.floor(j/3)
      if(!--choices[g])dead.push(g>>1)
    }
  }
  const trail=[],path=new Uint8Array(count/2),seen=new Uint32Array(count)
  const delta=new Int8Array(n),touched=[]
  function acceptable(){
    // Restoring old diagonals adds quad edges. Removing the shared edges
    // between new partners subtracts them. Keep poles within valence 3–6.
    touched.length=0
    for(const i of trail){
      const f=Math.floor(i/6),k=f*4+diagonal[f]
      const a=quads[k],b=quads[k+2],c=t[i],d=t[next(i)]
      delta[a]++;delta[b]++;delta[c]--;delta[d]--
      touched.push(a,b,c,d)
    }
    const ok=touched.every(v=>!delta[v]||degree[v]+delta[v]>=3&&degree[v]+delta[v]<=6)
    for(const v of touched){
      if(ok)degree[v]+=delta[v]
      delta[v]=0
    }
    return ok
  }
  let steps=0
  function visit(f,start){
    if(done[f>>1]||path[f>>1]||seen[f]===start+1||trail.length>128||++steps>1024)return false
    seen[f]=start+1
    path[f>>1]=1
    let ok=false
    for(let i=f*3;i<f*3+3;i++){
      const j=opposite[i]
      if(j<0)continue
      const g=Math.floor(j/3)^1
      trail.push(i)
      ok=g===start?acceptable():visit(g,start)
      if(ok)break
      trail.pop()
    }
    path[f>>1]=0
    return ok
  }
  for(let f=0;f<count;f++){
    if(done[f>>1])continue
    steps=0
    if(!visit(f,f))continue
    for(const i of trail){
      const j=opposite[i],q=Math.floor(i/6)
      done[q]=1
      const ring=[next(i),prev(i),i,prev(j)]
      quads.set(ring.map(k=>t[k]),4*q)
      diagonal[q]=0
      let k=6*q
      for(const c of [next(i),prev(i),i,next(i),i,prev(j)]){
        triangles[k]=t[c]
        indices[k++]=m[c]
      }
    }
    trail.length=0
  }
}
