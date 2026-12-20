const {chromium} = require(process.env.HOME + '/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(480000);
    const errors = [], requests = [];
    page.on('pageerror',e=>{errors.push(e.message);console.log('page error',e.message);});
    page.on('request',req=>{
      if(req.url().endsWith('/synthesize')) requests.push(req.postDataJSON().text);
    });
    await page.goto('http://127.0.0.1:18746/');
    await page.click('#useDemo');
    await page.waitForSelector('#create:enabled');
    const script = '清晨，雨停了。小镇的屋檐下还挂着水珠，石板路上，脚步声由远而近。一个背着书包的孩子穿过小巷，向河边跑去。' +
      '他在桥上停了下来，看见一条木船正从雾里慢慢驶来。船头站着一位老人，正朝他挥手。' +
      '孩子笑了起来，沿着石阶一路跑到岸边。爷爷，你终于回来了！他一边喊，一边接住了老人抛过来的绳子。';
    assert.ok(script.length>120);
    await page.fill('#script',script);
    console.log(await page.innerText('#scriptInfo'));
    await page.click('#create');
    await page.waitForSelector('#create:enabled');
    console.log(await page.innerText('#status'),await page.innerText('#chapters'));
    assert.ok(await page.isVisible('#save'));
    assert.equal([...new Set(requests)].join(''),script);
    const download = page.waitForEvent('download');
    await page.click('#save');
    const file = await download;
    assert.equal(file.suggestedFilename(),'声间-完整配音.wav');
    await file.saveAs('demo/长台词试听.wav');
    const bytes = fs.readFileSync(await file.path());
    assert.equal(bytes.readUInt32LE(40),bytes.length-44);
    console.log(script.length,'字，音频秒数',(bytes.length-44)/48000);
    assert.ok(bytes.length>48000*10);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
