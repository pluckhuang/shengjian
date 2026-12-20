const {chromium} = require(process.env.HOME + '/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(180000);
    const errors = [], requests = [];
    let transcripts = 0;
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', req => {
      if(req.url().endsWith('/transcribe')) transcripts++;
      if(req.url().endsWith('/synthesize') || req.url().endsWith('/inspect')) requests.push(req.postDataJSON());
    });
    await page.goto('http://127.0.0.1:18746/');
    const upload = page.locator('input[type=file]').first();
    await upload.setInputFiles(['demo/1.wav','demo/2.m4a']);
    await page.waitForSelector('#count:text("2 / 3")');
    assert.equal(await page.locator('.recorded input:visible').count(),0);
    await page.fill('#script','这是从两段录音里提取的声音。我们出发吧。');
    await page.click('#create');
    assert.match(await page.innerText('#status'),/有权使用/);
    assert.equal(requests.length,0);
    await page.check('#consent');
    await page.click('#create');
    await page.waitForSelector('#create:enabled');
    console.log(await page.innerText('#status'),await page.innerText('#inspection'));
    assert.ok(requests.length>=2);
    assert.equal(transcripts,0);
    for(const req of requests) {
      assert.equal(req.referenceMode,'audio');
      assert.equal(req.clips.length,2);
      assert.ok(req.clips.every(c=>c.audio && !('text' in c)));
    }
    assert.ok(await page.isVisible('#save'));
    const download=page.waitForEvent('download');
    await page.click('#save');
    const result=await download;
    await result.saveAs('demo/双片段克隆.wav');
    assert.ok(fs.statSync(await result.path()).size>48000);
    await page.screenshot({path:'.audio.png',fullPage:true});
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.click('#withText');
    await page.waitForSelector('#create:enabled');
    assert.equal(transcripts,2);
    assert.equal(await page.locator('.recorded input:visible').count(),2);
    assert.ok(await page.locator('.recorded input').first().inputValue());
    await page.click('#audioOnly');
    assert.equal(await page.locator('.recorded input:visible').count(),0);
    await upload.setInputFiles({name:'bad.wav',mimeType:'audio/wav',buffer:Buffer.from('invalid')});
    await page.waitForSelector('#notice.error');
    assert.equal(await page.innerText('#count'),'2 / 3');
    assert.deepEqual(errors,[]);
    console.log('纯音频批量导入、授权、生成、复核、下载、移动布局、切换模式及无效输入均通过');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
