const {chromium} = require(process.env.HOME + '/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
(async () => {
 const browser = await chromium.launch({channel:'chrome', headless:true,
  args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',
   '--use-file-for-fake-audio-capture='+path.join(__dirname,'demo/1.wav'),'--disable-background-networking']});
 try {
  const p = await browser.newPage({viewport:{width:1280,height:880}});
  const errors = [];
  p.on('pageerror',e => errors.push(e.message));
  p.on('console',m => {if(m.type()==='error')console.log('console',m.text())});
  p.setDefaultTimeout(15000);
  await p.goto('http://127.0.0.1:18746/',{waitUntil:'networkidle'});
  await p.screenshot({path:'.desktop.png', fullPage:true});
  await p.click('#original');
  await p.waitForSelector('#playDemo.playing');
  await p.click('#playDemo');
  await p.click('#create');
  assert((await p.innerText('#status')).includes('请先录音'));
  await p.click('#useDemo');
  await p.waitForSelector('#clear:visible');
  await p.click('#example');
  await p.click('#create');
  await p.waitForSelector('#create:enabled',{timeout:360000});
  await p.waitForSelector('#result:visible',{timeout:80000});
  await p.waitForSelector('#inspection:is([data-state=clear],[data-state=review])',{timeout:95000});
  console.log(await p.innerText('#status'),await p.innerText('#inspection'));
  assert.match(await p.innerText('#similarity'),/0\.\d+/);
  assert.match(await p.innerText('#naturalness'),/分/);
  await p.locator('#result').screenshot({path:'音色和语气.png'});
  await p.click('#comparison summary');
  assert(await p.innerText('#heard'));
  assert.strictEqual(await p.innerText('#expected'),await p.inputValue('#script'));
  await p.screenshot({path:'.review.png',fullPage:true});
  const download = p.waitForEvent('download');
  await p.click('#save');
  const out = await download;
  assert(fs.statSync(await out.path()).size > 48044);
  console.log(out.suggestedFilename());
  await p.click('#clear');
  assert(await p.isHidden('#result'));
  await p.click('#withText');
  const first = p.locator('article').first();
  await first.locator('.mic').click();
  await p.waitForSelector('.mic.active');
  await p.waitForTimeout(5250);
  await first.locator('.mic').click();
  await first.locator('.recorded input').waitFor({state:'visible',timeout:45000});
  console.log('模拟录音',await first.locator('.recorded input').inputValue());
  await p.locator('input[type=file]').nth(1).setInputFiles('demo/2.m4a');
  await p.locator('article').nth(1).locator('.recorded input').waitFor({state:'visible',timeout:45000});
  console.log('文件导入',await p.locator('.recorded input').nth(1).inputValue());
  await p.click('#create');
  assert((await p.innerText('#status')).includes('有权使用'));
  await p.check('#consent');
  await p.fill('#script','窗外的风吹动了树叶，远处传来一阵笑声。');
  await p.click('#create');
  await p.waitForSelector('#create:enabled',{timeout:360000});
  await p.waitForSelector('#result:visible',{timeout:80000});
  await p.waitForSelector('#inspection:is([data-state=clear],[data-state=review])',{timeout:95000});
  console.log('录音和导入混合',await p.innerText('#status'),await p.innerText('#inspection'));
  await p.setViewportSize({width:390,height:844});
  await p.screenshot({path:'.mobile.png',fullPage:true});
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  // Use a known three-sentence WAV against a two-sentence script to test a real inspection warning.
  let retries = 0;
  await p.route('**/synthesize', route => {
    retries++;
    return route.fulfill({path:'demo/source.wav',contentType:'audio/wav'});
  });
  await p.fill('#script','清晨的阳光照进房间，窗外的小鸟已经开始唱歌了。你还记得吗？我们上次来这里，正好赶上下雪。');
  await p.click('#create');
  await p.waitForSelector('#create:enabled',{timeout:360000});
  await p.waitForSelector('#inspection[data-state=review] #issues button',{timeout:95000});
  assert.strictEqual(retries,3);
  assert.strictEqual(await p.locator('#versions button').count(),3);
  assert((await p.innerText('#status')).includes('推荐第 1 版'));
  console.log('遗漏台词的脚本',await p.innerText('#issues'));
  assert((await p.innerText('#issues')).includes('多读'));
  await p.click('#issues button');
  await p.waitForFunction(()=>!document.querySelector('#output').paused && document.querySelector('#output').currentTime>3);
  await p.screenshot({path:'.review-mobile.png',fullPage:true});
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.setViewportSize({width:1280,height:940});
  await p.unroute('**/synthesize');
  // Simulate a synthesizer loop that Whisper alone collapses into one sentence.
  const {execFileSync} = require('node:child_process');
  const loop = execFileSync('.venv/bin/python', ['-c', [
    'from check_inspector import read, RATE, wav_bytes, np',
    'import sys',
    'a = read("1.wav")',
    'prefix = a[:int(2.25 * RATE)]',
    'sys.stdout.buffer.write(wav_bytes(np.r_[prefix,prefix,a]))'
  ].join('\n')]);
  let calls = 0;
  await p.route('**/synthesize', route => {
    calls++;
    if (calls === 1) return route.fulfill({body:loop,contentType:'audio/wav'});
    return route.fulfill({path:'demo/1.wav',contentType:'audio/wav'});
  });
  await p.fill('#script','清晨的阳光照进房间，窗外的小鸟已经开始唱歌了。');
  await p.click('#create');
  await p.waitForSelector('#create:enabled',{timeout:360000});
  assert.strictEqual(calls,2);
  assert((await p.innerText('#status')).includes('推荐第 2 版'));
  assert.strictEqual(await p.getAttribute('#inspection','data-state'),'clear');
  console.log('自动恢复',await p.innerText('#status'));
  await p.locator('#result').screenshot({path:'自动选版示例.png'});
  await p.locator('#versions button').first().click();
  assert((await p.innerText('#issues')).includes('重复'));
  console.log('连续三遍',await p.innerText('#issues'));
  await p.locator('#result').screenshot({path:'检查示例.png'});
  await p.unroute('**/synthesize');
  // The first recording has flat pitch but reads the same line as the second.
  const flat = execFileSync('/Users/pluckh/.pyenv/versions/3.12.12/bin/python3', ['-c', [
    'from check_voice import flatten, decode_audio',
    'from engine import wav_bytes',
    'from scipy.signal import resample_poly',
    'import sys',
    'audio = flatten(decode_audio("demo/3.wav"))',
    'sys.stdout.buffer.write(wav_bytes(resample_poly(audio,3,2)))'
  ].join('\n')]);
  await p.fill('#script','你还记得吗？我们上次来这里，正好赶上下雪。');
  let voiceCalls = 0;
  await p.route('**/synthesize',route=>{
    voiceCalls++;
    return voiceCalls === 1 ? route.fulfill({body:flat,contentType:'audio/wav'}) :
      route.fulfill({path:'demo/3.wav',contentType:'audio/wav'});
  });
  await p.click('#create');
  await p.waitForSelector('#create:enabled',{timeout:360000});
  assert.equal(voiceCalls,2);
  assert.match(await p.innerText('#status'),/推荐第 2 版/);
  await p.locator('#result').screenshot({path:'语气选版.png'});
  await p.locator('#versions button').first().click();
  console.log('抹平语调',await p.innerText('#inspection'));
  assert.equal(await p.locator('#issues button').count(),0);
  assert.match(await p.innerText('#similarity'),/接近/);
  assert.match(await p.innerText('#naturalness'),/需回听/);
  assert.match(await p.innerText('#voiceNotes'),/音高起伏偏小/);
  await p.locator('#result').screenshot({path:'语气回听.png'});
  await p.route('**/inspect',route=>route.abort());
  await p.click('#create');
  await p.waitForSelector('#inspection[data-state=incomplete]');
  assert.strictEqual(voiceCalls,3);
  assert(await p.isHidden('#voiceDetails'));
  assert(await p.isVisible('#save'));
  assert(await p.isHidden('#comparison'));
  assert.strictEqual(await p.locator('#issues button').count(),0);
  console.log('检查中断仍可下载，旧问题已清除');
  assert.deepEqual(errors,[]);
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
