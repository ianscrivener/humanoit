// Each selector has an independent layout in neutral space. Changing a broad
// pigment field never changes a pore location or the fine pigment sample.
export const broadPatterns=[
  {name:'Even',seed:3,spacing:12,pigment:.042,flush:.038},
  {name:'Rosy',seed:19,spacing:9,pigment:.045,flush:.112},
  {name:'Dappled',seed:37,spacing:6,pigment:.103,flush:.062},
  {name:'Sunlit',seed:71,spacing:17,pigment:.132,flush:.047}
]
export const finePatterns=[
  {name:'Soft grain',seed:11,spacing:1.15,pigment:.045,flush:.025},
  {name:'Pinpoint',seed:53,spacing:.54,pigment:.125,flush:.054},
  {name:'Marbled',seed:7,spacing:1.9,pigment:.084,flush:.08},
  {name:'Peppered',seed:29,spacing:.93,pigment:.14,flush:.026}
]
export const porePatterns=[
  {name:'Fine',offset:[.018,.008,.041],scale:.83,depth:.87},
  {name:'Natural',offset:[.029,.036,.001],scale:1,depth:1},
  {name:'Pronounced',offset:[.003,.025,.039],scale:1.21,depth:1.17},
  {name:'Open',offset:[.042,.021,.031],scale:1.53,depth:1.08}
]

// Ellipse centres and radii in the resting facial frame (millimetres).
// Positive x is the character's left. The compact support protects neighbours.
export const accents=[
  ['Forehead','Forehead',0,44,58,34],
  ['CheekL','Left cheek',42,-22,31,27],
  ['CheekR','Right cheek',-42,-22,31,27],
  ['Nose','Nose',0,-23,17,27],
  ['EyeL','Left under-eye',32,-4,22,10],
  ['EyeR','Right under-eye',-32,-4,22,10],
  ['Mouth','Around lips',0,-63,34,19],
  ['Chin','Chin',0,-85,28,16]
]
const choose=(id,label,patterns,initial,tip)=>[id,label,initial,tip,0,patterns.length-1,1,'',patterns.map(p=>p.name)]
export const identityGroups={
  'Skin identity':[
    choose('skinBroadPattern','Broad color',broadPatterns,1,'Large areas of uneven color under the fine detail.'),
    ['skinBroadStrength','Broad contrast',65,'Strength of wide pigment and flush changes.',0,200],
    choose('skinFinePattern','Fine color',finePatterns,0,'Replace fine pigment detail while keeping the pores and broad color.'),
    ['skinFineStrength','Fine contrast',85,'Strength of the small pigment variations.',0,200],
    choose('skinPorePattern','Pore pattern',porePatterns,1,'Choose an independent arrangement of pores and furrows.'),
    ['skinPoreStretch','Pore elongation',32,'Lengthen individual facial pores along the grain.'],
    ['skinPoreAngle','Grain angle',28,'Direction of elongated facial pores relative to horizontal.',-90,90,1,'°']
  ],
  'Local accents':accents.flatMap(([key,region])=>[
    ['skinLocal'+key+'Tone',region+' depth',0,'Lighten or deepen this area.',-100],
    ['skinLocal'+key+'Flush',region+' flush',0,'Adjust local redness independently of pigmentation.',-100],
    ['skinLocal'+key+'Sheen',region+' sheen',0,'Adjust local oil and highlight width.',-100]
  ]),
  'Freckle color & coverage':[
    ['skinSpeckHue','Freckle hue',24,'Hue of the facial freckles.',0,360,1,'°'],
    ['skinSpeckSaturation','Freckle saturation',64,'Chroma of the freckles, from neutral to deeply colored.'],
    ['skinSpeckNose','Across nose',100,'Pigment across the bridge and tip of the nose.'],
    ['skinSpeckCheek','Across cheeks',85,'Pigment on the cheekbones.'],
    ['skinSpeckOuter','Outer face',8,'Pigment on the forehead, temples and jaw.'],
    ['skinSpeckSeed','Freckle pattern',0,'Redistribute facial freckles without changing their color.',0,99,1,'']
  ]
}
