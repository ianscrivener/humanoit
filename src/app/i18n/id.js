import catalog from './id.json' with {type:'json'}
import {translate} from './engine.js'

// Indonesian. The head noun comes first ("Body settings" is "Pengaturan
// tubuh"), so the word order rules are templates rather than affix tables.
const verbs={
  Pin:'Sematkan',Release:'Lepaskan',Reset:'Atur ulang',Increase:'Tambah',Decrease:'Kurangi',
  Add:'Tambahkan',Hide:'Sembunyikan',Show:'Tampilkan',Edit:'Edit',Adjust:'Sesuaikan',
  Remove:'Hapus',Select:'Pilih',Save:'Simpan',Focus:'Fokuskan',Mirror:'Cerminkan',Clear:'Hapus',
  joint:'Sendi',Match:'Cocokkan',Mark:'Tandai',Balance:'Seimbangkan',From:'Dari'
}
// These stay translated even when the rest is a value or a name.
const loose=new Set(['Match','Mark','Balance','From'])
const heads={
  'mid-shaft width':'Lebar tengah ruas','identity presets':'Preset identitas','animation type':'Jenis animasi',
  'outline length':'Panjang garis luar','target percent':'Persentase target','motion guides':'Garis pandu gerakan',
  'pad lightness':'Kecerahan bantalan','joint relief':'Relief sendi','beam angle':'Sudut sorot',
  'soft edge':'Tepi lembut','hex color':'Warna hex',adjustments:'Penyesuaian',adjustment:'Penyesuaian',
  silhouette:'Siluet',animation:'Animasi',influence:'Pengaruh',landmarks:'Titik acuan',lightness:'Kecerahan',
  reference:'Referensi','sequence…':'Sekuens','textures…':'Tekstur',sequence:'Sekuens',spotlight:'Lampu sorot',
  variation:'Variasi',contours:'Kontur',controls:'Kontrol',defaults:'Default',distance:'Jarak',
  identity:'Identitas',settings:'Pengaturan',skinfold:'Lipatan kulit',command:'Perintah',options:'Opsi',
  outfits:'Setelan',outline:'Garis luar',overlay:'Hamparan',percent:'Persentase',physics:'Fisika',
  presets:'Preset',preset:'Preset',profile:'Profil',strands:'Helai',camera:'Kamera',finish:'Hasil akhir',
  guides:'Garis pandu',guide:'Garis pandu',polish:'Kuteks',warmth:'Kehangatan',group:'Grup',tools:'Alat',
  value:'Nilai',color:'Warna',curve:'Kurva',field:'Bidang',copy:'Salinan',foot:'Kaki',load:'Beban',
  mesh:'Mesh',side:'Sisi',view:'Tampilan',fit:'Pemasangan',lid:'Kelopak',map:'Peta',tip:'Ujung'
}
const tails={applied:'diterapkan',recovered:'dipulihkan',rejected:'ditolak',mirror:'cermin'}
const units={
  'mm average movement':'mm gerakan rata-rata','reserved points':'titik cadangan','hair triangles':'segitiga rambut',
  iterations:'iterasi',structures:'struktur',variables:'variabel',samples:'sampel',sliders:'penggeser',
  landmarks:'titik acuan',points:'titik',point:'titik',pts:'titik',triangles:'segitiga',textures:'tekstur',
  contours:'kontur',edges:'tepi','fps face':'fps wajah','fps live':'fps langsung',locks:'untaian',
  surfaces:'permukaan',bounces:'pantulan',keys:'kunci',matches:'kecocokan',outfits:'setelan',presets:'preset',
  regions:'area',seconds:'detik',strands:'helai',targets:'target',active:'aktif',actual:'aktual',
  guides:'garis pandu',guide:'garis pandu',passes:'putaran',pinned:'disematkan',joins:'sambungan',
  steps:'langkah',auto:'otomatis',adjustments:'penyesuaian',controls:'kontrol'
}
const progress=['Added','Applied','Applying','Baking','Blended','Checking','Detecting','Encoding',
  'Exported','Fitting','Generated','Generating','Importing','Loaded','Loading',
  'Opened','Preparing','Reading','Reducing','Resetting','Settled','Testing','Trimmed']
const any=table=>Object.keys(table).join('|')
// Joined labels and shortcut suffixes are left for the engine to split first.
const whole='(?!.* \\([^()]+\\)$)'
const headPattern=new RegExp(`^${whole}([^·]+) (${any(heads)})$`)
const sidePattern=new RegExp(`^(Left|Right) ${whole}([^·]+)$`)
const names=/^(?:Humanoit|MetaHuman|Unreal|Tripo|Creator|Companion|Footsie|Python|Projects)\b/

