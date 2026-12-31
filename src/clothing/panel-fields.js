import {imageMap} from './image-map.js'
import {stockingDetail} from './stocking-pack.js'
import {presetRegions} from './atelier.js'
import {setPleats} from './pleated-skirt.js'
import {draftShirt} from './dress-shirt.js'
import {shirtFits,shirtRanges} from './shirt-settings.js'
import {draftTrousers,trouserFits,trouserRanges} from './trousers.js'
import {normalizePattern,validateGathers} from './pattern.js'
// Bind against the active document at each read. A save replaces the checkpoint
// while this inspector stays mounted. Imported items may have no checkpoint.
import {attr,button,div,h,info,pressed,readFile,row,section,select,slider,span,toggle,tool} from '../app/ui.js'
import {checkTextureRoleEdit,defaultRegion,editRegion,maxBandHeight,maxIndentation,setBaseCoverage,syncRegions} from './wardrobe.js'
import {checkWardrobeSize} from './wardrobe-size.js'
import {materialControls,shaderOptions,stockingFoldSlot} from './shader-settings.js'
import {damageHold,damageRegions,surfaceFamily,templates} from './definitions.js'
import {canUpgradeSheerKnit,upgradeSheerKnit} from './stocking-material.js'
import {bandHeightFloor,isBandStack} from '../content/accessories.js'

const find=(state,id)=>state?.wardrobe?.items.find(item=>item.id===id)
const field=(key,label,min,max,step=1,unit='%',initial=0)=>({key,label,min,max,step,unit,default:initial})
const swatches=['#211f29','#494857','#384761','#406b63','#7f354a','#bd8d70','#ece3d8']


function texture(ctx,label,value,write,builtIn){
  const image=h('img','garment-map')
  image.alt=''
  // A stored map is only a hash here, so it gets a label instead of a picture.
  const stored=!!value&&value.startsWith('asset:')
  if(value&&!stored)image.src=value
  const tip=builtIn?'Use a custom normal map. Clear it to restore the built-in stocking pattern.':'PNG, JPEG or WebP · Preserved up to 4096 × 4096 px'
  const load=button(value?'Replace':builtIn?'Built-in':'Load map',async()=>{
    const file=await readFile('image/png,image/webp,image/jpeg')
    if(!file||!load.isConnected)return
    load.disabled=true
    try{
      const uri=await imageMap(file)
      if(load.isConnected)write(uri,'commit',true)
    }catch(e){ctx.notify(e.message||'Could not open this texture.',true)}
    finally{load.disabled=false}
  },value?'':'Upload','secondary small',tip)
  attr(load,{'aria-label':'Load '+label+' map'})
  if(value)load.prepend(stored?h('span','','Imported map'):image)
  return row(label,div('garment-actions',load,value&&tool('X','Clear '+label,()=>write('','commit',true))),'read-row')
}

function color(ctx,label,read,write){
  const input=attr(h('input'),{type:'color','aria-label':label+' color'})
  input.oninput=()=>write(input.value,'drag')
  input.onchange=()=>write(input.value,'end')
  const chips=swatches.map(hex=>{
    const chip=attr(button('',()=>write(hex),'','swatch',hex),{'aria-label':label+' '+hex})
    chip.style.backgroundColor=hex
    return chip
  })
  ctx.watch(()=>{
    const value=read()
    input.value=value
    chips.forEach((chip,i)=>pressed(chip,swatches[i]===value))
  })
  return div('color-row',span('line-label',label),div('swatches',chips,h('label','add-color',input)))
}

function number(ctx,description,read,write,options={}){
  const {step=1,key,label}=description
  const places=Math.max(0,Math.ceil(-Math.log10(step)))
  return slider(ctx,{...description,id:'garment-'+key},()=>read(ctx.s),write,{saved:read,places,aria:label,...options})
}

const physical=[
  field('weight','Weight',10,1200,1,'g/m²',180),
  field('warp','Warp stiffness',0,100,1,'%',85),
  field('weft','Weft stiffness',0,100,1,'%',75),
  field('shear','Shear stiffness',0,100,1,'%',35),
  field('bend','Bending',0,100,1,'%',25),
  field('damping','Damping',0,100,1,'%',28),
  field('friction','Friction',0,100,1,'%',45),
  field('thickness','Collision thickness',.1,15,.1,'mm',2),
  {key:'selfCollision',type:'boolean',label:'Self collision',default:true}
]
const contact=[
  field('width','Band width',4,80,.5,'mm',25),
  field('ratio','Rest length',40,150,1,'%',88),
  field('stiffness','Stiffness',0,200,1,'%',60),
  field('bulge','Edge bulge',0,100,1,'%',35),
  field('grip','Grip',0,100,1,'%',68),
  field('recovery','Recovery time',0,1000,5,'ms',160)
]

