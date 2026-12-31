import {projectArchiveLimit,problem} from '../project-file.js'
import {hairstyleBytes,validHairstyle} from '../hairstyles.js'
import {companion} from './companion.js'

export const projectsRoute='/api/humanoit/projects'
export const companionFolder='Companion Projects'

// The same store interface as a browser folder. Companion owns the path and
// serves one flat folder, only when HUMANOIT_PROJECTS is set on that computer.
export function companionProjects(id,request=(path,options)=>companion.request('projects',path,options)){
  async function send(query='',{bytes,version,signal,path=projectsRoute}={}){
    const headers={'X-Humanoit':'projects'}
    if(bytes)headers['Content-Type']='application/octet-stream'
    if(version)headers['X-Project-Version']=version
    const response=await request(path+query,{method:bytes?'POST':'GET',headers,body:bytes,signal})
    if(response.ok)return response
    const message=(await response.json().catch(()=>null))?.error
    throw problem(response.status,message||'Companion could not access its Projects folder.')
  }
  const named=file=>'?file='+encodeURIComponent(file)
  return {
    id,folder:companionFolder+'/',
    async authorize(){},
    async list(){return (await (await send()).json()).projects},
    async read(file){
      const response=await send(named(file))
      const version=response.headers.get('X-Project-Version')
      if(!version)throw Error('Companion did not return a project version.')
      const updated=Number(response.headers.get('X-Project-Updated'))||undefined
      return {bytes:new Uint8Array(await response.arrayBuffer()),version,updated}
    },
    async readMesh(file){return new File([await (await send(named(file)+'&mesh=1')).blob()],file)},
    async saveGlb(file,bytes,signal){return (await send(named(file),{bytes,signal})).json()},
    async save(file,bytes,version,signal){
      if(bytes.byteLength>projectArchiveLimit)throw problem(413,'The project exceeds its supported size.')
      return (await send(named(file),{bytes,version,signal})).json()
    },
    async listHairstyles(){
      const {hairstyles}=await (await send('',{path:projectsRoute+'/hairstyles'})).json()
      return hairstyles.map(row=>({...row,folderId:id}))
    },
    async readHairstyle({file,version},thumbnail){
      if(!validHairstyle(file)||!version)throw Error('Choose a hairstyle from the Projects folder.')
      const response=await send(named(file)+(thumbnail?'&thumbnail=1':''),{path:projectsRoute+'/hairstyles',version})
      return hairstyleBytes(new Uint8Array(await response.arrayBuffer()),thumbnail)
    }
  }
}