// Labels are often lowercased before they are joined, so try both forms.
function known(label){
  if(Object.hasOwn(catalog,label))return catalog[label]
  const upper=label[0].toUpperCase()+label.slice(1)
  if(Object.hasOwn(catalog,upper))return catalog[upper]
  const text=translate(label)
  return text===label?null:text
}
// Sentence case inside a phrase. Names and acronyms keep their capitals.
function inner(text){return /^\p{Lu}[^\p{Lu}]+$/u.test(text)&&!names.test(text)?text[0].toLowerCase()+text.slice(1):text}
function headed(key,exact){
  const [,base,head]=key.match(headPattern)??[]
  if(!head||exact&&!Object.hasOwn(catalog,base))return null
  const label=known(base)
  return label===null?null:heads[head]+' '+inner(label)+(head.endsWith('…')?'…':'')
}
function sided(key){
  const [,side,base]=key.match(sidePattern)??[]
  const label=side?known(base):null
  return label===null?null:label[0].toUpperCase()+label.slice(1)+(side==='Left'?' kiri':' kanan')
}
// "Focus distance value" is the value of a known label, not a verb phrase.
function action(key,verb,rest){
  const value=key.startsWith(verb+' '+rest.split(' ')[0]+' ')&&headed(key,true)
  if(value)return value
  const label=known(rest)
  if(label!==null)return verbs[verb]+' '+inner(label)
  return headed(key)??(loose.has(verb)?verbs[verb]+' '+rest:key)
}

export default {
  id:'id',
  label:'Bahasa Indonesia',
  catalog,
  rules:{
    // Rendered text that can hold a project or file name, which must not be translated on a second pass.
    guard:new RegExp(`^(?:Ekspor|Simpan perubahan pada|Tanpa judul|Dari|Cocokkan|Tandai|Seimbangkan|${progress.map(verb=>catalog[verb]).join('|')}) `),
    joiner:' · ',
    // Prefixes that stay translated even when the rest is a value or a name.
    glued:{
      'Untitled ':'Tanpa judul ','Breast ':'Payudara ','Glute ':'Bokong ','Eyelash ':'Bulu mata ','Step ':'Langkah '
    },
    qualifiers:['Proportions','Brows','Brow muscles','Eye shape','Nose','Cheeks','Mouth','Jaw and chin','Ears'],
    templates:[
      // The catalog has "Lock" as the action, not as a lock of hair.
      [/^Lock group$/,'Grup untaian'],
      [/^Save changes to “(.+)” before continuing\?$/,'Simpan perubahan pada “$1” sebelum melanjutkan?'],
      [/^Frame (\d+) \/ (\d+)$/,'Frame $1 dari $2'],
      [/^Export (.+)$/,'Ekspor $1'],
      [/^Peak stretch　(.+)$/,'Regangan puncak　$1'],
      [/^Contact　(.+)$/,'Kontak　$1'],
      [/^Sole samples (.+) · Finger contacts (\d+)$/,'Sampel telapak kaki $1 · Kontak jari $2'],
      [/^With sculpt ([-.\d]+ .+)$/,'Dengan pahatan $1'],
      [/^([.\d]+) MB installer \+ up to (\d+) MB of editor files after approval$/,'Penginstal $1 MB + hingga $2 MB file editor setelah persetujuan'],
      [/^([.\d]+) MB installer · keeps existing packages$/,'Penginstal $1 MB · mempertahankan paket yang ada'],
      [/^(Restore|Reset) (.+) to starting point$/,(match,verb,base)=>{
        const label=known(base)
        return label===null?match:(verb==='Reset'?'Atur ulang ':'Kembalikan ')+inner(label)+' ke titik awal'
      }],
      [/^Find saved (.+) preset$/,(match,base)=>{
        const label=known(base)
        return label===null?match:'Cari preset '+inner(label)+' yang tersimpan'
      }],
      [new RegExp(`^([-+.,\\d]+) (${any(units)})$`),(match,count,unit)=>count+' '+units[unit]],
      // Progress and result messages keep the rest as written: it can be a file name.
      [new RegExp(`^(${progress.join('|')}) ${whole}([^·]+)$`),
        (key,verb,rest)=>headed(key,true)??catalog[verb]+' '+(headed(rest)===null?rest:inner(headed(rest)))],
      [new RegExp(`^(${any(verbs)}) ${whole}([^·]+)$`),action],
      [headPattern,key=>headed(key)??sided(key)??key],
      [new RegExp(`^${whole}([^·]+) (${any(tails)})$`),(match,base,tail)=>{
        const label=known(base)
        return label===null?match:label+' '+tails[tail]
      }],
      [sidePattern,key=>sided(key)??key]
    ]
  }
}
