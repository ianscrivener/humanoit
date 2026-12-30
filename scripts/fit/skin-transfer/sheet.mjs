// One labelled sheet, never a UV texture or a project attachment.
export function sheet(lab,{states,report,weights}){
  const canvas=document.createElement('canvas')
  canvas.width=1480;canvas.height=1230
  const g=canvas.getContext('2d')
  const label=(text,x,y,size=18,color='#dbdfdf',bold=false)=>{
    g.fillStyle=color;g.font=(bold?'600 ':'')+size+'px system-ui';g.fillText(text,x,y)
  }
  g.fillStyle='#181d22';g.fillRect(0,0,canvas.width,canvas.height)
  label('Skin color evidence',35,52,34,'white',true)
  label('Observation only   /   unresolved '+(report.unresolved.join(', ')||'none')+'   /   brightness fixed to native pigment',35,86,19,'#f4bf71')
  const colors=[[0,0,0],[68,69,76],[76,155,159],[203,203,194],[158,104,203],[113,202,155],[244,106,129],[251,176,81]]
  const rgb=c=>'rgb('+c.join(',')+')'
  const legend=['','Excluded','Single view','Weak','Conflict','Compatible','Higher R/G','Lower B/G']
  for(let k=1;k<colors.length;k++){
    const x=35+(k-1)*200
    g.fillStyle=rgb(colors[k]);g.fillRect(x,115,15,15)
    label(legend[k],x+25,129)
  }
  for(const [k,key] of ['front','left'].entries()){
    const view=lab[key],x=35+720*k,{width:w,height:h}=view
    const image=document.createElement('canvas');image.width=w;image.height=h
    const ctx=image.getContext('2d'),data=ctx.createImageData(w,h)
    for(let i=0,j=0;i<w*h;i++,j+=4){
      const level=18+.37*view.render[j+1],state=states[key][i]
      const weight=state<2?0:Math.sqrt(weights[key][i])*(state===2?.75:.99)
      for(let c=0;c<3;c++)data.data[j+c]=(1-weight)*level+weight*colors[state][c]
      data.data[j+3]=255
    }
    ctx.putImageData(data,0,0)
    g.drawImage(image,w*.125,h*.12,w*.75,h*.69,x,157,690,690*h*.69/(w*.75))
    label(k?'LEFT PROFILE':'FRONT',x+14,190,17,'white',true)
    const columns=['Source','Rendered','Pigment','Estimated']
    const start=917
    for(let j=0;j<4;j++)label(columns[j],x+181+j*119,start,16,'#bcc5c8')
    const regions=report[key].regions
    for(const [i,name] of ['forehead','glabella','nose','left cheek','right cheek'].entries()){
      const row=regions[name],y=start+35+i*41
      label(name,x,y,18,'white')
      const keys=['source','lit','nativePigment','chromaAtNativeLuminance']
      if(!row?.nativePigment){label('insufficient support',x+182,y,16,'#9aa5ae');continue}
      for(const [j,field] of keys.entries()){
        g.fillStyle=rgb(row[field]);g.fillRect(x+181+j*119,y-20,106,26)
      }
      label(String(row.pixels),x+660,y,14)
    }
  }
  label('Each swatch shows a regional median. Estimated color uses reference ratios at fixed native luminance.',35,1158,18)
  const score=report.validation
  label(score.pairedCells+' paired 3 mm patches. '+(score.generalizes?'Both views improve on held-out color.':'Held-out evidence is insufficient for a transferable color correction.'),35,1195,18,'#f4bf71')
  return canvas.toDataURL('image/png').split(',')[1]
}
