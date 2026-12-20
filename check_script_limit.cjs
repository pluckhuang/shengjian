const {chromium} = require(process.env.HOME + '/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const p = await browser.newPage();
    p.setDefaultTimeout(30000);
    const errors=[], segments=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.goto('http://127.0.0.1:18746/');
    await p.click('#useDemo');
    await p.waitForSelector('#create:enabled');
    const text='小河边的花开了。风从树梢吹过，树叶发出沙沙的声音。\n'.repeat(130).slice(0,3000);
    assert.equal(text.length,3000);
    await p.fill('#script',text+'末');
    await p.click('#create');
    assert.match(await p.innerText('#status'),/超过/);
    assert.equal((await p.inputValue('#script')).length,3001);
    await p.fill('#script',text);
    await p.fill('#context','她正在讲述一段往事。');
    await p.route('**/direct',route=>{
      assert.equal(route.request().postDataJSON().text,text);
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
    assert.equal(segments.join(''),text);
    assert.equal(await p.locator('#chapters button').count(),segments.length);
    assert.match(await p.getAttribute('#save','download'),/完整/);
    await p.locator('#chapters button').last().click();
    assert.ok(await p.locator('#output').evaluate(el=>el.currentTime>90));
    console.log('3000 字逐字一致，分段数',segments.length,'时长',await p.locator('#output').evaluate(el=>el.duration));
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
