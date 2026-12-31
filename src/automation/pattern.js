import {TackError} from '../clothing/pattern-tacks.js'
import {checkWardrobeSize} from '../clothing/wardrobe-size.js'
import {addGarment,createWardrobe,createGarment,editRegion,fabrics,setBaseCoverage,setFabric,syncRegions} from '../clothing/wardrobe.js'
import {meshPattern} from '../clothing/pattern-mesh.js'
import {edgeLength,normalizePattern,panelSpacing,seamIntervals} from '../clothing/pattern.js'
import {panelBounds} from '../clothing/draft-tools.js'
import {pleatGrid} from '../clothing/pattern-pleats.js'
import {CommandError} from './errors.js'

class MeshLimit extends CommandError {}
const limits=Object.freeze({lattice:24000,edges:6000,stitches:4000,pins:1024,work:24e6,vertices:16000})

// Count candidates before expanding any marks or triangulating. The lattice
// tests only its own boundaries and pins. Charge both sides for their shared
// seam samples, but count each pair once against the garment stitch budget.
export function patternBudget(p,seamSamples){
  const grid=p.pleats&&p.kind==='skirt'&&p.panels.every(panel=>panel.points.length===6)?pleatGrid(p):null
  const byId=new Map()
  const panels=p.panels.map(panel=>{
    const spacing=panelSpacing(p,panel)
    const {w,h}=panelBounds(panel)
    const lattice=grid?(grid.cols+1)*(2*grid.rows+1):
      (1+Math.ceil(w/spacing))*Math.ceil(h/(spacing*Math.sqrt(.75)))
    const edges=grid?2*grid.cols+4*grid.rows:
      panel.points.reduce((n,_,i)=>n+Math.ceil(edgeLength(panel,i)/spacing),0)
    const stats={id:panel.id,spacing,lattice,edges,stitches:0,pins:0,work:0}
    byId.set(panel.id,{panel,stats})
    return stats
  })
  for(const pin of p.pins)byId.get(pin.panel).stats.pins++
  // Interior tack endpoints use the same insertion search as point pins.
  for(const b of p.buttons??[])byId.get(b.panel).stats.pins++
  for(const {a,b} of p.tacks??[]){
    byId.get(a.panel).stats.pins++
    byId.get(b.panel).stats.pins++
  }
  let stitches=0
  const gridSteps=s=>{
    const n=s.edge===0||s.edge===3?grid.cols:grid.rows
    return Math.abs(Math.round((s.end??1)*n)-Math.round((s.start??0)*n))
  }
  for(const seam of p.seams){
    const a=byId.get(seam.a.panel),b=byId.get(seam.b.panel)
    const n=1+(grid?Math.max(1,gridSteps(seam.a),gridSteps(seam.b)):seamIntervals(p,seam,a.panel,b.panel))
    seamSamples?.push(n)
    a.stats.stitches+=n
    b.stats.stitches+=n
    stitches+=n
  }
  const budget={panels,limits,lattice:0,edges:0,stitches,pins:0,work:0}
  if(grid)budget.sharedRows=2*grid.rows+1
  for(const info of panels){
    const {lattice,edges,pins,stitches}=info
    info.work=grid?lattice*(pins+1):(lattice+pins)*(edges+stitches+pins)
    budget.lattice+=lattice
    budget.edges+=edges
    budget.pins+=pins
    budget.work+=info.work
  }
  return budget
}

export function checkPattern(item,includeMesh=false){
  const p=item.pattern
  if(!p)return
  const seamSamples=includeMesh?[]:undefined
  const meshBudget=patternBudget(p,seamSamples)
  function dense(key,n){
    const panels=meshBudget.panels
    const largest=panels.reduce((a,b)=>a[key]>=b[key]?a:b)
    const help=key==='pins'?'Reduce point pins or tack endpoints.':key==='stitches'?'Reduce sewn spans or increase spacing.':
      'Increase spacing on the largest panel or simplify its outline.'
    throw new MeshLimit('Pattern too dense. '+key+' '+n+' exceeds '+limits[key]+
      '. Largest contributor is panel '+(panels.indexOf(largest)+1)+' at '+largest.spacing+' mm. '+help)
  }
  for(const key of ['lattice','edges','stitches','pins','work'])
    if(meshBudget[key]>limits[key])dense(key,meshBudget[key])
  let mesh
  try{mesh=meshPattern(p,{item})}
  catch(error){
    if(error.message?.startsWith('Pattern too dense'))throw new MeshLimit(error.message)
    if(error instanceof TackError)throw new CommandError(error.message)
    throw new CommandError('Could not mesh the pattern. Check seam spans, panel outlines and spacing.')
  }
  const vertices=mesh.positions.length/3,triangles=mesh.indices.length/3
  for(const info of meshBudget.panels)info.vertices=0
  for(const index of mesh.panelIds)meshBudget.panels[index].vertices++
  if(vertices>limits.vertices)dense('vertices',vertices)
  if(!triangles||!mesh.positions.every(Number.isFinite)||!mesh.rest.every(Number.isFinite))
    throw new CommandError('Invalid pattern surface. Check panel arrangement and dimensions.')
  return {vertices,triangles,meshBudget,...(includeMesh?{mesh,seamSamples}:{})}
}

