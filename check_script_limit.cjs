const {chromium} = require(process.env.HOME + '/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const p = await browser.newPage();
    p.setDefaultTimeout(30000);
    const errors=[], segments=[], batches=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.goto('http://127.0.0.1:18746/');
    await p.click('#useDemo');
    await p.waitForSelector('#create:enabled');
    const text = Array.from({length:250},(_,i)=>'第'+i+'天，小河边的花开了。风从树梢吹过，树叶发出沙沙的声音。\n').join('');
    assert.ok(text.length > 6000);
    await p.fill('#script',text.slice(0,3000));
    assert.doesNotMatch(await p.innerText('#scriptInfo'),/已自动分为/);
    await p.fill('#script',text.slice(0,3001));
    assert.match(await p.innerText('#scriptInfo'),/已自动分为 2 批/);
    await p.fill('#script',text);
    assert.match(await p.innerText('#scriptInfo'),/已自动分为 3 批/);
    await p.fill('#context','她正在讲述一段往事。');
    await p.route('**/direct',route=>{
      const batch = route.request().postDataJSON().text;
      assert.ok(Array.from(batch).length<=3000);
      batches.push(batch);
      return route.fulfill({json:{emotion:'平静',reason:'讲述往事。'}});
    });
    await p.route('**/synthesize', async route=>{
      const data=route.request().postDataJSON();
      segments.push(data.text);
      assert.ok(data.text.length<=120);
      assert.equal(data.emotion,'平静');
      if(segments.length===1) await new Promise(resolve=>setTimeout(resolve,500));
      await route.fulfill({path:'demo/output.wav',contentType:'audio/wav'});
    });
    await p.route('**/inspect',route=>route.fulfill({json:{
      transcript:route.request().postDataJSON().text,issues:[],status:'clear',
      voice:{naturalness:90,similarity:.82,notes:[]},emotion:{state:'match',heard:'平静',target:'平静'}
    }}));
    await p.click('#create');
    await p.click('#pauseScript');
    await p.waitForSelector('#create:enabled');
    assert.equal(segments.length,1);
    assert.match(await p.getAttribute('#save','download'),/前1段/);
    await p.click('#pauseScript');
    await p.waitForSelector('#create:enabled');
    assert.equal(batches.length,3);
    assert.equal(await p.locator('#batchFiles a').count(),3);
    for (const link of [p.locator('#batchFiles a').first(),p.locator('#save')]) {
      const pending = p.waitForEvent('download');
      await link.click();
      const file=await pending;
      const bytes=fs.readFileSync(await file.path());
      assert.equal(bytes.readUInt32LE(40),bytes.length-44);
      assert.ok(bytes.length>48000);
    }
    assert.equal(batches.join(''),text);
    assert.equal(segments.join(''),text);
    assert.equal(await p.locator('#chapters button').count(),segments.length);
    assert.match(await p.getAttribute('#save','download'),/完整/);
    await p.locator('#chapters button').last().click();
    assert.ok(await p.locator('#output').evaluate(el=>el.currentTime>90));
    console.log(text.length,'字逐字一致，批次',batches.length,'分段数',segments.length,'时长',await p.locator('#output').evaluate(el=>el.duration));
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
