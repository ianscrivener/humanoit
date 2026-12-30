// Canonical records use fixed ZIP timestamps. Pins validate old project
// attachments and on-demand private imports independently of the source.
export const rotationKey='face-rotation-v1'
export const schemaPins={
  'body-schema':[58726,'2c34d5ad73a9d3ca19d4a73c7915aafcaa044bf6d62169abb5bdb7a71a05b24b'],
  'face-schema':[9410,'14720782fa2e7975916afb7f6a869b223481b76a050f87c1c32efc5c66306805'],
  [rotationKey]:[3408,'68d371284e2d51edb85851cfe258fa09f24cbcdeb7da21457522d2c386223b83']
}
export const importPins={
  [rotationKey]:schemaPins[rotationKey],
  'layout-combined':[857083,'57fad563ba72d730f18db8d16b1da217b03e58f375aef306a03ce484de6f5649'],
  'layout-body':[548102,'3fe5cd8e5a3e2ba1d140237d52a18d30fda8d7e2a06cbc5bbb0c8271d617b0e4'],
  'layout-head':[371295,'c71a45753daadbcf3290cf788c852fa60bb27139f12b06ee53d966324fceb7d2'],
  'layout-teeth':[72051,'6ba14ccacc3ff05c6af73c1c7349fbf7997baf9faa1293f2b4b45e9301e43dc5'],
  'layout-eyeLeft':[12080,'5b4d0e6ea95d99159bb53cd6eb5174c6e7e5d0e7f637a8145c0c4b48138cddbc'],
  'layout-eyeRight':[12081,'7265ae8ceda4e900d6c8749a85cccc4bd45a55051b1eded171c676b2de8d4d96']
}
export const importPrefix='/character/import/v1/'
