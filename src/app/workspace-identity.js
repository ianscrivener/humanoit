const selection='humanoit.workspace'
const tabStorage=()=>globalThis.sessionStorage

// Browser tabs share localStorage. Keep a workspace in this tab's session so
// a fresh editor window cannot adopt another tab's project after startup.
export function readTabWorkspace(state,storage,opener=globalThis.opener){
  try{
    // A new window can inherit the opener's sessionStorage. Its own
    // history entry still takes precedence when reloading a saved project.
    const hasWorkspace=state&&Object.hasOwn(state,'workspace')
    if(opener&&!hasWorkspace)return null
    const value=hasWorkspace?state.workspace:JSON.parse((storage??tabStorage()).getItem(selection))
    return value&&typeof value==='object'&&!Array.isArray(value)?value:null
  }catch{return null}
}

export function tabSavedProject(workspace,records){
  return workspace?.id?records.find(row=>row.id===workspace.id):null
}

export function rememberTabWorkspace(value,storage){
  try{
    const store=storage??tabStorage()
    if(value)store.setItem(selection,JSON.stringify(value))
    else store.removeItem(selection)
  }catch{}
}

// A remembered file is addressed by both its name and the selected folder ID.
// Only an explicit URL may resolve a file name in the current folder without
// that saved folder identity. The exception: the local server has one Projects
// folder without an ID, so its records carry none.
export function workspaceFileTarget(workspace,folderId,{allowCurrentFolder=false,source}={}){
  if(typeof workspace?.file!=='string'||!workspace.file)return null
  if(typeof workspace.folderId==='string'&&workspace.folderId){
    if(workspace.folderId!==folderId)return null
    return {file:workspace.file,folderId:workspace.folderId}
  }
  if(allowCurrentFolder||source==='local')
    return {file:workspace.file,folderId}
  return null
}
