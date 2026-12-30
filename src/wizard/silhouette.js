// Measure only. The compositor always draws the original, unmasked pixels.
function median(values){
  return values.sort((a,b)=>a-b)[Math.floor(values.length/2)]
}

// Sample both margins independently. Follow gradual studio lighting changes,
// freezing the previous estimate where an arm or shoulder enters a margin.
function foreground({width:w,height:h,data}){
  const mask=new Uint8Array(w*h)
  function margin(x,y){
    const samples=[]
    for(let i=1;i<=7;i++)samples.push(4*(y*w+(x?w-1-i:i)))
    return [0,1,2,3].map(c=>median(samples.map(p=>data[p+c])))
  }
  function background(x){
    const rows=Array.from({length:Math.ceil(h*.12)},(_,y)=>margin(x,y))
    return [0,1,2,3].map(c=>median(rows.map(row=>row[c])))
  }
  const edges=[background(0),background(1)]
  for(let y=0;y<h;y++){
    for(let i=0;i<2;i++){
      const sample=margin(i,y)
      if(sample.every((v,c)=>Math.abs(v-edges[i][c])<=16))edges[i]=sample
    }
    // Follow smooth radial gradients from either margin to the first
    // contrast boundary. Only bridge the occluded part of the backdrop.
    function follow(start,direction,edge){
      const color=edge.slice()
      let x=start
      for(;x>=0&&x<w;x+=direction){
        const j=4*(y*w+x)
        if(Math.abs(data[j+3]-color[3])>12||Math.abs(data[j]-color[0])>12||
          Math.abs(data[j+1]-color[1])>12||Math.abs(data[j+2]-color[2])>12)break
        // Slow tracking keeps antialiased subject boundaries distinct.
        for(let c=0;c<4;c++)color[c]+=.25*(data[j+c]-color[c])
      }
      return {x,color}
    }
    const {x:start,color:left}=follow(0,1,edges[0])
    if(start===w)continue
    const {x:end,color:right}=follow(w-1,-1,edges[1])
    if(end<start)continue
    const step=right.map((v,c)=>(v-left[c])/Math.max(1,end-start))
    for(let i=start;i<=end;i++){
      const x=i-start
      const p=y*w+i,j=p*4
      const alpha=data[j+3]
      if(alpha<48)continue
      const r=data[j]-left[0]-step[0]*x,g=data[j+1]-left[1]-step[1]*x,b=data[j+2]-left[2]-step[2]*x
      const high=Math.max(r,g,b),low=Math.min(r,g,b)
      if(alpha-left[3]-step[3]*x>32||high>20||high-low>18||low< -20)mask[p]=1
    }
  }
  return mask
}

function largest(mask,w){
  const queue=new Int32Array(mask.length)
  let best=[],second=0
  function add(p){
    if(mask[p]){
      mask[p]=0
      queue[count++]=p
    }
  }
  let count
  for(let start=0;start<mask.length;start++){
    if(!mask[start])continue
    count=0
    add(start)
    for(let i=0;i<count;i++){
      const p=queue[i]
      if(p%w)add(p-1)
      if(p%w<w-1)add(p+1)
      add(p-w)
      add(p+w)
    }
    if(count>best.length){
      second=best.length
      best=queue.slice(0,count)
    }else second=Math.max(second,count)
  }
  if(best.length<mask.length*.02)throw Error('No clear silhouette.')
  if(second>best.length*.35)throw Error('Multiple large silhouettes.')
  return best
}

