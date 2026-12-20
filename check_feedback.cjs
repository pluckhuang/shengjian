const {chromium} = require(process.env.HOME + '/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(180000);
    const errors = [];
    page.on('pageerror',e => errors.push(e.message));
    await page.goto('http://127.0.0.1:18746/');
    await page.click('#useDemo');
    await page.waitForSelector('#create:enabled');
    await page.click('#sceneDemo');
    await page.click('#sceneDemo');
    await page.selectOption('#emotion','悲伤');
    const requests = [], changes = [], reports = [];
    page.on('response',async res => {
      if (res.url().endsWith('/synthesize')) {
        const data = res.request().postDataJSON();
        requests.push(data);
        const change = decodeURIComponent(res.headers()['x-adjustment'] || '');
        changes.push(change);
        console.log(requests.length,data.feedback,change);
        fs.writeFileSync('demo/复测反馈-悲伤-'+requests.length+'.wav',await res.body());
      }
      if (res.url().endsWith('/inspect')) {
        const report = await res.json();
        reports.push(report);
        console.log(report);
      }
    });
    await page.click('#create');
    await page.waitForSelector('#create:enabled');
    console.log(await page.innerText('#status'));
    assert.ok(requests.length > 0 && requests.length <= 7);
    assert.equal(reports.length,requests.length);
    for (let i=1;i<requests.length;i++) {
      const body=requests[i];
      assert.equal(body.text,requests[0].text);
      assert.deepEqual(body.clips,requests[0].clips);
      if (i >= 3) {
        assert.equal(body.feedback.length,1);
        assert.ok(body.baseAudio);
        assert.ok(body.feedback[0].includes('match'));
        continue;
      }
      assert.equal(body.feedback.length,i);
      assert.ok(body.feedback.at(-1).includes(reports[i-1].emotion.state));
      if (reports[i-1].emotion.state === 'mismatch') {
        assert.ok(body.feedback.at(-1).includes('heard:' + reports[i-1].emotion.heard));
      }
      assert.ok(changes[i]);
      await page.locator('#versions button').nth(i).click();
      assert.ok((await page.innerText('#adjustment')).includes(changes[i]));
    }
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
