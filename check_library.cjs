const {chromium} = require(process.env.HOME + '/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const path = require('node:path');
const os = require('node:os');

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),'shengjian-test-'));
  const browser = await chromium.launch({channel:'chrome',headless:true});
  let processHandle;
  async function start() {
    processHandle = spawn('.venv/bin/python',['-u','-c',`
import server, voice_library, sys
from pathlib import Path
voice_library.DATABASE = Path(sys.argv[1]) / "voices.sqlite3"
http = server.ThreadingHTTPServer(("127.0.0.1",0),server.Handler)
server.ADDRESS = "127.0.0.1:" + str(http.server_port)
server.URL = "http://" + server.ADDRESS
print(server.URL)
http.serve_forever()
`,directory],{stdio:['ignore','pipe','inherit']});
    const [chunk] = await once(processHandle.stdout,'data');
    return chunk.toString().trim();
  }
  async function stop() {
    if (processHandle && processHandle.exitCode === null && !processHandle.signalCode) {
      processHandle.kill('SIGTERM');
      await once(processHandle,'exit');
    }
  }
  try {
    const p = await browser.newPage();
    const errors=[], requests=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.on('request',r=>{
      if (/\/(synthesize|inspect)$/.test(r.url())) requests.push(r.postDataJSON());
    });
    p.setDefaultTimeout(120000);
    await p.goto(await start());
    await p.locator('input[type=file]').first().setInputFiles(['demo/1.wav','demo/2.m4a']);
    await p.waitForSelector('#count:text("2 / 3")');
    await p.fill('#voiceName','旁白');
    await p.click('#saveVoice');
    assert.match(await p.innerText('#libraryStatus'),/有权使用/);
    await p.check('#consent');
    await p.click('#saveVoice');
    await p.waitForSelector('#savedVoice:visible');
    await p.waitForSelector('#voiceSelect:enabled');
    const id=await p.inputValue('#voiceSelect');
    assert.ok(id);
    await p.click('#newVoice');
    await p.click('#useDemo');
    await p.click('#withText');
    await p.fill('#voiceName','旁白');
    await p.click('#saveVoice');
    await p.waitForSelector('#libraryStatus.error');
    assert.match(await p.innerText('#libraryStatus'),/已被使用/);
    await p.fill('#voiceName','原文版');
    await p.click('#saveVoice');
    await p.waitForSelector('#savedVoice:visible');
    await p.waitForSelector('#voiceSelect:enabled');
    assert.match(await p.innerText('#voiceMeta'),/录音加原文/);
    await stop();
    await p.goto(await start());
    await p.waitForSelector('#voiceSelect:enabled');
    assert.equal(await p.locator('#voiceSelect option').count(),3);
    await p.selectOption('#voiceSelect',id);
    await p.waitForSelector('#voiceSelect:enabled');
    await p.waitForFunction(()=>document.querySelector('#previewVoice').duration>1);
    assert.match(await p.innerText('#voiceMeta'),/2 段录音/);
    p.once('dialog',d=>d.accept('故事旁白'));
    await p.click('#renameVoice');
    await p.waitForSelector('#libraryStatus:text("已重命名")');
    await p.fill('#script','这是从两段录音里提取的声音。我们出发吧。');
    await p.click('#create');
    await p.waitForSelector('#create:enabled');
    assert.ok(await p.isVisible('#save'));
    assert.ok(requests.length>=2);
    assert.ok(requests.every(r=>r.voiceId===id && !r.clips));
    console.log('重启后按 ID 生成并检查',await p.innerText('#status'),await p.innerText('#similarity'));
    await p.screenshot({path:'.library.png',fullPage:true});
    await p.setViewportSize({width:390,height:844});
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    p.once('dialog',d=>d.dismiss());
    await p.click('#deleteVoice');
    assert.equal(await p.inputValue('#voiceSelect'),id);
    p.once('dialog',d=>d.accept());
    await p.click('#deleteVoice');
    await p.waitForSelector('#newReference:visible');
    await p.reload();
    await p.waitForSelector('#voiceSelect:enabled');
    assert.equal(await p.locator('#voiceSelect option').count(),2);
    assert.deepEqual(errors,[]);
    console.log('授权、两种克隆模式、重名、重启、试听、改名、移动布局和删除通过');
  } finally {
    await stop();
    await browser.close();
    fs.rmSync(directory,{recursive:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1});