// Budget-aware refinement at drafting time. Rebuild the requested panels
// and their shared seam samples only. Probe the real triangulation because
// the lattice estimate alone cannot predict the vertex count of a curve.
// Never move the cut, coarsen a neighbor or change density during playback.
function refinePanels(staged,{panels,spacing,maxVertices=limits.vertices}){
  const p=staged.pattern,chosen=new Set(panels)
  const selected=p.panels.filter(panel=>chosen.has(panel.id))
  if(selected.length!==panels.length)throw new CommandError('Choose distinct panel IDs from the current pattern.')
  const initial=selected.map(panel=>panelSpacing(p,panel))
  if(initial.every(mm=>mm<=spacing))throw new CommandError('The chosen panels already meet the requested distance.')
  // Try the requested distance first, then a bounded search between the
  // current sampling and target. Seams, pins and pleat grids count too.
  function probe(step){
    const replacements=new Map()
    for(const [i,panel] of selected.entries()){
      if(initial[i]<=spacing)continue
      const distance=step===64?spacing:initial[i]-(initial[i]-spacing)*step/64
      replacements.set(panel,{...panel,spacing:distance})
    }
    const pattern={...p,panels:p.panels.map(panel=>replacements.get(panel)??panel)}
    try{
      const stats=checkPattern({...staged,pattern})
      if(stats.vertices<=maxVertices)return {pattern,stats}
    }catch(error){
      if(!(error instanceof MeshLimit))throw error
    }
  }
  let result=probe(64)
  if(!result){
    let low=0,high=64
    while(high-low>1){
      const step=(low+high)>>1,candidate=probe(step)
      if(candidate){low=step;result=candidate}
      else high=step
    }
    if(!result)throw new CommandError('No refinement fits the mesh budget. Reduce the selected area or raise maxVertices.')
  }
  staged.pattern=result.pattern
  return result.stats
}

// Normalize and validate in isolation. Never publish part of a seam edit
// or share a material object between the staged and live garments.
function block(item,kind){
  if(item){
    if(!item.pattern)throw new CommandError('Choose a sewn pattern layer, not a fitted garment.')
    if(kind&&kind!==item.type)throw new CommandError('Changing the block kind requires a new layer.')
    return item
  }
  if(!kind)throw new CommandError('Choose a sewing block by kind or supply an existing layer id.')
  return createGarment(kind)
}

export function readPattern(item,args,version){
  if(item&&args.kind)throw new CommandError('Specify a layer id or a new block kind, not both.')
  const {pattern,name,regions,baseCoverage='none'}=block(item,args.kind)
  return {version,id:item?.id,name,pattern,baseCoverage,meshBudget:patternBudget(pattern),fabrics:Object.keys(fabrics),
    regions:Object.entries(regions).map(([region,r])=>({region,fabric:r.fabric,color:r.material.color}))}
}

function draft(pattern){
  if(pattern.kind!=='skirt'&&(pattern.pleats||pattern.block))
    throw new CommandError('Knife pleats require a skirt block.')
  if(pattern.pleats&&pattern.panels.some(panel=>panel.points.length!==6))
    throw new CommandError('Use six points per pleated skirt panel or remove pleats.')
  try{
    return normalizePattern({pins:[],seams:[],...pattern},pattern.kind,true)
  }catch(error){
    // validatePattern only emits static diagnostics such as a crossing outline.
    throw new CommandError(error.message)
  }
}

export function preparePattern(wardrobe,item,args){
  const kind=args.kind??args.pattern?.kind
  if(kind&&args.pattern&&args.pattern.kind!==kind)throw new CommandError('Pattern and block kind must match.')
  if(item&&!args.refine&&!args.pattern&&!args.name&&!args.fabric&&!args.color&&!args.regions?.length&&!args.baseCoverage)
    throw new CommandError('Supply the replacement pattern, a name, base coverage or fabric changes.')
  const next=block(item,kind)
  const staged=item?{...next,regions:structuredClone(next.regions)}:next
  if(args.name)staged.name=args.name
  if(args.baseCoverage!==undefined)setBaseCoverage(staged,args.baseCoverage)
  if(args.pattern){
    staged.pattern=draft(args.pattern)
    syncRegions(staged)
    if(!Object.hasOwn(staged.regions,staged.region))staged.region='whole'
  }
  const apply=(region,{fabric,color})=>{
    if(fabric)setFabric(staged,region,fabric)
    if(color)editRegion(staged,region,'material','color',color)
  }
  apply('whole',args)
  const seen=new Set()
  for(const entry of args.regions??[]){
    const {region}=entry
    if(!Object.hasOwn(staged.regions,region)||seen.has(region)||!entry.fabric&&!entry.color)
      throw new CommandError('Specify one color or fabric change per existing region.')
    if(region==='whole'&&(args.fabric||args.color||seen.size))
      throw new CommandError('Put the whole fabric and color first, before panel changes.')
    seen.add(region)
    apply(region,entry)
  }
  const refined=args.refine&&refinePanels(staged,args.refine)
  const proposal=wardrobe?{...wardrobe,items:[...wardrobe.items]}:createWardrobe()
  if(item)proposal.items[proposal.items.indexOf(item)]=staged
  else addGarment(proposal,staged.type,staged)
  try{checkWardrobeSize(proposal)}
  catch{throw new CommandError('Reduce garment textures or layers to fit the wardrobe budget.')}
  return {staged,proposal,...(refined??checkPattern(staged))}
}
