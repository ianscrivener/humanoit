// Both pages can become the editor without navigating. Pin wizard and MCP
// imports in the document module map without running their side effects.
// Leave unrelated studios and language packs lazy.
export function editorPreload(){
  return {
    name:'humanoit-editor-preload',apply:'build',
    transformIndexHtml(html,{bundle}){
      if(!bundle)return
      const files=new Set()
      function include(item){
        if(item?.type!=='chunk'||item.isEntry||files.has(item.fileName))return
        files.add(item.fileName)
        for(const dependency of item.imports)include(bundle[dependency])
      }
      for(const item of Object.values(bundle)){
        if(item.type==='chunk'&&Object.keys(item.modules).some(id=>/\/src\/(automation|wizard)\//.test(id)))include(item)
      }
      const children=[...files].filter(file=>file.startsWith('assets/')&&!html.includes('href="/'+file+'"'))
        .map(file=>({tag:'link',attrs:{rel:'modulepreload',crossorigin:true,fetchpriority:'low',href:'/'+file}}))
      return [{tag:'template',attrs:{id:'editor-preload'},injectTo:'body',children}]
    }
  }
}
