export function bodyControl(body,measure,{metric=false}={}){
  return body.controls.find(c=>c.measure===measure&&(!metric||c.metric))
}

export function bodyFrameScore(body,model){
  const frame=bodyControl(body,'frame')
  const value=frame&&model.values?.[frame.id]
  return Number.isFinite(value)?value*(frame.frameScale??1):0
}
