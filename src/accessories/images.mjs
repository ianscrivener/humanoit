// Canvas export can round RGB values on translucent pixels. Retain the
// embedded source bytes in the host's existing GLB repack pass. No new
// texture slots, resampling, URIs, changes to body maps or new GLB writer.
export function preserveAccessoryImages(items) {
  const parts=new Map()
  for(const item of items)for(const p of item.parts)parts.set(item.id+'\0'+p.name,p.material)
  return (json,contents)=>{
    const used=new Map()
    for(const node of json.nodes){
      const info=node.extras?.accessory
      if(!info||node.mesh==null)continue
      const src=parts.get(info.id+'\0'+info.name)
      if(!src)throw Error('Missing accessory material for '+info.id)
      const primitives=json.meshes[node.mesh].primitives
      if(primitives.length!==1)throw Error('Unexpected accessory primitive layout')
      const mat=json.materials[primitives[0].material]
      for(const [key,texture] of [['map',mat.pbrMetallicRoughness?.baseColorTexture],['normalMap',mat.normalTexture]]){
        const url=src[key]
        if(!url)continue
        const mime=url.slice(5,url.indexOf(';'))
        if(mime==='image/webp')continue // Keep the core PNG fallback for WebP.
        if(mime!=='image/png'&&mime!=='image/jpeg')throw Error('Unsupported accessory image')
        const image=json.images?.[json.textures?.[texture?.index]?.source]
        const slot=image?.bufferView
        if(!Number.isInteger(slot)||!contents[slot])throw Error('Missing exported accessory texture')
        if(used.has(slot)){
          if(used.get(slot)!==url)throw Error('Different images share one accessory texture slot')
          continue
        }
        const raw=atob(url.slice(url.indexOf(',')+1))
        const bytes=new Uint8Array(raw.length)
        for(let i=0;i<bytes.length;i++)bytes[i]=raw.charCodeAt(i)
        contents[slot]=bytes
        json.bufferViews[slot].byteLength=bytes.length
        image.mimeType=mime
        used.set(slot,url)
      }
    }
  }
}
