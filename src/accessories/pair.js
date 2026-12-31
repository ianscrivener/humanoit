// Both the inspector and edit path must select exactly the same peer.
export function pairedAccessory(row,rows){
  if(row.side!=='left'&&row.side!=='right')return
  const other=row.side==='left'?'right':'left'
  const suffix='_'+row.side[0]
  const id=row.id.endsWith(suffix)?row.id.slice(0,-1)+other[0]:row.id.replace(row.side,other)
  if(id===row.id)return
  return rows.find(r=>r.id===id&&r.side===other&&r.kind===row.kind)
}
