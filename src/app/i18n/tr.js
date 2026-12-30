import catalog from './tr.json' with {type:'json'}

// Turkish. Verbs come last and nouns take suffixes in Turkish, so a composed
// action reads "Sabitle: Üst gövde" instead of guessing the suffix of a name.
const counts={
  guides:'kılavuz',strands:'tel',points:'nokta',pts:'nokta',triangles:'üçgen',
  'hair triangles':'saç üçgeni','reserved points':'ayrılmış nokta','motion guides':'hareket kılavuzu',
  contours:'kontur',matches:'eşleşme',regions:'bölge',surfaces:'yüzey',outfits:'kombin',
  joins:'birleşim',passes:'tur',steps:'adım',bounces:'sekme',targets:'hedef',seconds:'saniye',
  pinned:'sabit',active:'etkin',fps:'FPS'
}

export default {
  id:'tr',
  label:'Türkçe',
  catalog,
  rules:{
    // Text with a letter English does not use is a rendered value or a name.
    guard:/[çğışöüÇĞİŞÖÜ]/u,
    joiner:' · ',
    prefixes:{
      'joint ':'eklem · ','Pin ':'Sabitle: ','Release ':'Bırak: ','Reset ':'Sıfırla: ',
      'Increase ':'Artır: ','Decrease ':'Azalt: ','Add ':'Ekle: ','Hide ':'Gizle: ','Show ':'Göster: ',
      'Edit ':'Düzenle: ','Adjust ':'Ayarla: ','Remove ':'Kaldır: ','Select ':'Seç: ','Save ':'Kaydet: ','Focus ':'Odaklan: ',
      'Mirror ':'Aynala: ','Clear ':'Temizle: ','Left ':'Sol · ','Right ':'Sağ · '
    },
    suffixes:{
      ' to starting point':' · başlangıç noktasına',
      ' identity presets':' kimlik hazır ayarları',
      ' mid-shaft width':' orta gövde genişliği',
      ' animation type':' animasyon türü',
      ' outline length':' dış çizgi uzunluğu',
      ' target percent':' hedef yüzdesi',
      ' pad lightness':' yastık açıklığı',
      ' joint relief':' eklem kabartması',
      ' adjustments':' ayarları',
      ' adjustment':' ayarı',
      ' beam angle':' ışın açısı',
      ' silhouette':' silueti',
      ' animation':' animasyonu',
      ' hex color':' hex rengi',
      ' influence':' etkisi',
      ' landmarks':' işaret noktaları',
      ' lightness':' açıklığı',
      ' recovered':' kurtarıldı',
      ' reference':' referansı',
      ' sequence…':' dizisi…',
      ' soft edge':' yumuşak kenarı',
      ' spotlight':' spot ışığı',
      ' textures…':' dokuları…',
      ' variation':' varyasyonu',
      ' controls':' denetimleri',
      ' defaults':' varsayılanları',
      ' distance':' mesafesi',
      ' identity':' kimliği',
      ' rejected':' reddedildi',
      ' sequence':' dizisi',
      ' settings':' ayarları',
      ' skinfold':' deri kıvrımı',
      ' applied':' uygulandı',
      ' command':' komutu',
      ' options':' seçenekleri',
      ' outline':' dış çizgisi',
      ' overlay':' bindirmesi',
      ' percent':' yüzdesi',
      ' physics':' fiziği',
      ' presets':' hazır ayarları',
      ' profile':' profili',
      ' actual':' ölçülen',
      ' camera':' kamerası',
      ' finish':' bitişi',
      ' mirror':' aynalama',
      ' polish':' ojesi',
      ' preset':' hazır ayarı',
      ' warmth':' sıcaklığı',
      ' group':' grubu',
      ' tools':' araçları',
      ' value':' değeri',
      ' color':' rengi',
      ' curve':' eğrisi',
      ' field':' alanı',
      ' auto':' otomatik',
      ' copy':' kopyası',
      ' foot':' ayak',
      ' load':' yükü',
      ' mesh':' mesh\'i',
      ' side':' tarafı',
      ' view':' görünümü',
      ' fit':' uyumu',
      ' lid':' göz kapağı',
      ' map':' haritası',
      ' tip':' ucu'
    },
    // Prefixes that stay translated even when the rest is a value or a name.
    glued:{
      'Added ':'Eklendi: ','Applied ':'Uygulandı: ','Applying ':'Uygulanıyor: ','Baking ':'Bake alınıyor: ',
      'Blended ':'Harmanlandı: ','Checking ':'Kontrol ediliyor: ','Detecting ':'Algılanıyor: ','Encoding ':'Kodlanıyor: ',
      'Exported ':'Dışa aktarıldı: ','Fitting ':'Uyduruluyor: ','Generated ':'Oluşturuldu: ','Generating ':'Oluşturuluyor: ',
      'Importing ':'İçe aktarılıyor: ','Loaded ':'Yüklendi: ','Loading ':'Yükleniyor: ','Opened ':'Açıldı: ',
      'Preparing ':'Hazırlanıyor: ','Reading ':'Okunuyor: ','Reducing ':'Azaltılıyor: ','Resetting ':'Sıfırlanıyor: ',
      'Settled ':'Yerleşti: ','Testing ':'Test ediliyor: ','Trimmed ':'Kırpıldı: ','Untitled ':'Adsız ',
      'Breast ':'Göğüs ','Glute ':'Kalça kası ','Eyelash ':'Kirpik ','Balance ':'Denge ',
      'Mark ':'İşaretle: ','Match ':'Eşleştir: ','Step ':'Adım ','From ':'Kaynak: '
    },
    qualifiers:[
      'Proportions','Brows','Brow muscles','Eye shape','Nose','Cheeks','Mouth','Jaw and chin','Ears',
      'Eyes','Jaw','Back & shoulders','Hand surface','Foot surface','Nails','Wrist','Palm','Gesture',
      'Thumb','Index','Middle','Ring','Little','Big toe','Second','Third','Fourth',
      'Resting toes','Toe gaps','Plantar response'
    ],
    restore:{pattern:/^Restore (.+) to starting point$/,render:label=>'Başlangıç noktasına döndür: '+label},
    templates:[
      [/^Mode (\d+)$/, 'Mod $1'],
      [/^Export (.+)$/, 'Dışa aktar: $1'],
      [/^Save changes to “(.+)” before continuing\?$/, 'Devam etmeden önce “$1” değişiklikleri kaydedilsin mi?'],
      [/^Peak stretch　(.+)$/, 'En yüksek esneme　$1'],
      [/^Contact　(.+)$/, 'Temas　$1'],
      [/^Sole samples (.+) · Finger contacts (\d+)$/, 'Taban örnekleri $1 · Parmak temasları $2'],
      [/^Preset (\d+)$/, 'Hazır ayar $1'],
      [/^Frame (\d+) \/ (\d+)$/, 'Kare $1 / $2'],
      [/^With sculpt ([-.\d]+ .+)$/, 'Şekillendirmeyle $1'],
      [/^([.\d]+) MB installer \+ up to (\d+) MB of editor files after approval$/, '$1 MB yükleyici + onaydan sonra en fazla $2 MB editör dosyası'],
      [/^([.\d]+) MB installer · keeps existing packages$/, '$1 MB yükleyici · mevcut paketler korunur'],
      // Turkish keeps a noun singular after a number: "12 kılavuz".
      [new RegExp('^([\\d.,]+) ('+Object.keys(counts).join('|')+')$'), (match,number,unit)=>number+' '+counts[unit]]
    ]
  }
}
