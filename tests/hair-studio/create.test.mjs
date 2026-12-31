// HAIR_BROWSER=1 node --test tests/hair-studio/create.test.mjs
// Isolated browser with synthetic images, an in-memory asset store and no network.
import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'

if(process.env.HAIR_BROWSER==='1')test('hair creation panel',async t=>{
  const entry=await build({
    entryPoints:['src/hair-studio/create.js'],external:['*/storage.js'],
    format:'esm',bundle:true,write:false,loader:{'.css':'empty'}
  })
  const browser=await chromium.launch({...(process.env.HAIR_BROWSER_EXECUTABLE?{executablePath:process.env.HAIR_BROWSER_EXECUTABLE}:{channel:'chrome'}),headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage(),errors=[]
  page.setDefaultTimeout(5000)
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname
    if(path==='/')return route.fulfill({body:'<title>Hair</title>',contentType:'text/html'})
    if(path==='/create.js')return route.fulfill({body:entry.outputFiles[0].text,contentType:'text/javascript'})
    if(path.endsWith('/storage.js'))return route.fulfill({contentType:'text/javascript',body:`
      export function saveAsset(bytes){const id=crypto.randomUUID();assets.set(id,bytes);return {id}}
      export function getAsset(id){if(!assets.has(id))throw Error('Missing');return assets.get(id)}
    `})
    return route.abort()
  })
  await page.goto('https://editor.test/')
  await page.evaluate(async()=>{
    const {createPanel}=await import('/create.js')
    const ctx={s:{preset:'test',name:'fixture'}}
    const key=window.key='forma.hair.task.test.fixture'
    const canvas=document.createElement('canvas'),g=canvas.getContext('2d')
    canvas.width=canvas.height=4
    window.images=['brown','red','yellow','green','blue','purple','gray'].map(color=>{
      g.fillStyle=color;g.fillRect(0,0,4,4);return canvas.toDataURL()
    })
    window.assets=new Map()
    window.calls=[];window.loaded=[];window.grooms=[]
    window.services={concept:true,safeHair:true,shape:true}
    window.fetch=async(url,options)=>{
      const route=url.split('/').at(-1)
      if(route==='status')return Response.json(services)
      const body=JSON.parse(options.body)
      calls.push({route,body})
      if(route==='concept'){
        if(window.conceptResponse)return window.conceptResponse()
        return Response.json({image:images[calls.filter(c=>c.route==='concept').length]})
      }
      if(route==='safe-start')return window.startResponse?.()||Response.json({task:'local-job'})
      if(route==='safe-poll')return window.pollResponse()
      if(route==='safe-setup')return window.setupResponse()
      if(route==='shape'&&body.provider==='meshy')return window.meshResponse()
      if(route==='poll')return new Response('glTF',{headers:{'Content-Type':'model/gltf-binary'}})
      throw Error('Unexpected request '+route)
    }
    window.mount=()=>{
      window.abort?.abort()
      window.abort=new AbortController()
      const root=createPanel(ctx,{},(file,key)=>loaded.push([file.name,key]),abort.signal,
        (buffer,edge)=>grooms.push([[...new Uint8Array(buffer)],edge]))
      document.body.replaceChildren(root)
    }
    window.attach=(type,src=images[0])=>{
      const data=new DataTransfer()
      const mime=src.slice(5,src.indexOf(';'))
      data.items.add(new File([Uint8Array.from(atob(src.split(',')[1]),x=>x.charCodeAt(0))],'reference.'+mime.split('/')[1],{type:mime}))
      if(type==='paste')document.body.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,clipboardData:data}))
      else document.querySelector('.hair-input').dispatchEvent(new DragEvent('drop',{dataTransfer:data}))
    }
    window.ready=edge=>new Response(new Uint8Array([4,5,6]),{headers:{
      'Content-Type':'application/octet-stream',...(edge!=null?{'X-Hair-Edge':String(edge)}:{})
    }})
    window.saved=()=>JSON.parse(localStorage.getItem(key+'.gallery'))
    window.mount()
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  const click=name=>button(name).click()
  const progress=page.getByRole('progressbar')
  const timer=page.getByRole('timer',{name:'Elapsed time'})
  const calls=()=>page.evaluate(()=>calls)
  const waitForButton=name=>button(name).and(page.locator(':enabled')).waitFor()

  await t.test('only explicit portrait requests incur cost, selections survive reopening, and variations use the selected portrait',async()=>{
    assert.equal(await page.locator('select').count(),0)
    assert.deepEqual(await calls(),[])
    await page.getByLabel('Describe hairstyle').fill('A layered bob')
    await click('Generate 4 options')
    await waitForButton('Generate 3D Hair')
    const batch=await calls()
    assert.deepEqual(batch.map(({route,body})=>[route,body.variant]),[0,1,2,3].map(i=>['concept',i]))
    assert.ok(batch.every(({body:b})=>b.portrait===true&&!('key'in b)&&!('view'in b)&&!('reference'in b)))
    assert.equal(new Set(batch.map(c=>c.body.requestId)).size,4)
    await page.locator('.groom-option').nth(1).click()
    await page.evaluate(()=>mount())
    await click('Review designs (4)')
    assert.equal(await page.locator('.groom-option[aria-pressed=true] img').getAttribute('src'),await page.evaluate(()=>images[2]))
    await click('Vary selection')
    await waitForButton('Generate 3D Hair')
    const {body}=(await calls()).at(-1)
    assert.equal(body.reference,await page.evaluate(()=>images[2]))
    assert.equal(body.portrait,true)
    assert.equal((await calls()).length,5)
    await page.evaluate(()=>window.pollResponse=()=>ready(.42))
    await click('Generate 3D Hair')
    await page.waitForFunction(()=>grooms.length===1)
    assert.deepEqual((await calls()).slice(5),[
      {route:'safe-start',body:{image:await page.evaluate(()=>images[5])}},
      {route:'safe-poll',body:{task:'local-job'}}
    ])
    assert.deepEqual(await page.evaluate(()=>grooms),[[[4,5,6],.42]])
  })

  await t.test('direct photo needs no concept key and survives stop and resume without resubmitting',async()=>{
    await page.evaluate(()=>{
      calls.length=grooms.length=0;services.concept=false
      window.pollResponse=()=>Response.json({stage:'fit',message:'Fitting strands',iteration:27})
      mount();attach('paste')
    })
    await click('Use photo directly')
    assert.deepEqual(await calls(),[])
    await click('Generate 3D Hair')
    await page.getByText(/Fitting strands.*27/).waitFor()
    assert.match(await page.locator('.hair-steps [aria-current=step]').textContent(),/Fit/)
    assert.equal(await button('Generate 3D Hair').count(),0)
    assert.deepEqual(await progress.evaluate(el=>[el.value,el.max]),[27,500])
    assert.ok(await page.locator('.hair-fit-progress').getByText('Stop waiting').isVisible())
    assert.match(await timer.textContent(),/^0:0\d$/)
    await click('Stop waiting')
    assert.equal(await progress.count(),0)
    assert.equal(await page.evaluate(()=>localStorage.getItem(key+'.safe')),'local-job')
    await page.evaluate(()=>{
      services.safeHairSetup={state:'ready',pigment:1}
      localStorage.setItem(key+'.safe.started',String(Date.now()-70000))
      window.pollResponse=()=>new Promise(resolve=>window.finish=()=>resolve(ready()))
      mount()
    })
    await click('Resume 3D Hair')
    await page.waitForFunction(()=>calls.length===3)
    assert.match(await timer.textContent(),/^1:1\d$/)
    assert.equal(await progress.getAttribute('value'),null)
    await page.evaluate(()=>finish())
    await page.waitForFunction(()=>grooms.length===1)
    assert.equal(await progress.count(),0)
    assert.deepEqual(await page.evaluate(()=>grooms),[[[4,5,6],null]])
    assert.deepEqual((await calls()).map(c=>c.route),['safe-start','safe-poll','safe-poll'])
    assert.deepEqual((await calls()).slice(1).map(c=>c.body),[{task:'local-job'},{task:'local-job',pigment:1}])
    assert.deepEqual((await calls())[0].body,{image:await page.evaluate(()=>images[0])})
    assert.equal(await page.evaluate(()=>localStorage.getItem(key+'.safe')),null)
    assert.equal(await page.evaluate(()=>localStorage.getItem(key+'.safe.started')),null)
    assert.equal(await page.evaluate(()=>saved().ids.length),5)
  })

  await t.test('cancellation during startup retains a task and a terminal error allows a fresh explicit start',async()=>{
    await page.evaluate(()=>{
      calls.length=grooms.length=0
      window.startResponse=()=>new Promise(resolve=>window.finish=()=>resolve(Response.json({task:'slow'})))
      window.pollResponse=()=>Response.json({error:'Face not found'},{status:400})
      mount();attach('drop')
    })
    await click('Use photo directly')
    await click('Generate 3D Hair')
    assert.ok(await progress.isVisible())
    assert.equal(await progress.getAttribute('value'),null)
    await page.getByText('Starting SAFE-Hair…').waitFor()
    await click('Stop waiting')
    assert.ok(await button('Generate 3D Hair').isDisabled())
    await page.evaluate(()=>finish())
    await click('Resume 3D Hair')
    await page.getByText('Face not found').waitFor()
    assert.equal(await progress.count(),0)
    assert.equal(await page.evaluate(()=>localStorage.getItem(key+'.safe.started')),null)
    assert.ok(await button('Generate 3D Hair').isEnabled())
    assert.deepEqual((await calls()).map(c=>c.route),['safe-start','safe-poll'])
    assert.deepEqual(await page.evaluate(()=>grooms),[])
  })

  await t.test('late binary completions never fit a different panel, missing runtimes give setup guidance',async()=>{
    await page.evaluate(()=>{
      calls.length=grooms.length=0
      window.startResponse=null
      window.pollResponse=()=>new Promise(resolve=>window.finish=()=>resolve(ready(.5)))
      services.safeHair=false
      // Simulate the legacy runtime without setup metadata. A preceding
      // pigment test advertised a ready installer on the same mock host.
      delete services.safeHairSetup
      mount();attach('paste')
    })
    await click('Use photo directly')
    await page.getByText(/HUMANOIT_SAFE_HAIR_HOME/).waitFor()
    assert.ok(await button('Generate 3D Hair').isDisabled())
    await page.evaluate(()=>{services.safeHair=true;dispatchEvent(new Event('humanoit-keys-changed'))})
    await click('Generate 3D Hair')
    await page.waitForFunction(()=>calls.at(-1)?.route==='safe-poll')
    await page.evaluate(()=>{mount();finish()})
    await click('Dismiss')
    assert.deepEqual((await calls()).map(c=>c.route),['safe-start','safe-poll'])
    assert.deepEqual(await page.evaluate(()=>grooms),[])
  })

  await t.test('one Download covers the entire package and a lost response never repeats the POST',async()=>{
    await page.evaluate(()=>{
      calls.length=0
      services.safeHair=false
      services.safeHairSetup={state:'idle',notice:'Synthetic test terms',downloadBytes:2e9,pythonDownloadBytes:300e6,
        terms:[
          {name:'Test license',url:'https://example.test/terms',note:'Test notes',bytes:2e9},
          {name:'Python',url:'https://example.test/python'},
          {name:'uv',url:'https://example.test/uv'}
        ]}
      window.setupResponse=()=>{throw Error('Installation response lost')}
      mount();attach('paste')
    })
    await click('Use photo directly')
    assert.ok(await button('Generate 3D Hair').isDisabled())
    await page.getByText(/By clicking Download.*internal, noncommercial research/).waitFor()
    await page.getByText('Up to 2.3 GB').waitFor()
    assert.ok(await page.getByText('Test license',{exact:true}).isVisible())
    const rows=page.getByRole('list',{name:'SAFE-Hair components'}).getByRole('listitem')
    assert.equal(await rows.count(),2)
    assert.equal(await rows.locator('a,input,button').count(),0)
    assert.ok(await rows.last().getByText('Python + uv').isVisible())
    assert.ok(await rows.last().getByText('≤ 300.0 MB').isVisible())
    assert.equal(await page.locator('.hair-setup input').count(),0)
    assert.equal(await button('Download').count(),1)
    assert.deepEqual(await calls(),[])
    await click('Download')
    await page.getByText('Installation response lost').waitFor()
    await page.evaluate(()=>services.safeHairSetup={state:'installing',message:'Checking files'})
    await click('Check again')
    assert.equal(await progress.getAttribute('value'),null)
    await page.evaluate(()=>{mount();attach('paste')})
    await click('Use photo directly')
    await page.getByText('Checking files').waitFor()
    await page.evaluate(()=>{services.safeHair=true;services.safeHairSetup={state:'ready',backend:'cpu'}})
    await waitForButton('Generate 3D Hair')
    await page.getByText(/runs on your CPU/).waitFor()
    assert.equal(await progress.count(),0)
    assert.deepEqual(await calls(),[{route:'safe-setup',body:{accepted:true}}])
  })

  await t.test('setup submits the reviewed revision and cancels only the visible installation',async()=>{
    await page.evaluate(()=>{
      calls.length=0
      services.safeHair=false
      const review={state:'idle',notice:'Synthetic test terms',revision:'fixture-revision',
        terms:[{name:'Fixture model',host:'models.test',bytes:3500000,url:'https://models.test/terms',note:'Test package'}]}
      services.safeHairSetup=review
      window.setupResponse=()=>{
        services.safeHairSetup=calls.at(-1).body.cancel?
          {...review,state:'error',message:'Setup cancelled.'}:
          {state:'installing',cancelId:'fixture-job',message:'Downloading fixture'}
        return Response.json({})
      }
      mount();attach('paste')
    })
    await click('Use photo directly')
    const components=page.getByRole('list',{name:'SAFE-Hair components'})
    await components.getByText('3.5 MB').waitFor()
    assert.equal(await components.getByRole('listitem').count(),1)
    assert.equal(await components.getByText('models.test').count(),1)
    const credits=page.getByRole('link',{name:'Package terms and credits'})
    assert.equal(await credits.getAttribute('href'),'./licenses/SAFE-Hair.txt')
    await click('Download')
    await page.getByText('Downloading fixture').waitFor()
    await click('Cancel installation')
    await page.getByText('Setup cancelled.').waitFor()
    assert.ok(await button('Download').isEnabled())
    assert.deepEqual(await calls(),[
      {route:'safe-setup',body:{accepted:true,revision:'fixture-revision'}},
      {route:'safe-setup',body:{cancel:'fixture-job'}}
    ])
    await page.evaluate(()=>{
      services.safeHair=true
      services.safeHairSetup={state:'ready',notice:'Test package notice'}
    })
    await page.evaluate(()=>dispatchEvent(new Event('humanoit-keys-changed')))
    await page.getByText('SAFE-Hair is for internal, noncommercial research only.',{exact:false}).waitFor()
    assert.equal(await credits.count(),1)
  })

  await t.test('setup does not hide portrait tools or offer installation without the required notices',async()=>{
    await page.evaluate(()=>{
      calls.length=0
      services.concept=true
      services.safeHair=false
      services.safeHairSetup={state:'unsupported',message:'This operating system is unsupported.'}
      mount()
    })
    await page.getByText('This operating system is unsupported.').waitFor()
    assert.ok(await button('Generate with Nano Banana').isEnabled())
    assert.equal(await button('Download').count(),0)
    await page.evaluate(()=>services.safeHairSetup={state:'error',message:'Incomplete installation.'})
    await click('Check again')
    await page.getByText('Incomplete installation.').waitFor()
    assert.equal(await button('Download').count(),0)
    await page.evaluate(()=>services.safeHairSetup={state:'error',message:'Check disk space.',notice:'Synthetic notice',
      terms:[{name:'Test license',url:'https://example.test/terms'}]})
    await click('Check again')
    await page.getByText('Check disk space.').waitFor()
    assert.ok(await button('Download').isEnabled())
    assert.deepEqual(await calls(),[])
    await page.evaluate(()=>{services.safeHair=true;services.safeHairSetup={state:'ready'}})
  })

  await t.test('legacy images and jobs remain recoverable without creating new mesh jobs',async()=>{
    await page.evaluate(()=>{
      calls.length=0;services.concept=true
      assets.set('old',new TextEncoder().encode(images[0]).buffer)
      assets.set('side',new TextEncoder().encode(images[1]).buffer)
      localStorage.setItem(key+'.gallery',JSON.stringify({ids:['missing','old'],selected:1,sets:{old:{key:'lime',ids:{back:'side'}}}}))
      localStorage.setItem(key,'earlier-task')
      localStorage.setItem(key+'.recipe',JSON.stringify({key:'lime'}))
      localStorage.setItem(key+'.submission','uncertain')
      mount()
    })
    await click('Review designs (1)')
    assert.equal(await button('Generate 3D Hair').count(),0)
    await page.getByText('Saved references').click()
    await page.locator('.groom-views button').click()
    await click('Generate with Nano Banana')
    await waitForButton('Generate 3D Hair')
    assert.deepEqual(await page.evaluate(()=>saved().ids.slice(0,2)),['missing','old'])
    assert.deepEqual(await page.evaluate(()=>saved().sets.old),{key:'lime',ids:{back:'side'}})
    assert.equal((await calls())[0].body.reference,await page.evaluate(()=>images[1]))
    await click('Resume earlier 3D job')
    await click('Review last raw mesh')
    assert.deepEqual(await page.evaluate(()=>loaded),[['Tripo.glb','lime'],['Tripo.glb','lime']])
    assert.equal(await page.evaluate(()=>localStorage.getItem(key+'.submission')),'uncertain')
    assert.deepEqual((await calls()).map(c=>c.route),['concept','poll'])
  })

  await t.test('stopping a paid batch suppresses its late response and all remaining requests',async()=>{
    await page.evaluate(()=>{
      calls.length=0
      window.conceptResponse=()=>new Promise(resolve=>window.finish=()=>resolve(Response.json({image:images[6]})))
      mount()
    })
    await click('Generate 4 options')
    await click('Stop waiting')
    await page.evaluate(()=>finish())
    await click('Review designs (2)')
    assert.deepEqual((await calls()).map(c=>c.route),['concept'])
    assert.deepEqual(await page.evaluate(()=>saved().ids.length),3)
  })
  await t.test('Meshy requires explicit approval and resumes without submitting twice',async()=>{
    await page.evaluate(()=>{
      calls.length=0;loaded.length=0
      delete window.conceptResponse
      window.confirm=()=>false
      window.meshResponse=()=>new Promise(resolve=>window.finishMesh=()=>resolve(Response.json({task:'meshy-task'})))
      mount()
      attach('paste')
    })
    await click('Use photo directly')
    assert.equal(await button('Generate mesh with Meshy').count(),0)
    await page.evaluate(()=>{
      services.meshy=true
      dispatchEvent(new Event('humanoit-keys-changed'))
    })
    await waitForButton('Generate mesh with Meshy')
    assert.ok(await button('Generate 3D Hair').isEnabled())
    await click('Generate mesh with Meshy')
    assert.deepEqual(await calls(),[])
    await page.evaluate(()=>window.confirm=()=>true)
    await click('Generate mesh with Meshy')
    await click('Stop waiting')
    await page.evaluate(()=>{mount();finishMesh()})
    await click('Resume Meshy job')
    await page.waitForFunction(()=>loaded.length===1)
    const [submit,poll]=await calls()
    assert.equal(submit.route,'shape')
    assert.equal(submit.body.approved,true)
    assert.equal(submit.body.provider,'meshy')
    assert.equal(submit.body.image,await page.evaluate(()=>images[0]))
    assert.deepEqual(poll,{route:'poll',body:{provider:'meshy',task:'meshy-task'}})
    assert.deepEqual(await page.evaluate(()=>loaded),[['Meshy.glb',undefined]])
    assert.equal(await page.evaluate(()=>localStorage.getItem(key+'.meshy')),null)
  })
  await t.test('cloud references lose synthetic EXIF while preserving original JPEG pixels and rotated portrait framing',async()=>{
    await page.evaluate(()=>{
      window.metadataPhoto=orientation=>{
        const canvas=document.createElement('canvas'),g=canvas.getContext('2d')
        canvas.width=16;canvas.height=8
        g.fillStyle='red';g.fillRect(0,0,8,8)
        g.fillStyle='blue';g.fillRect(8,0,8,8)
        const base=canvas.toDataURL('image/jpeg',1)
        const bytes=Uint8Array.from(atob(base.split(',')[1]),x=>x.charCodeAt(0))
        const text=new TextEncoder().encode('SYNTHETIC-PRIVATE-EXIF\0')
        const tiff=new Uint8Array(38+text.length),v=new DataView(tiff.buffer)
        tiff.set([73,73]);v.setUint16(2,42,true);v.setUint32(4,8,true)
        v.setUint16(8,2,true)
        v.setUint16(10,0x112,true);v.setUint16(12,3,true);v.setUint32(14,1,true);v.setUint16(18,orientation,true)
        v.setUint16(22,0x10e,true);v.setUint16(24,2,true);v.setUint32(26,text.length,true);v.setUint32(30,38,true)
        tiff.set(text,38)
        const app=new Uint8Array(10+tiff.length),length=app.length-2
        app.set([255,225,length>>8,length&255,69,120,105,102,0,0]);app.set(tiff,10)
        const out=new Uint8Array(bytes.length+app.length)
        out.set(bytes.subarray(0,2));out.set(app,2);out.set(bytes.subarray(2),2+app.length)
        return {base,withExif:'data:image/jpeg;base64,'+btoa(String.fromCharCode(...out))}
      }
      window.pixels=async src=>{
        const image=new Image();image.src=src;await image.decode()
        const c=document.createElement('canvas');c.width=image.naturalWidth;c.height=image.naturalHeight
        const g=c.getContext('2d');g.drawImage(image,0,0)
        return {width:c.width,height:c.height,rgba:[...g.getImageData(0,0,c.width,c.height).data]}
      }
    })
    for(const orientation of [1,6,2]){
      const photo=await page.evaluate(orientation=>{
        calls.length=0;services.concept=true;mount()
        const photo=metadataPhoto(orientation);attach('paste',photo.withExif);return photo
      },orientation)
      await button('Use photo directly').waitFor()
      await click('Generate with Nano Banana')
      await page.waitForFunction(()=>calls.length===1)
      const sent=(await calls())[0].body.reference
      assert.ok(!atob(sent.split(',')[1]).includes('SYNTHETIC-PRIVATE-EXIF'))
      const comparison=await page.evaluate(async ({src,sent})=>[await pixels(src),await pixels(sent)],{src:photo.withExif,sent})
      assert.deepEqual(comparison[1],comparison[0])
      assert.equal(comparison[1].width,orientation===6?8:16)
      assert.equal(comparison[1].height,orientation===6?16:8)
      if(orientation===1)assert.equal(sent,photo.base,'upright JPEG keeps its exact compressed bytes')
      else assert.ok(sent.startsWith('data:image/png;base64,'))
      await waitForButton('Generate 3D Hair')
    }
    const png=await page.evaluate(()=>{
      calls.length=0;services.concept=true;mount()
      const base=images[0],bytes=Uint8Array.from(atob(base.split(',')[1]),x=>x.charCodeAt(0))
      const text=new TextEncoder().encode('tEXtComment\0SYNTHETIC-PRIVATE-PNG'),chunk=new Uint8Array(text.length+8)
      const v=new DataView(chunk.buffer)
      v.setUint32(0,text.length-4);chunk.set(text,4)
      let crc=0xffffffff
      for(const value of text){
        crc^=value
        for(let bit=0;bit<8;bit++)crc=(crc>>>1)^(crc&1?0xedb88320:0)
      }
      v.setUint32(chunk.length-4,(crc^0xffffffff)>>>0)
      const out=new Uint8Array(bytes.length+chunk.length)
      out.set(bytes.subarray(0,bytes.length-12));out.set(chunk,bytes.length-12);out.set(bytes.subarray(bytes.length-12),bytes.length-12+chunk.length)
      attach('paste','data:image/png;base64,'+btoa(String.fromCharCode(...out)))
      return base
    })
    await button('Use photo directly').waitFor();await click('Generate with Nano Banana')
    await page.waitForFunction(()=>calls.length===1)
    assert.equal((await calls())[0].body.reference,png,'metadata removal must not re-encode PNG pixel data')
    await waitForButton('Generate 3D Hair')
    const photo=await page.evaluate(()=>{
      calls.length=0;services.meshy=true;services.concept=true;mount()
      const photo=metadataPhoto(6);attach('paste',photo.withExif)
      window.meshResponse=()=>Response.json({task:'metadata-mesh'})
      return photo
    })
    await click('Use photo directly')
    await click('Generate mesh with Meshy')
    await page.waitForFunction(()=>calls.length>=1)
    const sent=(await calls())[0].body.image
    assert.ok(!atob(sent.split(',')[1]).includes('SYNTHETIC-PRIVATE-EXIF'))
    const compare=await page.evaluate(async ({a,b})=>[await pixels(a),await pixels(b)],{a:photo.withExif,b:sent})
    assert.deepEqual(compare[1],compare[0])
    await page.waitForFunction(()=>!localStorage.getItem(key+'.meshy'))
    // SAFE-Hair is local and retains its existing byte-for-byte input contract.
    await page.evaluate(()=>{calls.length=0;window.pollResponse=()=>ready();mount();attach('paste',metadataPhoto(6).withExif)})
    await click('Use photo directly');await click('Generate 3D Hair')
    await page.waitForFunction(()=>calls.length>=1)
    assert.equal((await calls())[0].body.image,photo.withExif)
  })
  await t.test('oversized attached reference never reaches FileReader, Image.decode or provider',async()=>{
    await page.evaluate(()=>{
      calls.length=0;mount()
      const originalReader=FileReader.prototype.readAsDataURL,originalDecode=Image.prototype.decode
      window.preflightCalls={reader:0,decode:0}
      FileReader.prototype.readAsDataURL=function(...args){preflightCalls.reader++;return originalReader.apply(this,args)}
      Image.prototype.decode=function(...args){preflightCalls.decode++;return originalDecode.apply(this,args)}
      window.restoreReferenceSpies=()=>{FileReader.prototype.readAsDataURL=originalReader;Image.prototype.decode=originalDecode}
      const header=new Uint8Array(33),v=new DataView(header.buffer)
      header.set([137,80,78,71,13,10,26,10]);v.setUint32(8,13);header.set([73,72,68,82],12)
      v.setUint32(16,7000);v.setUint32(20,7000);header[24]=8;header[25]=2
      attach('paste','data:image/png;base64,'+btoa(String.fromCharCode(...header)))
    })
    try{
      await page.getByText('Could not load this image. Try a different PNG or JPEG.').waitFor()
      assert.deepEqual(await page.evaluate(()=>preflightCalls),{reader:0,decode:0})
      assert.deepEqual(await calls(),[])
    }finally{await page.evaluate(()=>restoreReferenceSpies())}
  })
  assert.deepEqual(errors,[])
})
