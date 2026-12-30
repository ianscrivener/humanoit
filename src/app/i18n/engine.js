// Compose interface text from the active locale definition.
//
// A definition is {id, label, catalog, rules}. Only the catalog and the rules
// differ per language, so adding one means adding a definition file and a
// registry entry in locales.js. See zh-CN.js or de.js for a complete example.

let active={id:'en',catalog:{},rules:{}}

export function useLocale(definition){
  active=definition??{id:'en',catalog:{},rules:{}}
  return active
}
export function activeLocale(){return active}

// Only compose known UI labels. Unknown terms, model IDs and file names stay intact.
export function translate(text){
  if(typeof text!=='string'||!/[a-zA-Z]/.test(text))return text
  const key=text.trim()
  if(!key||key.length>600)return text
  const result=compose(key)
  return result===key?text:text.replace(key,()=>result)
}

// Fold text for search. Lowercase alone breaks Turkish: "İris" gains a combining
// dot and "Işık" turns into "işık", so neither matches what a person types.
export function searchable(text){
  return text.toLowerCase().replaceAll('\u0307','').replaceAll('ı','i')
}

// A composed label keeps no space between two Han characters: "拇趾" + " 亮度".
function tidy(text){return text.replace(/(\p{Script=Han}) (?=\p{Script=Han})/gu,'$1')}

function compose(key){
  const {catalog,rules}=active
  if(Object.hasOwn(catalog,key))return catalog[key]
  // Already localized text (a rendered value, a typed project name) must survive untouched.
  if(rules.guard?.test(key))return key
  for(const [pattern,replacement] of rules.templates??[])if(pattern.test(key))return key.replace(pattern,replacement)
  const joiner=rules.joiner??' · '
  if(key.includes(joiner))return key.split(joiner).map(part=>compose(part)).join(joiner)
  // Shortcut suffixes stay in place: "Save project (⌘S)".
  // Parenthetical notes with spaces stay part of the phrase.
  const hotkey=key.match(/^(.+) (\(\S+\))$/)
  if(hotkey)return compose(hotkey[1])+' '+hotkey[2]
  if(rules.restore){
    const match=key.match(rules.restore.pattern)
    if(match&&Object.hasOwn(catalog,match[1]))return rules.restore.render(catalog[match[1]])
  }
  for(const [suffix,end] of Object.entries(rules.suffixes??{})){
    if(!key.endsWith(suffix))continue
    const base=key.slice(0,-suffix.length)
    const label=compose(base)
    // Counts such as "480 guides" keep the number and still translate the unit.
    // Identity catalog entries such as Wind still count as translated.
    if(label!==base||Object.hasOwn(catalog,base)||base&&!/[a-zA-Z]/.test(base))return tidy(label+end)
  }
  for(const [prefix,start] of Object.entries(rules.prefixes??{})){
    if(!key.startsWith(prefix))continue
    const base=key.slice(prefix.length)
    const label=compose(base)
    if(label!==base||Object.hasOwn(catalog,base))return tidy(start+label)
  }
  // A prefix that stays translated even when the rest is a value or a name.
  for(const [prefix,start] of Object.entries(rules.glued??{})){
    if(key.startsWith(prefix)&&key.length>prefix.length)return tidy(start+key.slice(prefix.length))
  }
  for(const group of rules.qualifiers??[]){
    if(!key.startsWith(group+' '))continue
    const field=key.slice(group.length+1)
    if(Object.hasOwn(catalog,field)&&Object.hasOwn(catalog,group))return catalog[group]+joiner+catalog[field]
  }
  return key
}
