const {chromium} = require(process.env.HOME + '/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const warning = (...issues) => ({
  status:'review', transcript:'测试听写',
  issues:issues.map(([kind, characters]) => ({kind, characters, message:kind, start:0}))
});
const incomplete = {status:'incomplete', issues:[], transcript:''};
const unclear = {status:'incomplete', issues:[{kind:'unclear', start:0, message:'未听清'}], transcript:''};

(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(120000);
    const errors = [];
    page.on('pageerror',e => errors.push(e.message));
    await page.goto(process.env.SHENGJIAN_TEST_URL || 'http://127.0.0.1:18746/');
    await page.click('#useDemo');
    await page.waitForSelector('#create:enabled');
    const variants = page.locator('#versions button');
    let reports;
    let generated;
    let inspected;
    let real = true;
    let requests;
    await page.route('**/synthesize', async route => {
      requests.push(route.request().postData());
      if (real) return route.continue();
      if (!reports[requests.length-1]) {
        return route.fulfill({status:500,json:{message:'生成失败'}});
      }
      return route.fulfill({path:'demo/'+Math.min(requests.length,3)+'.wav',contentType:'audio/wav'});
    });
    await page.route('**/inspect', async route => {
      const body = route.request().postDataJSON();
      generated.push(Buffer.from(body.audio,'base64'));
      await route.fulfill({json:reports[inspected++]});
    });
    async function run(input, expectedCalls, selected) {
      reports = input;
      generated = [];
      requests = [];
      inspected = 0;
      await page.click('#create');
      await page.waitForSelector('#create:enabled');
      assert.equal(requests.length,expectedCalls,await page.innerText("#status") + JSON.stringify(errors));
      const bodies = requests.map(raw => JSON.parse(raw));
      for (const [index, body] of bodies.entries()) {
        const {feedback, attempt, baseAudio, baseIndex, gentle, variant, ...original} = body;
        assert.deepEqual(original,bodies[0]);
        if (index>=3) {
          assert.ok(baseAudio);
          assert.equal(attempt,2);
          assert.equal(feedback.length,1);
          assert.ok(Number.isInteger(variant));
        } else if (index) {
          assert.equal(attempt,index+1);
          assert.equal(feedback.length,index);
          for (const issue of input[index-1].issues) assert.ok(feedback.at(-1).includes(issue.kind));
        }
      }
      assert.equal(inspected,input.length);
      if (selected) {
        assert.equal(await variants.nth(selected-1).getAttribute('aria-pressed'),'true');
        assert.match(await variants.nth(selected-1).innerText(),/推荐/);
      } else {
        assert.doesNotMatch(await page.innerText('#versions'),/推荐/);
      }
      console.log(await page.innerText('#status'));
    }
    // Use live synthesis with predictable reports so the second take must win.
    await run([warning(['missing',7]),warning(['pause']),warning(['repeat',2])],3,2);
    assert(!generated[0].equals(generated[1]) && !generated[1].equals(generated[2]));
    for (const i of [1,0,2]) {
      await variants.nth(i).click();
      const download = page.waitForEvent('download');
      await page.click('#save');
      const file = await download;
      assert.equal(file.suggestedFilename(),'声间-AI配音-第'+(i+1)+'版.wav');
      assert(fs.readFileSync(await file.path()).equals(generated[i]));
    }
    console.log('三次真实合成得到不同音频，逐版下载与送检内容一致');
    real = false;
    const scored = (similarity,naturalness,issues=[]) => ({
      status:issues.length ? 'review':'clear',transcript:'示例',issues,
      voice:{similarity,naturalness,notes:[]}
    });
    await run([scored(.32,92), scored(.84,92)],2,2);
    await run([scored(.81,52), scored(.81,85)],2,2);
    await run([scored(.34,95), scored(.55,95), scored(.27,95),scored(.607,95)],4,4);
    await run([scored(.78,72), scored(.78,40), scored(.78,61),scored(.78,70),scored(.78,69),scored(.78,71)],6,1);
    await run([scored(.58,95), scored(.91,70), scored(.40,99),scored(.59,95),scored(.592,95),scored(.593,95),scored(.594,95)],7,7);
    await run([scored(.90,97,warning(['missing',3]).issues), scored(.58,85),
      scored(.97,98,warning(['repeat',1]).issues),scored(.58,85),scored(.58,85),scored(.58,85)],6,2);
    const sad = (similarity,naturalness,state) => ({
      ...scored(similarity,naturalness),emotion:{state,target:'悲伤',heard:state==='match'?'悲伤':'平静'}
    });
    await run([sad(.49,55,'match'),sad(.99,99,'mismatch'),sad(.56,75,'match'),
      sad(.85,80,'uncertain'),sad(.8,73,'match'),sad(.604,78,'match')],6,6);
    for(const raw of requests.slice(3)) {
      const data = JSON.parse(raw);
      assert.deepEqual(data.feedback,[['match','voice']]);
      assert.ok(Buffer.from(data.baseAudio,'base64').equals(generated[2]));
    }
    assert.deepEqual(requests.slice(3).map(raw=>JSON.parse(raw).variant),[0,1,2]);
    assert.equal(JSON.parse(requests[2]).baseIndex,0);
    assert.ok(Buffer.from(JSON.parse(requests[2]).baseAudio,'base64').equals(generated[0]));
    await variants.nth(1).click();
    assert.match(await page.innerText('#adjustment'),/情绪未通过/);
    await run([scored(.23,88),scored(null,99)],2,1);
    await run([scored(null,null)],1,1);
    assert.match(await page.innerText('#verdict'),/部分项目未评估/);
    await run([warning(['missing',10]), warning(['extra',2],['pause']), warning(['different',2])],3,3);
    await run([warning(['missing',2]),incomplete],2,1);
    await run([unclear,unclear,unclear],3,null);
    await run([warning(['repeat',3])],2,1);
    assert.match(await page.innerText('#status'),/重试中断/);
    assert(await page.isVisible('#save'));
    await page.fill('#script','换一句');
    assert(await page.isHidden('#result'));
    assert.equal(await variants.count(),0);
    assert.equal(await page.getAttribute('#save','href'),null);
    assert.deepEqual(errors,[]);
  } finally {
    await browser.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1});