export function silhouetteMarks(pixels,portrait,manual,view,inspect){
  const {width:w,height:h}=pixels
  if(Math.min(w,h)<48)throw Error('Image is too small.')
  const component=largest(foreground(pixels),w)
  const left=new Int32Array(h).fill(w),right=new Int32Array(h)
  let top=h,end=0
  for(const p of component){
    const x=p%w,y=Math.floor(p/w)
    top=Math.min(y,top)
    end=Math.max(y+1,end)
    left[y]=Math.min(x,left[y])
    right[y]=Math.max(x+1,right[y])
  }
  if(!top)throw Error('The silhouette touches the top or bottom edge.')
  // Manual landmarks replace inferred anchors, never the content check.
  if(portrait&&manual)return manual
  const width=y=>right[y]-left[y]
  if(!portrait){
    // A dense contact shadow sometimes survives the contrast filter.
    // Trim a thin, abruptly wider base only when it also spans the legs.
    const depth=Math.ceil((end-top)*.065)
    const legs=width(end-depth-1)
    for(let y=end-depth;y<end;y++){
      if(width(y)>Math.max(legs*1.8,(end-top)*.28)){
        // The shadow can start behind the feet. Follow the same shoe
        // colors down through the overlap before dropping the base.
        const {data}=pixels
        const before=y-1
        for(;y<end;y++){
          let matches=0
          for(let x=left[before];x<right[before];x++){
            const a=(before*w+x)*4,b=(y*w+x)*4
            if(Math.abs(data[a]-data[b])<12&&Math.abs(data[a+1]-data[b+1])<12&&
              Math.abs(data[a+2]-data[b+2])<12&&data[b+3]>48)matches++
          }
          if(matches<width(before)*.15)break
        }
        end=y
        break
      }
    }
    if(end===h)throw Error('The feet touch the bottom edge.')
  }else{
    // Use the first sustained taper into the neck. Ignore shoulders even
    // when they fill the lower edge. An isolated portrait needs no trimming.
    let peak=0,shoulders=0
    const run=Math.max(2,Math.round(h*.015))
    for(let y=top;y<=end-run;y++){
      const span=width(y)
      // A groom can hide the neck. Detect shoulders spreading out below it.
      if(!shoulders&&y-top>h*.45&&span>1.18*width(y-run*3)&&span>peak*.98)shoulders=y-run*3
      peak=Math.max(peak,span)
      if(y-top<h*.26)continue
      // Raised T arms leave both sides of the frame. The torso narrowing
      // under them is not a neck. Stop where the shoulders spread instead.
      // Hair cropped by the frame widens gradually and is still refused.
      if(span===w&&y+run*3<end&&width(y+run*3)===w){
        if(!shoulders&&span>1.18*width(y-run*3))shoulders=y-run*3
        if(shoulders){
          end=shoulders
          break
        }
      }
      if(span<peak*.72&&width(y+run-1)<peak*.72){
        end=y
        break
      }
    }
    if(end===h&&shoulders)end=shoulders
    if(end===h)throw Error('Could not distinguish the head from the shoulders.')
  }
  const height=end-top
  if(height<h*(portrait ? .25 : .45))throw Error('The visible subject is too small.')
  const centers=[],widths=[]
  for(let y=top;y<end;y++){
    if(left[y]===0||right[y]===w)throw Error('The silhouette touches a side edge.')
    const t=(y-top)/height
    if(t>.25&&t<.65){
      centers.push((left[y]+right[y])/2)
      widths.push(width(y))
    }
  }
  const aspect=median(widths)/height
  if(portrait?aspect<.35||aspect>1.8:aspect<.06||aspect>.85)
    throw Error('Unexpected subject proportions.')
  const center=median(centers)
  if(!portrait&&view){
    // Fitting sheets prescribe a horizontal T. Look for sustained reach on
    // both sides high on the body. Leave generous room for stylized builds.
    let reach=0
    for(let y=top+Math.floor(.07*height);y<top+.4*height;y++){
      if(Math.min(center-left[y],right[y]-center)>.28*height)reach++
    }
    const spread=reach>=Math.max(2,height*.01)
    if(view==='front'&&!spread)throw Error('Expected arms extended in a front T-pose.')
    if(view==='side'&&spread)throw Error('Expected a left profile. Check the view order.')
  }
  inspect?.({component,w,top,end,center,left,right})
  return [center/w,top/h,end/h]
}