export function garmentFields(ctx,item,key,active){
  const ui=ctx.clothing,region=item.regions[key],id=item.id
  const edit=(fn,phase='commit',panel=false)=>ctx.edit(s=>{
    const target=find(s,id)
    if(!target)return
    fn(target,s)
    // Hidden layers skip the scene's mesh validation. Throw within the same
    // edit so the editor rolls back invalid spacing and knife-pleat changes.
    if(target.pattern&&(!target.visible||s.look.clothing===false))validateGathers(target.pattern)
  },phase,{panel})
  const finish=(target,s,change)=>{
    checkTextureRoleEdit(s.wardrobe,target,change)
    change(target)
  }
  const preset=presetRegions(item)
  const initial=Object.fromEntries(Object.keys(item.regions).map(k=>[k,preset?.[k]??defaultRegion(item,k)]))
  const fields=(group,list)=>list.map(d=>{
    if(d.key==='pearlPullEdgeWidth'&&item.type==='stocking'&&region.material.shader==='hosiery')
      d={...d,unit:'',label:'Pull edge width'}
    const read=(s,k=key)=>find(s,id)?.regions[k]?.[group]?.[d.key]??initial[k][group]?.[d.key]??d.default
    if(item.type==='ribbon'&&key==='band'&&group==='fit'&&d.key==='height')
      return number(ctx,d,read,(value,phase)=>ui.ribbonHeight(id,value,phase))
    const write=(v,phase,panel)=>edit((target,s)=>{
      const change=i=>editRegion(i,key,group,d.key,v)
      if(d.key==='opacity'||d.key==='opacityCutout')finish(target,s,change)
      else change(target)
      if(d.type==='texture')checkWardrobeSize(s.wardrobe)
    },phase,panel)
    switch(d.type){
      case 'color':return color(ctx,d.label,()=>read(ctx.s),write)
      case 'texture':return texture(ctx,d.label,read(ctx.s),write,stockingDetail&&(
        d.key==='wrinkleMap'&&stockingFoldSlot(item.type,key,region.material.shader)||
        d.key==='weaveNormalMap'&&item.type==='stocking'&&key!=='band'&&region.material.shader==='hosiery'))
      case 'boolean':return div('read-row',toggle(d.label,read(ctx.s),write))
      default:{
        // A whole-garment edit can touch several panels whose checkpoint
        // values differ. Undo that field without flattening local settings.
        const all=key==='whole'&&(group==='material'||group==='physical'||group==='damage')
        if(!all)return number(ctx,d,read,write)
        const regions=group==='damage'?damageRegions(item):Object.keys(item.regions)
        const keys=regions.filter(k=>Object.hasOwn(item.regions[k][group],d.key))
        return number(ctx,d,read,write,{
          saved:s=>keys.map(k=>read(s,k)),
          restore:base=>edit((target,s)=>{
            const change=i=>{for(const k of keys)editRegion(i,k,group,d.key,read(base,k))}
            if(d.key==='opacity')finish(target,s,change)
            else change(target)
          })
        })
      }
    }
  })
  const group=(name,content,open=true)=>section(ctx,name,content,open,null,'garment.'+active)
  if(surfaceFamily(item)==='jewelry'){
    if(active==='Material')return [group('Metal',fields('material',[
      {key:'color',type:'color',label:'Tint'},field('roughness','Roughness',0,1,.01,''),
      field('metalness','Metalness',0,1,.01,'')
    ]))]
    const fit=[field('height',item.digit?'Along digit':'Ankle height',bandHeightFloor(item.digit),100,.1),
      field('scale',item.digit?'Band width':'Cuff height',40,150),
      field('thickness','Metal thickness',.5,4,.05,'mm'),
      field('roundness','Roundness',0,100),
      field('clearance','Clearance',0,5,.01,'mm')]
    if(isBandStack(item.accessory.design))fit.push(field('bandShadow','Band shadow',0,100))
    if(item.digit)fit.push(field('inclination','Band tilt',-15,15,.5,'°'))
    if(!item.digit||item.accessory.design.paths.length)fit.push(field('turn','Rotation',-180,180,1,'°'))
    return [group('Placement',fields('fit',fit))]
  }
  const contents=[]
  function studioBase(){
    if(key==='whole')contents.push(group('Studio base',[
      row('Replaces',select('Replace Studio base',[
        ['none','Neither'],['top','Top'],['bottom','Bottom'],['both','Both']
      ],item.baseCoverage??'none',v=>edit(target=>setBaseCoverage(target,v),'commit',true)),'read-row'),
      info('While visible, this garment hides the selected part of the Studio one-piece. Check openings from all sides.')
    ]))
  }
  if(active==='Material'){
    const shader=region.material.shader
    contents.push(div('garment-shader',row('Shader',select('Garment shader',shaderOptions,shader,
      v=>edit((target,s)=>finish(target,s,i=>editRegion(i,key,'material','shader',v)),'commit',true)),'read-row')))
    if(canUpgradeSheerKnit(item))contents.push(div('garment-shader',
      button('Upgrade knit response',()=>edit(upgradeSheerKnit,'commit',true),'RefreshCw','secondary small',
        'Apply stretch thinning to all sheer knit regions on this garment. Undo to restore the original appearance.')))
    for(const part of materialControls(shader,region.material.knitVersion)){
      contents.push(group(part.group,fields('material',part.fields),['Surface','Weave','Textile finish'].includes(part.group)))
    }
  }else if(active==='Contact'){
    const on=region.contact.enabled
    const enabled=toggle('Press into skin',on,value=>edit(target=>editRegion(target,key,'contact','enabled',value),'commit',true))
    contents.push(group('Elastic',[enabled,...fields('contact',contact.slice(0,3))]))
    if(on)contents.push(group('Skin response',[
      ...fields('contact',[field('depth','Max indentation',0,maxIndentation(item.type,key),.1,'mm',2.5)]),
      ...fields('contact',contact.slice(3).filter(d=>!item.pattern&&item.type!=='suntunic'||!['grip','recovery'].includes(d.key))),
      info(item.type==='skirt'||item.type==='suntunic'?'The waist follows the body. A rest length below 100% adds pressure.':
        item.pattern?'Pin an edge in Pattern, then enable Elastic edge in Fit. Shorten its rest length below 100% to press against the body.':
          'Lift a section of the band to see the skin recover beneath it.')
    ]))
  }else if(active==='Damage'){
    const on=region.damage.enabled
    const enabled=toggle('Allow runs',on,value=>edit(target=>editRegion(target,key,'damage','enabled',value),'commit',true))
    const staged=item.damageProfile==='staged'
    const profile=select('Damage profile',[['classic','Classic'],['staged','Staged']],staged?'staged':'classic',
      value=>edit(target=>{target.damageProfile=value},'commit',true))
    contents.push(group('Knit strength',[
      row('Garment profile',profile,'read-row'),
      enabled,
      ...(!stockingDetail?[info('Basic tears only. Install Stocking detail in Settings → Packages for patterned tears, weave and folds.')]:[]),
      ...(on?fields('damage',[field('threshold','Break at length',101,500,1,'%',190),
        staged?damageHold:field('rate','Damage rate',.1,50,.1,'/s',4)]):[]),
      info(!on?'Existing tears remain visible and can still be repaired.':
        staged?'Pull beyond the stretch limit and hold. Release partway for a run, or keep holding to open the knit.':
          'Pull past the break length to build damage. 100% is the original length.')
    ]))
  }else if(item.type==='sunveil'||item.type==='suntunic'){
    if(key==='whole')contents.push(group('Cut',fields('fit',[
      field('length',item.type==='sunveil'?'Train length':'Tunic length',75,125),
      field('ease','Flare',-20,30)])))
    if(key==='veil')contents.push(group('Wrap',fields('fit',[
      field('height','Veil height',0,100),
      {key:'longWrap',label:'Long scarf (4.4 × 0.9 m)',type:'boolean',default:false}
    ])))
    if(key==='whole'){
      const controls=item.type==='sunveil'?physical:physical.filter(d=>!['friction','selfCollision'].includes(d.key))
      contents.push(group('Drape',fields('physical',controls)))
    }
  }else if(item.type==='projectGarment'){
    contents.push(info(item.geometry.skin?'This garment moves by its own bone weights. Edit its cut in the original mesh.':
      'This garment follows the fitted body surface. Edit its cut in the original mesh.'))
    studioBase()
  }else if(['projectProp','projectShoes'].includes(item.type)&&key==='whole'){
    const rigid=item.geometry.rigid
    contents.push(group('Shape',[
      toggle('Preserve source shape',!!rigid,value=>edit(target=>{
        const geometry={...target.geometry}
        if(value)geometry.rigid={offset:[0,0,0],rotation:[0,0,0]}
        else delete geometry.rigid
        target.geometry=geometry
      },'commit',true)),
      ...fields('fit',[field('scale','Scale',rigid?20:85,rigid?220:115),...(!rigid?(item.type==='projectShoes'?[field('ease','Ease',-5,16),field('length','Length',85,115)]:[field('turn','Rotation',-180,180,1,'°')]):[])]),
      ...(rigid?[info('Pull and pin are disabled. Body clearance is sampled at vertices, edge midpoints and triangle centres. Check between samples and adjust placement if needed.'),
        ...['offset','rotation'].flatMap(kind=>['X','Y','Z'].map((axis,i)=>number(ctx,
          field('rigid-'+kind+axis,kind+' '+axis,kind==='offset'?-100:-180,kind==='offset'?100:180,1,kind==='offset'?'mm':'°'),
          s=>find(s,id)?.geometry?.rigid?.[kind][i]??0,(v,phase)=>edit(target=>{
            target.geometry={...target.geometry,rigid:{...target.geometry.rigid,[kind]:target.geometry.rigid[kind].map((x,j)=>j===i?v:x)}}
          },phase)) ))]:[])
    ]))
  }else if(templates[item.type]?.slot){
    const dimensions={
      ease:item.type==='cargo'?['Ease',-8,36]:['Ease',-5,16],height:[item.type==='knitCrew'?'Front tuck':'Height',0,100],
      length:item.type==='cargo'?['Length',62,108]:['Length',85,115],scale:['Scale',85,115],tilt:['Tilt',-18,18,1,'°'],
      clearance:['Clearance',0,5,.1,'mm'],offset:['Offset',0,item.type==='lockChain'?50:14,.5,'mm'],
      thickness:['Thickness',.5,4,.05,'mm'],roundness:['Pleat depth',0,100],
      turn:['Rotation',-180,180,1,'°'],stretch:['Stretch',80,120]
    }
    const list=Object.keys(region.fit).map(k=>k==='fine'
      ?{key:k,label:'Fine double strand',type:'boolean',default:false}
      :field(k,...dimensions[k]))
    if(list.length)contents.push(group(region.name,fields('fit',list)))
    if(templates[item.type].fitted&&['whole','body','sleeves'].includes(key)){
      contents.push(group('Fabric properties',[
        ...fields('physical',physical),
        info('NeDO settles the garment after a change. Bake the drape to keep it in this project.')
      ],key==='body'))
    }
  }else if(item.type==='sandTop'||item.type==='sandShorts'){
    const top=item.type==='sandTop'
    const dimensions={
      whole:[field('ease','Ease',-4,18),field('offset','Clearance',3,14,.5,'mm',3),
        field('length',top?'Bodice length':'Leg length',top?80:92,top?115:130,1,'%',100)],
      sleeves:[field('ease','Sleeve ease',-5,25),field('length','Sleeve length',75,103,1,'%',100)],
      cuffs:[field('length','Cuff length',50,150,1,'%',100)],
      waistband:[field('height','Rise',0,100,1,'%',50)]
    }
    if(dimensions[key])contents.push(group(region.name,fields('fit',dimensions[key])))
  }else if(item.type==='jacket'||item.type==='sweater'){
    const dimensions={
      whole:[field('ease','Ease',-5,30),field('offset','Clearance',1,22,.5,'mm',5),field('length','Bodice length',80,115,1,'%',100)],
      sleeves:[field('ease','Sleeve ease',-5,30),field('length','Sleeve length',70,110,1,'%',100)],
      cuffs:[field('length','Cuff length',50,150,1,'%',100)],
      neckline:[field('tilt','Shoulder drop',-2,18,1,'°',12),field('height','Fold width',55,100,1,'%',100)],
      collar:[field('height','Stand height',30,100,1,'%',100)],
      bow:[field('scale','Neck bow size',40,155,1,'%',100)],
      backTie:[field('scale','Back tie size',40,155,1,'%',100)]
    }
    if(dimensions[key])contents.push(group(region.name,fields('fit',dimensions[key])))
    if(['whole','bodice','sleeves'].includes(key))contents.push(group('Fabric properties',[
      ...fields('physical',physical),info('Bake the drape to apply changes. The bodice and sleeves support separate settings.')
    ],key==='bodice'))
  }else if(item.pattern){
    const selection=ui.draftSelection
    const panelId=key==='whole'?selection?.panel:key
    const panel=target=>target?.pattern?.panels.find(p=>p.id===panelId)
    const source=panel(item)
    const edge=selection&&selection.panel===panelId?selection.edge:null
    const position=(accessor,d,factor=1)=>number(ctx,d,s=>(accessor(find(s,id))?.[d.key]??d.default/factor)*factor,
      (v,phase)=>edit(target=>{accessor(target)[d.key]=v/factor},phase))
    if(source&&source.points[edge]){
      const line=target=>panel(target)?.points[edge]
      const elastic=target=>line(target)?.elastic
      const enabled=elastic(item)?.enabled
      const on=toggle('Elastic edge',enabled,value=>edit(target=>{
        line(target).elastic={ratio:.95,strength:.7,...elastic(target),enabled:value}
      },'commit',true))
      contents.push(group('Edge '+(edge+1),[on,...(enabled?[
        position(elastic,field('ratio','Rest length',10,200,1,'%',95),100),
        position(elastic,field('strength','Strength',0,100,1,'%',70),100)
      ]:[])]))
    }
    if(source)contents.push(group('Arrange · '+source.name,[
      position(panel,field('offsetX','Across',-1000,1000,1,'mm')),
      position(panel,field('offsetY','Lift',-1000,1000,1,'mm')),
      position(panel,field('offsetZ','Forward',-1000,1000,1,'mm')),
      position(panel,field('rotation','Rotation',-180,180,1,'°'))
    ]))
    // Both blocks redraft from the wearer and keep each panel's placement.
    const cut=item.pattern.trousers?{kind:'trousers',title:'Trouser cut',draft:draftTrousers,fits:trouserFits,ranges:trouserRanges,
      labels:{waistHeight:'Waist height',thighEase:'Thigh ease',kneeEase:'Knee ease',hem:'Hem circumference',
        length:'Length adjustment',break:'Front break',press:'Pressed crease',pleat:'Front pleat',shoe:'Shoe clearance'},
      note:'Ease adds room around each leg. Knee ease uses the widest measurement from knee to calf. Rebake to save the new drape.'
    }:item.pattern.shirt?{kind:'shirt',title:'Shirt cut',draft:draftShirt,fits:shirtFits,ranges:shirtRanges,
      labels:{chestEase:'Chest ease',waistEase:'Waist ease',sleeveEase:'Sleeve ease',length:'Length adjustment',
        sleeveLength:'Sleeve length',collarEase:'Collar ease',collarPoint:'Collar point',cuffEase:'Cuff ease'},
      note:'Ease adds room around the whole chest, waist, upper arm, neck or wrist. Rebake to save the new drape.'
    }:null
    if(key==='whole'&&cut){
      const recut=(patch,phase='commit')=>edit(target=>{
        const old=target.pattern
        const pattern=cut.draft(ctx.runtime.root,ctx.model,{...old[cut.kind],...patch})
        pattern.spacing=old.spacing
        for(const panel of pattern.panels){
          const prev=old.panels.find(p=>p.id===panel.id)
          for(const key of ['spacing','grain','offsetX','offsetY','offsetZ','rotation']){
            if(prev?.[key]!=null)panel[key]=prev[key]
          }
        }
        target.pattern=normalizePattern(pattern,'custom',true)
        syncRegions(target)
      },phase)
      const adjust=Object.entries(cut.labels).map(([idKey,label])=>{
        const [min,max,v]=cut.ranges[idKey]
        const read=s=>find(s,id)?.pattern?.[cut.kind]?.[idKey]??v
        return number(ctx,field(idKey,label,min,max,1,idKey==='press'?'%':'mm',v),read,
          (value,phase)=>recut({[idKey]:value},phase))
      })
      contents.push(group(cut.title,[
        info('Changing the cut replaces manual pattern edits. Duplicate first to keep them.'),
        div('garment-actions',Object.entries(cut.fits).map(([name,patch])=>
          button(name,()=>recut(patch),'','secondary small'))),
        ...adjust,info(cut.note)
      ]))
    }else if(key==='whole')contents.push(group('Garment size',fields('fit',[
      {key:'autoSize',label:'Resize to body',type:'boolean',default:item.type!=='custom'},
      field('ease','Ease',-50,100),field('length','Length',25,250,1,'%',100),
      field('offset','Clearance',0,50,.1,'mm',3)
    ])))
    studioBase()
    if(item.type==='skirt'&&key==='whole'){
      const folds=target=>target?.pattern?.pleats
      const eligible=item.pattern.panels.every(p=>p.points.length===6)
      contents.push(group('Pleats',[
        toggle('Knife pleats',!!folds(item),v=>edit(target=>setPleats(target,v),'commit',true)),
        ...(!eligible?[info('Knife pleats need the six-point skirt block. The edited outline uses a plain drape.')]:
          folds(item)?[
            position(folds,field('count','Folds',8,32,2,'',16)),
            position(folds,field('depth','Depth',3,45,1,'mm',28)),
            position(folds,field('press','Crease strength',0,100,1,'%',85)),
            position(folds,field('stitch','Stitch down',0,250,5,'mm',105)),
            position(folds,field('hem','Turned hem',0,60,1,'mm',22)),
            info('Stitch down holds the folds together from the waist. The turned hem adds weight and stiffness at the bottom. Set either to zero to remove it.')
          ]:[])
      ]))
    }
    const distance=s=>panel(find(s,id))?.spacing
    const setDistance=(v,phase='commit')=>edit(target=>{
      if(v==null)delete panel(target).spacing
      else panel(target).spacing=v
    },phase,v==null||source.spacing==null)
    contents.push(group('Simulation',[
      position(target=>target?.pattern,field('spacing','Particle distance',5,100,1,'mm',item.type==='dress'?34:30)),
      ...(source?[
        toggle('Custom panel distance',source.spacing!=null,value=>setDistance(value?find(ctx.s,id).pattern.spacing:undefined)),
        ...(source.spacing!=null?[number(ctx,field('panelSpacing','Panel distance',5,100,.1,'mm',item.pattern.spacing),
          s=>distance(s)??find(s,id)?.pattern?.spacing??item.pattern.spacing,setDistance,
          {saved:distance,restore:base=>setDistance(distance(base))})]:[])
      ]:[]),
      info(item.pattern.pleats&&item.pattern.panels.every(p=>p.points.length===6)
        ?'Knife pleats share rows across panels. The finest required rows apply to the whole skirt.'
        :'Smaller distances add detail and increase simulation time. Both sides of a seam use the higher stitch count.')
    ]))
    contents.push(group('Fabric properties',[
      ...fields('physical',physical.filter(f=>!['selfCollision','friction'].includes(f.key))),
      info('NeDO uses fixed friction and self-contact. Bake the drape to update the fit.')
    ],false))
  }else{
    if(key==='band'&&item.type==='stocking'&&item.side==='both'){
      const high=!!region.fit.highTop
      contents.push(group('Coverage',[toggle('Waist-high tights',high,value=>edit(target=>{
        target.regions.band.fit.highTop=value
      },'commit',true)),...(high?[info('The knit continues under the skirt. The two thigh bands are hidden.')]:[])]))
    }
    if(key==='band'&&!(item.side==='both'&&region.fit.highTop))contents.push(group('Band position',fields('fit',[
      field('height','Height',0,maxBandHeight(item.type),.1,'%',item.type==='stocking'?54:72),
      field('tilt','Tilt',-18,18,.1,'°')
    ])))
    if(key==='bow')contents.push(group('Bow position',fields('fit',[
      {key:'fan',label:'Fan bow',type:'boolean',default:false},
      field('scale','Size',20,220,1,'%',100),field('turn','Around leg',-180,180,1,'°')
    ])))
    if(key==='whole')contents.push(group('Fit to body',fields('fit',[
      field('offset','Clearance',.25,5,.05,'mm',initial.whole.fit.offset),field('stretch','Stretch',25,200,1,'%',100)
    ])))
  }
  return contents
}
