// Project-only templates have no built-in mesh or catalog asset.
export function templateOptions(type){
  if(type!=='projectProp'&&type!=='projectShoes'&&type!=='projectGarment')return {}
  return {geometry:{version:1,...(type==='projectProp'&&{anchor:'head'}),
    parts:[{region:'piece',positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,2]}]}}
}
