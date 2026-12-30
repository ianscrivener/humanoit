// Everything Companion installs or downloads lives under one data root:
// HUMANOIT_HOME when set, otherwise ~/Humanoit. Saved projects and provider
// keys belong to the user, not the installation. They keep their own locations
// whatever HUMANOIT_HOME says, so moving or removing Companion leaves them alone.
// Resolve every location here, never with homedir().
// scripts/cloth-bake/paths.sh, companion/install.mjs, the copied install
// command and the macOS launcher repeat the few rules they need because they
// run before this module is trusted.
import {existsSync} from 'node:fs'
import {homedir} from 'node:os'
import {join,posix,win32} from 'node:path'

// Installers change directory, so a relative root would scatter files. On
// Windows a path without a drive or share is relative to the current drive.
export function absoluteRoot(value,platform=process.platform){
  return platform==='win32'?/^(?:[A-Za-z]:[\\/]|[\\/]{2})/.test(value):value.startsWith('/')
}

export function humanoitPaths({env=process.env,home=homedir(),platform=process.platform,arch=process.arch,exists=existsSync}={}){
  const path=platform==='win32'?win32:posix
  if(env.HUMANOIT_HOME&&!absoluteRoot(env.HUMANOIT_HOME,platform))throw Error('HUMANOIT_HOME requires an absolute path.')
  if(env.HUMANOIT_PROJECTS&&!absoluteRoot(env.HUMANOIT_PROJECTS,platform))throw Error('HUMANOIT_PROJECTS requires an absolute path.')
  const root=path.resolve(env.HUMANOIT_HOME||path.join(home,'Humanoit'))
  const at=(...parts)=>path.join(root,...parts)
  // Earlier versions kept some state in per-platform folders. Keep using an
  // existing one until the new location exists, so no files have to move.
  // An explicit HUMANOIT_HOME is a self-contained root and never falls back.
  const appData=platform==='darwin'?path.join(home,'Library','Application Support','Humanoit'):
    platform==='win32'?path.join(env.LOCALAPPDATA||path.join(home,'AppData','Local'),'Humanoit'):null
  function prefer(current,old){
    if(env.HUMANOIT_HOME||!old)return current
    return !exists(current)&&exists(old)?old:current
  }
  const privateAssets=at('PrivateAssets')
  const state=path.join(privateAssets,'Companion')
  return {
    root,
    releases:at('Companion'),
    tools:at('Tools'),
    // The user's own files. Independent of HUMANOIT_HOME.
    projects:env.HUMANOIT_PROJECTS?path.resolve(env.HUMANOIT_PROJECTS):path.join(home,'Humanoit','Projects'),
    settings:appData||path.join(env.XDG_CONFIG_HOME||path.join(home,'.config'),'humanoit'),
    privateAssets,
    epic:env.HUMANOIT_EPIC_ROOT||path.join(privateAssets,'Epic'),
    // Developer pack used by the editor's dev server and package scripts.
    models:env.HUMANOIT_PACKAGES_ROOT||path.join(privateAssets,'Packages'),
    speech:path.join(privateAssets,'Speech'),
    motion:path.join(privateAssets,'Motion'),
    sourceModels:path.join(privateAssets,'Models'),
    connections:path.join(state,'connections.json'),
    hairJobs:prefer(path.join(state,'hair-jobs'),path.join(home,'.forma','hair-jobs')),
    safeHair:path.join(prefer(at('Runtimes','safe-hair'),appData&&path.join(appData,'safe-hair')),'v1-'+arch),
    cloth:path.resolve(env.FORMA_NEDO_HOME||prefer(at('Runtimes','cloth-bake'),
      platform==='win32'&&env.LOCALAPPDATA?path.join(env.LOCALAPPDATA,'Humanoit','cloth-bake'):
        path.join(home,'.local','share','ultrahuman','cloth-bake'))),
    python:at('Runtimes','python'),
    uvCache:at('Caches','uv'),
    warpCache:at('Caches','warp'),
    clothNative:prefer(at('Caches','cloth-native'),path.join(home,'.cache','forma','cloth')),
    logs:prefer(at('Logs'),platform==='darwin'?path.join(home,'Library','Logs','Humanoit'):null)
  }
}

// Companion's package store. Older installations and local extras are read-only
// mounts. Neither is needed to download character data.
export function companionPaths(home=homedir(),env=process.env){
  const {privateAssets}=humanoitPaths({home,env})
  const base=join(privateAssets,'Companion')
  const root=env.HUMANOIT_PACKAGES_ROOT||join(base,'Packages')
  // Explicit developer mounts are read only. Never replace a supplied pack.
  if(env.HUMANOIT_EPIC_ROOT)return {pack:env.HUMANOIT_EPIC_ROOT,root}
  return {pack:join(base,'Imported'),root,source:env.HUMANOIT_IMPORT_ROOT||join(privateAssets,'Epic')}
}

// The environment tools write their caches to, for processes Companion and
// its setup scripts start.
export function cacheEnv(paths=humanoitPaths()){
  return {HUMANOIT_HOME:paths.root,WARP_CACHE_PATH:paths.warpCache,HUMANOIT_CLOTH_CACHE:paths.clothNative}
}
