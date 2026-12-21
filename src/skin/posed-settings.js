// These are square, frontal skin charts. Keep them separate from both
// migrated body UV tiles and the retired CM / WM attachments.
export const posedActions=['raise','frown','squint','smile','sneer','purse','open','combined']
export const posedChannels=['Color','Normal','Mask']
export const poseKey=id=>'posed'+id[0].toUpperCase()+id.slice(1)
export const posedSlots=posedActions.flatMap(id=>posedChannels.map(c=>poseKey(id)+c))

export const posedDefaults={posedMaps:false}
for(const action of posedActions){
  const key=poseKey(action)
  for(const option of ['Enabled','ColorDelta','NormalDelta','DirectX','MaskInverted']){
    posedDefaults[key+option]=option==='Enabled'
  }
  posedDefaults[key+'Strength']=100
}
export function normalizePosed(look={}){
  const values={}
  for(const [key,initial] of Object.entries(posedDefaults)){
    const v=look[key]
    values[key]=typeof initial==='boolean'
      ?typeof v==='boolean'?v:initial
      :Number.isFinite(v)?Math.max(0,Math.min(100,v)):initial
  }
  return values
}

export function validatePoseCharts(items){
  for(const action of posedActions){
    const key=poseKey(action)
    let size
    for(const channel of posedChannels){
      const image=items[key+channel]
      if(!image)continue
      const {width,height}=image
      if(!Number.isInteger(width)||width!==height||width<32||width>1024)
        throw Error('Use a square expression map from 32 to 1024 pixels.')
      if(size&&width!==size)throw Error('Use matching sizes for the color, normal and mask of one expression.')
      size=width
    }
  }
}
