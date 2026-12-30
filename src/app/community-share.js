import {communityFile,communityKinds,communityRepository} from '../content/community.js'
import {download} from './download.js'
import {pref,setPref} from './preferences.js'
import {attr,button,div,h,info,span} from './ui.js'
import './community-share.css'

// Prepare one reviewable file. Humanoit has no GitHub access: the contributor
// pastes the file on GitHub and proposes it from their own account.
export function sharePreset(ctx,kind,{name,data,thumb}){
  const spec=communityKinds[kind]
  const {main,close}=ctx.modal('Share with the community',{cls:'community-share'})
  const field=(label,value,limit,placeholder='')=>{
    const input=attr(h('input'),{type:'text',maxlength:limit,placeholder})
    input.value=value
    main.append(h('label','stack',span('',label),input))
    return input
  }
  const title=field(spec.label+' name',name,64)
  const author=field('Author','',64,'Your name or GitHub username')
  author.value=pref('communityAuthor','')
  const about=field('Description','',160,'Optional')
  const issue=attr(info(''),{role:'alert'})
  function prepare(){
    issue.textContent=''
    try{
      const file=communityFile(kind,{name:title.value,author:author.value,description:about.value,data,thumb})
      setPref('communityAuthor',author.value.trim())
      return file
    }catch(error){issue.textContent=error.message}
  }
  const save=button('Download file',()=>{
    const file=prepare()
    if(file)download(file.text,file.path.split('/').at(-1),'application/json')
  },'Download','secondary')
  const open=button('Copy and open GitHub',async()=>{
    const file=prepare()
    if(!file)return
    try{await navigator.clipboard.writeText(file.text)}
    catch{issue.textContent='Could not copy the preset. Download the file and paste its contents on GitHub.'}
    window.open(communityRepository+'/new/dev?filename='+encodeURIComponent(file.path),'_blank','noopener')
  },'ExternalLink','primary')
  const guide=attr(h('a','','Contribution guide'),{href:communityRepository+'/blob/dev/community/README.md',target:'_blank',rel:'noopener'})
  main.append(
    info('Share only your own work. Accepted presets are public under the MIT license, credited to the name above.'),
    ...kind==='characters'?[info('The file includes the current thumbnail.')]:[],
    info('On GitHub, paste the copied preset into the new file, choose Commit changes and open a pull request.'),
    guide,issue,div('modal-bottom',button('Cancel',close,'','secondary'),save,open))
  title.select()
}
