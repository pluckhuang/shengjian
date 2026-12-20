const {chromium} = require(process.env.HOME + '/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(120000);
    const errors = [];
    page.on('pageerror',e => errors.push(e.message));
    await page.goto('http://127.0.0.1:18746/');
    await page.click('#useDemo');
    await page.waitForSelector('#create:enabled');
    await page.click('#sceneDemo');
    await page.selectOption('#emotion','悲伤');
    let n=0;
    const reports=[];
    const voiceOnly = process.argv.includes('--voice-only');
    const initial = voiceOnly ? 'demo/第三版微调.wav' : 'demo/反馈-悲伤-3.wav';
    const previous = fs.readFileSync(initial);
    await page.route('**/synthesize',async route=>{
      n++;
      if(n<=3) return route.fulfill({path:n===3 ? initial : 'demo/反馈-悲伤-'+n+'.wav',contentType:'audio/wav'});
      const body=route.request().postDataJSON();
      if(n===4) assert.ok(Buffer.from(body.baseAudio,'base64').equals(previous));
      if(n===5 || (n===4 && voiceOnly)) {
        assert.ok(body.feedback[0].includes('voice'));
        assert.ok(!body.feedback[0].includes('natural'));
      }
      return route.continue();
    });
    page.on('response',async res=>{
      if(res.url().endsWith('/inspect')) {
        const report=await res.json();
        reports.push(report);
        console.log(report);
      }
    });
    await page.click('#create');
    await page.waitForSelector('#create:enabled');
    const status=await page.innerText('#status');
    console.log(status,await page.innerText('#adjustment'));
    assert.ok(n>=(voiceOnly ? 4 : 5) && n<=7);
    assert.equal(reports.length,n);
    const best=Number(status.match(/推荐第 (\d+) 版/)[1]);
    const chosen=reports[best-1];
    assert.equal(chosen.emotion.state,'match');
    assert.equal(chosen.status,'clear');
    assert.ok(chosen.voice.similarity>reports[2].voice.similarity);
    assert.ok(chosen.voice.naturalness>=75);
    for(const index of [best,3]) {
      await page.locator('#versions button').nth(index-1).click();
      const pending=page.waitForEvent('download');
      await page.click('#save');
      const file=await pending;
      if(index===best) await file.saveAs(voiceOnly ? 'demo/自动调整音色.wav' : 'demo/本轮自动微调.wav');
      else assert.ok(fs.readFileSync(await file.path()).equals(previous));
    }
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
