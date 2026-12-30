// Naming choices for the reduced game skeleton. Keep this list free of
// Three.js so the export menu and MCP schemas can read it cheaply.
export const boneNames={
  plain:{label:'Mixamo · mixamorigHips',profile:'mixamo'},
  mixamo:{label:'Mixamo · mixamorig:Hips',profile:'mixamoColon'},
  godot:{label:'Godot Humanoid · Hips',profile:'godot'},
  ue5:{label:'UE5 Mannequin · "pelvis"',profile:'ue5'}
}
export const boneNameIds=Object.keys(boneNames)
