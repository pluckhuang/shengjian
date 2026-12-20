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
    let mood, count, plans = 0;
    page.on('response',async response => {
      if (response.url().endsWith('/direct')) plans++;
      if (response.url().endsWith('/synthesize') && response.ok()) {
        fs.writeFileSync('demo/实测-' + mood + '-' + (++count) + '.wav', await response.body());
      }
      if (response.url().endsWith('/inspect')) console.log(await response.text());
    });
    await page.goto('http://127.0.0.1:18746/');
    await page.click('#useDemo');
    await page.waitForSelector('#create:enabled');
    for (mood of ['喜悦','悲伤']) {
      count = 0;
      await page.click('#sceneDemo');
      if (mood === '喜悦') {
        await page.click('#analyze');
        await page.waitForSelector('#analyze:enabled');
        console.log(await page.innerText('#plan'));
      }
      await page.click('#create');
      await page.waitForSelector('#create:enabled');
      console.log(await page.innerText('#plan'),await page.innerText('#status'),await page.innerText('#moodCompare'),count);
      await page.screenshot({path:'剧情配音-' + mood + '.png', fullPage:true});
      assert.ok((await page.innerText('#plan')).includes('「'+mood+'」'));
      assert.ok(count >= 1 && count <= 7);
      assert.ok(await page.isVisible('#moodReport'));
    }
    assert.equal(plans,2);
    await page.selectOption('#emotion','害怕');
    count = 0;
    mood = '错配';
    await page.route('**/synthesize',route => route.fulfill({path:'demo/剧情-喜悦-3.wav',contentType:'audio/wav'}));
    await page.click('#create');
    await page.waitForSelector('#create:enabled');
    console.log(await page.innerText('#status'),await page.innerText('#moodCompare'));
    assert.equal(count,3);
    assert.equal(plans,2);
    assert.equal(await page.innerText('#match'),'情绪不符');
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
