export function reflectionStatusLabel(status){
  if(!status||!['pending','failed'].includes(status.state))return ''
  const width=status.width>=1024&&status.width%1024===0?status.width/1024+'K':status.width+' px'
  return status.state==='failed'?'Could not generate reflections · Studio lighting active. Toggle environmental lighting to retry.':
    'Generating reflection maps… ('+width+' lighting) · Studio preview'
}
