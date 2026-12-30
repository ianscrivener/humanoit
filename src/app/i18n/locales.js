// Every interface language lives here. To add one, copy zh-CN.js or de.js,
// translate its catalog and rules, then add an entry below with a matching id
// and the name shown in Settings. Nothing else in the app needs to change.

export const base='en'

export const locales=[
  {id:'en',label:'English',load:async()=>({id:'en',label:'English',catalog:{},rules:{}})},
  {id:'de',label:'Deutsch',load:()=>import('./de.js').then(module=>module.default)},
  {id:'zh-CN',label:'简体中文',load:()=>import('./zh-CN.js').then(module=>module.default)},
  {id:'tr',label:'Türkçe',load:()=>import('./tr.js').then(module=>module.default)},
  {id:'id',label:'Bahasa Indonesia',load:()=>import('./id.js').then(module=>module.default)}
]

export function findLocale(id){
  if(typeof id!=='string'||!id)return null
  return locales.find(locale=>locale.id.toLowerCase()===id.toLowerCase())??null
}

export async function loadLocale(id){
  const entry=findLocale(id)??findLocale(base)
  return entry.load()
}

// English is the source language and the default. A language is used only
// when someone picks it in Settings or opens a ?lang= link.
export function preferredLocale(...ids){
  for(const id of ids){
    const entry=findLocale(id)
    if(entry)return entry.id
  }
  return base
}
