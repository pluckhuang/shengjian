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
    p.on('request',r=>{if(r.url().endsWith('/long-audio')) requests.push(r.url());});
    p.setDefaultTimeout(180000);
    const url = await start();
    await p.goto(url+'#long');
    await p.waitForSelector('#longPanel:visible');
    await p.click('#shortTab');
    const fixture = path.join(directory,'long.wav');
    require('node:child_process').execFileSync(process.env.HOME+'/.pyenv/versions/3.12.12/bin/python3',['check_long.py',fixture]);
    await p.locator('article input[type=file]').first().setInputFiles('demo/source.wav');
    await p.waitForSelector('#longTab[aria-selected=true]');
    assert.match(await p.innerText('#longName'),/source.wav/);
    await p.click('#create');
    assert.match(await p.innerText('#status'),/有权使用/);
    assert.equal(requests.length,0);
    await p.click('#shortTab');
    await p.click('#longTab');
    await p.setInputFiles('#longFile',fixture);
    await p.check('#longConsent');
    await p.fill('#script','天已经亮了，我们一起去山里走走吧。');
    await p.click('#create');
    await p.waitForSelector('#create:enabled');
    console.log(await p.innerText('#longStatus'),await p.innerText('#status'));
    assert.ok(await p.isVisible('#save'));
    const n=await p.locator('#fragments audio').count();
    assert.ok(n>0 && n<=3);
    assert.equal(requests.length,1);
    await p.screenshot({path:'.long.png',fullPage:true});
    await p.fill('#longVoiceName','长录音旁白');
    await p.click('#saveLong');
    await p.waitForSelector('#longSaved:text("已保存")');
    await p.waitForSelector('#voiceSelect:enabled',{state:'attached'});
    await p.click('#shortTab');
    assert.equal(await p.locator('#voiceSelect option').count(),2);
    await p.selectOption('#voiceSelect',{label:'长录音旁白'});
    await p.waitForSelector('#voiceSelect:enabled');
    assert.ok(await p.isVisible('#previewVoice'));
    await p.click('#longTab');
    assert.equal(await p.locator('#fragments audio').count(),n);
    await p.setViewportSize({width:390,height:844});
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await p.setInputFiles('#longFile',{name:'bad.wav',mimeType:'audio/wav',buffer:Buffer.from('bad')});
    assert.equal(await p.locator('#fragments audio').count(),0);
    await p.check('#longConsent');
    await p.click('#create');
    await p.waitForSelector('#longStatus.error');
    assert.deepEqual(errors,[]);
    console.log('长录音选段、自动配音、授权、入库、切换、移动布局、错误恢复通过');
  } finally {
    await stop();
    await browser.close();
    fs.rmSync(directory,{recursive:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
