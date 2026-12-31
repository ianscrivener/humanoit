import catalog from './vi.json' with {type:'json'}
import {translate} from './engine.js'

// Vietnamese. The head noun comes first ("Body settings" is "Cài đặt
// cơ thể"), so the word order rules are templates rather than affix tables.
const verbs={
  Pin:'Ghim',Apply:'Áp dụng',Close:'Đóng',Delete:'Xóa',Release:'Thả',Reset:'Đặt lại',Increase:'Tăng',Decrease:'Giảm',
  Add:'Thêm',Hide:'Ẩn',Show:'Hiện',Edit:'Sửa',Adjust:'Điều chỉnh',
  Remove:'Gỡ',Select:'Chọn',Save:'Lưu',Focus:'Lấy nét',Mirror:'Đối xứng gương',Clear:'Xóa',
  joint:'khớp',Match:'Khớp',Mark:'Đánh dấu',Balance:'Cân bằng',From:'Từ'
}
// These stay translated even when the rest is a value or a name.
const loose=new Set(['Match','Mark','Balance','From'])
const heads={
  'mid-shaft width':'Chiều rộng giữa thân','identity presets':'Preset danh tính','animation type':'Loại hoạt ảnh',
  'outline length':'Chiều dài đường viền','target percent':'Phần trăm mục tiêu','motion guides':'Đường dẫn chuyển động',
  'pad lightness':'Độ sáng đệm','joint relief':'Độ nổi khớp','beam angle':'Góc chùm sáng',
  'soft edge':'Cạnh mềm','hex color':'Màu hex',adjustments:'Điều chỉnh',adjustment:'Điều chỉnh',
  silhouette:'Hình bóng',animation:'Hoạt ảnh',influence:'Ảnh hưởng',landmarks:'Điểm mốc',lightness:'Độ sáng',
  reference:'Tham chiếu','sequence…':'Chuỗi','textures…':'Kết cấu',sequence:'Chuỗi',spotlight:'Đèn rọi',
  variation:'Biến thể',contours:'Đường viền',controls:'Điều khiển',defaults:'Mặc định',distance:'Khoảng cách',
  identity:'Danh tính',settings:'Cài đặt',skinfold:'Nếp gấp da',command:'Lệnh',options:'Tùy chọn',
  outfits:'Bộ đồ',outline:'Đường viền',overlay:'Lớp phủ',percent:'Phần trăm',physics:'Vật lý',
  presets:'Preset',preset:'Preset',profile:'Hồ sơ',strands:'Sợi tóc',camera:'Máy quay',finish:'Hoàn thiện',
  guides:'Đường dẫn',guide:'Đường dẫn',polish:'Sơn móng',warmth:'Độ ấm',group:'Nhóm',tools:'Công cụ',
  value:'Giá trị',color:'Màu',curve:'Đường cong',field:'Trường',copy:'Bản sao',foot:'Bàn chân',load:'Tải trọng',
  mesh:'Mesh',side:'Bên',view:'Góc nhìn',fit:'Căn khớp',lid:'Mí mắt',map:'Bản đồ',tip:'Đầu'
}
const tails={applied:'đã áp dụng',recovered:'đã khôi phục',rejected:'đã bị từ chối',mirror:'gương'}
const units={
  'mm average movement':'mm chuyển động trung bình','reserved points':'điểm dự trữ','hair triangles':'tam giác tóc',
  iterations:'lần lặp',structures:'cấu trúc',variables:'biến',samples:'mẫu',sliders:'thanh trượt',
  landmarks:'điểm mốc',points:'điểm',point:'điểm',pts:'điểm',triangles:'tam giác',textures:'kết cấu',
  contours:'đường viền',edges:'cạnh','fps face':'fps khuôn mặt','fps live':'fps trực tiếp',locks:'lọn tóc',
  surfaces:'bề mặt',bounces:'lần nảy',keys:'khóa',matches:'kết quả khớp',outfits:'bộ đồ',presets:'preset',
  regions:'vùng',seconds:'giây',strands:'sợi tóc',targets:'mục tiêu',active:'đang hoạt động',actual:'thực tế',
  guides:'đường dẫn',guide:'đường dẫn',passes:'lượt',pinned:'đã ghim',joins:'mối nối',
  steps:'bước',auto:'tự động',adjustments:'điều chỉnh',controls:'điều khiển'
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
  return label===null?null:label[0].toUpperCase()+label.slice(1)+(side==='Left'?' trái':' phải')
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
  id:'vi',
  label:'Tiếng Việt',
  catalog,
  rules:{
    // Rendered text that can hold a project or file name, which must not be translated on a second pass.
    guard:new RegExp(`^(?:Xuất|Lưu thay đổi vào|Chưa đặt tên|Từ|Khớp|Đánh dấu|Cân bằng|${progress.map(verb=>catalog[verb]).join('|')}) `),
    joiner:' · ',
    // Prefixes that stay translated even when the rest is a value or a name.
    glued:{
      'Untitled ':'Chưa đặt tên ','Breast ':'Ngực ','Glute ':'Mông ','Eyelash ':'Lông mi ','Step ':'Bước '
    },
    qualifiers:['Proportions','Brows','Brow muscles','Eye shape','Nose','Cheeks','Mouth','Jaw and chin','Ears'],
    templates:[
      // Native confirm() dialogs bypass the DOM observer, so their sentences
      // are composed here instead of living in the catalog.
      [/^Remove “(.+)” from this project\? The current lips and saved copies stay unchanged\.$/,'Xóa “$1” khỏi dự án này? Môi hiện tại và các bản đã lưu vẫn giữ nguyên.'],
      [/^Remove “(.+)” from My library\? The current lips and saved copies stay unchanged\.$/,'Xóa “$1” khỏi Thư viện của tôi? Môi hiện tại và các bản đã lưu vẫn giữ nguyên.'],
      [/^Remove “(.+)” from recent outfits\? Saved projects keep their copies\.$/,'Xóa “$1” khỏi trang phục gần đây? Các dự án đã lưu vẫn giữ bản sao của chúng.'],
      [/^Remove “(.+)” from the library\? Saved projects keep their copies\.$/,'Xóa “$1” khỏi thư viện? Các dự án đã lưu vẫn giữ bản sao của chúng.'],
      [/^Remove “(.+)” from Recent\? This keeps the current hairstyle and any library copies\.$/,'Xóa “$1” khỏi Gần đây? Kiểu tóc hiện tại và mọi bản sao trong thư viện vẫn được giữ.'],
      [/^Remove “(.+)” from the hair library\? Saved projects will keep their copies\.$/,'Xóa “$1” khỏi thư viện tóc? Các dự án đã lưu vẫn giữ bản sao của chúng.'],
      [/^Remove “(.+)” from this project\? The active face and saved copies will stay unchanged\.$/,'Xóa “$1” khỏi dự án này? Khuôn mặt đang dùng và các bản đã lưu vẫn giữ nguyên.'],
      [/^Remove “(.+)” from My library\? The active face and saved copies will stay unchanged\.$/,'Xóa “$1” khỏi Thư viện của tôi? Khuôn mặt đang dùng và các bản đã lưu vẫn giữ nguyên.'],
      [/^Remove (.+) from this browser\? Saved projects keep their copies\.$/,'Xóa $1 khỏi trình duyệt này? Các dự án đã lưu vẫn giữ bản sao của chúng.'],
      [/^Update (.+) v([\d.]+) to (.+) v([\d.]+)\?$/,'Cập nhật $1 v$2 lên $3 v$4?'],
      [/^Discard unbaked damage changes\? Cancel to keep editing or bake them first\.$/,'Hủy các thay đổi hư hại chưa bake? Bấm Hủy để tiếp tục sửa hoặc bake chúng trước.'],
      [/^Have you checked your Meshy task history\? Dismissing only stops tracking this job\. It does not cancel it or refund credits\.$/,'Bạn đã kiểm tra lịch sử tác vụ Meshy chưa? Bỏ qua chỉ ngừng theo dõi tác vụ này, không hủy tác vụ và không hoàn tín dụng.'],
      [/^Clear this wizard and its private attachments\? Saved editor projects and exported files stay on disk\.$/,'Xóa trình hướng dẫn này và các tệp đính kèm riêng của nó? Các dự án editor đã lưu và file đã xuất vẫn nằm trên đĩa.'],
      [/^Allow the connected assistant to read measurements, fit shapes, style the outfit and hair, open panels, and change colors and preview rendering\?$/,'Cho phép trợ lý đang kết nối đọc số đo, căn khớp hình dạng, tạo kiểu trang phục và tóc, mở các bảng, đổi màu và kết xuất xem trước?'],
      [/^Allow your saved assistant to read measurements, fit shapes, style the outfit and hair, open panels, and change colors and preview rendering\?$/,'Cho phép trợ lý đã lưu của bạn đọc số đo, căn khớp hình dạng, tạo kiểu trang phục và tóc, mở các bảng, đổi màu và kết xuất xem trước?'],
      [/^Allow the connected assistant to send character captures and scan views, and share New Human chats and images with an assistant given the wizard ID\?$/,'Cho phép trợ lý đang kết nối gửi ảnh chụp nhân vật và góc quét, đồng thời chia sẻ cuộc trò chuyện và hình ảnh New Human với trợ lý được cấp ID trình hướng dẫn?'],
      [/^Allow your saved assistant to send character captures and scan views, and share New Human chats and images with an assistant given the wizard ID\?$/,'Cho phép trợ lý đã lưu của bạn gửi ảnh chụp nhân vật và góc quét, đồng thời chia sẻ cuộc trò chuyện và hình ảnh New Human với trợ lý được cấp ID trình hướng dẫn?'],
      [/^Allow the connected assistant to list, open and save projects, load hairstyles, fit meshes and write GLBs in the Projects folder\?$/,'Cho phép trợ lý đang kết nối liệt kê, mở và lưu dự án, tải kiểu tóc, căn khớp mesh và ghi file GLB trong thư mục Projects?'],
      [/^Allow your saved assistant to list, open and save projects, load hairstyles, fit meshes and write GLBs in the Projects folder\?$/,'Cho phép trợ lý đã lưu của bạn liệt kê, mở và lưu dự án, tải kiểu tóc, căn khớp mesh và ghi file GLB trong thư mục Projects?'],
      // Thrown error messages that surface in prompts.
      [/^Arch load needs ankle and ball joints$/,'Tải trọng vòm bàn chân cần khớp cổ chân và khớp ức bàn chân'],
      [/^No foot surface available$/,'Không có bề mặt bàn chân khả dụng'],
      [/^Invalid body archive$/,'File lưu trữ cơ thể không hợp lệ'],
      [/^Unsupported archive revision$/,'Phiên bản file lưu trữ không được hỗ trợ'],
      [/^Pattern too dense for live preview\. Increase particle spacing or reduce the cut\.$/,'Rập quá dày để xem trước trực tiếp. Hãy tăng khoảng cách hạt hoặc thu nhỏ đường cắt.'],
      [/^Unknown panel\.$/,'Không rõ tấm vải.'],
      [/^Split inside an existing edge\.$/,'Điểm tách nằm trong một cạnh hiện có.'],
      [/^Too close to an existing point\.$/,'Quá gần một điểm hiện có.'],
      [/^Keep at least three points\.$/,'Giữ lại ít nhất ba điểm.'],
      [/^Choose two different edges for the cut\.$/,'Chọn hai cạnh khác nhau cho đường cắt.'],
      [/^Cut across the inside of the panel\.$/,'Đường cắt băng qua phần trong của tấm vải.'],
      [/^The cut must stay inside the panel\.$/,'Đường cắt phải nằm trong tấm vải.'],
      [/^Unexpected packed vector length$/,'Độ dài vector đóng gói không như mong đợi'],
      [/^Invalid Humanoit model header$/,'Phần đầu mô hình Humanoit không hợp lệ'],
      [/^Invalid model table$/,'Bảng mô hình không hợp lệ'],
      [/^Unsupported Humanoit model version$/,'Phiên bản mô hình Humanoit không được hỗ trợ'],
      [/^Malformed model table$/,'Bảng mô hình bị lỗi định dạng'],
      [/^Unexpected MHR topology$/,'Cấu trúc liên kết MHR không như mong đợi'],
      [/^Body DNA · Missing 16-bit value\.$/,'DNA cơ thể · Thiếu giá trị 16-bit.'],
      [/^Body DNA · Missing 32-bit value\.$/,'DNA cơ thể · Thiếu giá trị 32-bit.'],
      [/^Body DNA · Missing float\.$/,'DNA cơ thể · Thiếu số thực.'],
      [/^Mode (\d+)$/,'Chế độ $1'],
      [/^Meshy job · (.+)$/,'Tác vụ Meshy · $1'],
      [/^Nano Banana · generating (\d+) of (\d+)…$/,'Nano Banana · đang tạo $1/$2…'],
      [/^Delete (.+) from library$/,'Xóa $1 khỏi thư viện'],
      // The catalog has "Lock" as the action, not as a lock of hair.
      [/^Lock group$/,'Nhóm lọn tóc'],
      [/^Save changes to “(.+)” before continuing\?$/,'Lưu thay đổi vào “$1” trước khi tiếp tục?'],
      [/^Frame (\d+) \/ (\d+)$/,'Khung hình $1 / $2'],
      [/^Export (.+)$/,'Xuất $1'],
      [/^Peak stretch　(.+)$/,'Độ giãn đỉnh　$1'],
      [/^Contact　(.+)$/,'Tiếp xúc　$1'],
      [/^Sole samples (.+) · Finger contacts (\d+)$/,'Mẫu lòng bàn chân $1 · Điểm tiếp xúc ngón tay $2'],
      [/^With sculpt ([-.\d]+ .+)$/,'Với điêu khắc $1'],
      [/^([.\d]+) MB installer \+ up to (\d+) MB of editor files after approval$/,'Trình cài đặt $1 MB + tối đa $2 MB file editor sau khi phê duyệt'],
      [/^([.\d]+) MB installer · keeps existing packages$/,'Trình cài đặt $1 MB · giữ nguyên các gói hiện có'],
      [/^(Restore|Reset) (.+) to starting point$/,(match,verb,base)=>{
        const label=known(base)
        return label===null?match:(verb==='Reset'?'Đặt lại ':'Khôi phục ')+inner(label)+' về điểm bắt đầu'
      }],
      [/^Find saved (.+) preset$/,(match,base)=>{
        const label=known(base)
        return label===null?match:'Tìm preset '+inner(label)+' đã lưu'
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
