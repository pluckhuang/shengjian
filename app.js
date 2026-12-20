'use strict';
const $ = id => document.getElementById(id);
const lines = [
  '清晨的阳光照进房间，窗外的小鸟已经开始唱歌了。',
  '走过前面的石桥，沿着小路，就能看见那片竹林。',
  '你还记得吗？我们上次来这里，正好赶上下雪。'
];
const examples = [
  $('script').value,
  '沿着河岸再走一会儿，前面就是我们小时候住过的地方。',
  '等一下，你听见了吗？好像有人在门外叫我的名字。',
  '今天的故事就讲到这里。晚安，明天见。'
];
const clips = [];
let audioOnly = true;
let longMode = false;
let longFile = null;
let fragments = [];
let library = [];
let previewUrl;
let libraryBusy = false;
let locked = false;
let currentRecording;
const maxTakes = 3;
const maxExtra = 4;
const maxStalled = 3;
const takes = [];
let activeTake = null;
let narration = null;
let recommended = null;
let exampleIndex = 0;
const plannedMoods = new Map();
let sceneExample = 0;
const scenes = [
  '女儿推开家门，妈妈看到了失散十年终于平安归来的孩子。她笑着冲过去拥抱女儿。说话人是妈妈。',
  '妈妈守在墓碑旁，手里捧着女儿的骨灰盒，眼泪止不住地往下掉。妈妈对着照片说出这句台词。',
  '他背叛并欺骗了我，今天终于被我堵在门口。我攥紧拳头，冲他大声质问。'
];

const demoPlayer = new Audio();
const canvas = $('wave');
const ctx = canvas.getContext('2d');
let peaks = [];
let waveID = 0;
function draw() {
  const ratio = demoPlayer.currentTime / demoPlayer.duration || 0;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  peaks.forEach((v,i) => {
    ctx.fillStyle = i / peaks.length < ratio ? '#ff825b' : '#e2e9d7';
    const h = Math.max(5, 103 * v);
    ctx.beginPath();
    ctx.roundRect(i * 10, (112 - h) / 2, 5.5, h, 3);
    ctx.fill();
  });
  const seconds = demoPlayer.currentTime || demoPlayer.duration || 0;
  $('duration').textContent = '0:' + String(Math.ceil(seconds)).padStart(2, '0');
  if (!demoPlayer.paused) requestAnimationFrame(draw);
}
async function setDemo(original, play = false) {
  const id = ++waveID;
  const url = original ? '/source.wav' : '/demo.wav';
  $('original').setAttribute('aria-pressed', String(original));
  $('cloned').setAttribute('aria-pressed', String(!original));
  $('caption').textContent = original ? '参考原声来自 Mac 系统朗读，共三段。' : examples[0];
  demoPlayer.src = url;
  if (play) demoPlayer.play().catch(() => $('caption').textContent = '请点播放按钮试听。');
  const data = await (await fetch(url)).arrayBuffer();
  if (id !== waveID) return;
  // Both example WAVs are mono 16-bit PCM with a standard 44-byte header.
  const samples = new Int16Array(data, 44);
  const size = Math.floor(samples.length / 85);
  peaks = Array.from({length:85}, (_,i) => {
    let energy = 0;
    for (let j=i*size;j<(i+1)*size;j++) energy += samples[j] ** 2;
    return Math.sqrt(Math.sqrt(energy / size));
  });
  const peak = Math.max(1, ...peaks);
  peaks = peaks.map(p => p/peak);
  if (demoPlayer.paused) draw();
}
function pauseAudio() {
  demoPlayer.pause();
  document.querySelectorAll('audio').forEach(player => player.pause());
}
document.addEventListener('play', e => {
  if (e.target.tagName !== 'AUDIO') return;
  demoPlayer.pause();
  document.querySelectorAll('audio').forEach(a => { if (a !== e.target) a.pause(); });
}, true);
demoPlayer.onloadedmetadata = () => { if (demoPlayer.paused) draw(); };
demoPlayer.onplay = () => {
  document.querySelectorAll('audio').forEach(a => a.pause());
  $('playDemo').classList.add('playing');
  $('playDemo').setAttribute('aria-label', '暂停示例');
  draw();
};
demoPlayer.onpause = () => {
  $('playDemo').classList.remove('playing');
  $('playDemo').setAttribute('aria-label', '播放示例');
};
demoPlayer.onended = () => { demoPlayer.currentTime = 0; draw(); };
$('playDemo').onclick = () => demoPlayer.paused ? demoPlayer.play() : demoPlayer.pause();
$('original').onclick = () => setDemo(true, true);
$('cloned').onclick = () => setDemo(false, true);
canvas.onclick = e => {
  if (!Number.isFinite(demoPlayer.duration)) return;
  demoPlayer.currentTime = demoPlayer.duration * e.offsetX / canvas.clientWidth;
  if (demoPlayer.paused) draw();
};
setDemo(false).catch(() => $('caption').textContent = '无法读取示例，请重启声间。');

function message(id, text, error=false) {
  $(id).textContent = text;
  $(id).classList.toggle('error', error);
}
function selected() { return clips.filter(c => c.blob); }
function update() {
  $('shortPanel').hidden = longMode;
  $('longPanel').hidden = !longMode;
  $('shortTab').setAttribute('aria-selected', String(!longMode));
  $('longTab').setAttribute('aria-selected', String(longMode));
  for (const el of document.querySelectorAll('.tabs button, #longPanel button, #longPanel input')) el.disabled = locked;
  if (!locked && longMode && !fragments.length) $('action').textContent = '自动选段并克隆';
  const used = selected();
  const sampleOnly = used.length > 0 && used.every(c => c.demo);
  const saved = Boolean($('voiceSelect').value);
  $('rights').hidden = saved || sampleOnly;
  $('newReference').hidden = saved;
  $('savedVoice').hidden = !saved;
  for (const element of document.querySelectorAll('#voiceSelect, #refreshVoices, #savedVoice button, #storeVoice input, #storeVoice button')) {
    element.disabled = locked || libraryBusy;
  }
  $('count').textContent = used.length + ' / 3';
  $('clear').hidden = !used.length;
  $('useDemo').hidden = !!used.length;
  const length = Array.from($('script').value).length;
  $('length').textContent = length + ' 字';
  $('script').classList.toggle('longText',length > 120);
  const plan = planScript($('script').value);
  const batchInfo = plan.batches.length > 1 ? '已自动分为 ' + plan.batches.length + ' 批，' : '';
  message('scriptInfo',length > 120 ?
    batchInfo + '共 ' + plan.parts.length + ' 段。将按顺序配音、检查并合并。' :
    '可直接粘贴全文。超过 3000 字将自动分批。');
  $('audioOnly').disabled = locked;
  $('withText').disabled = locked;
  for (const c of clips) {
    c.text.hidden = audioOnly;
    c.prompt.hidden = Boolean(c.blob) || audioOnly;
  }
  $('refine').disabled = locked;
  $('clear').disabled = locked;
  $('useDemo').disabled = locked;
  for (const el of document.querySelectorAll('article button, article input, #example, #script, #context, #emotion, #sceneDemo, #consent, #create')) el.disabled = locked;
  $('analyze').disabled = locked || !$('context').value.trim() || !$('script').value.trim();
  if (currentRecording) currentRecording.mic.disabled = false;
}
function lock(flag) {
  locked = flag;
  update();
}
function releaseTakes() {
  for (const take of takes) URL.revokeObjectURL(take.url);
  takes.length = 0;
  activeTake = null;
  recommended = null;
}
function invalidate() {
  releaseTakes();
  if (narration?.url) URL.revokeObjectURL(narration.url);
  for (const link of $('batchFiles').querySelectorAll('a')) URL.revokeObjectURL(link.href);
  $('batchFiles').replaceChildren();
  $('batchFiles').hidden = true;
  narration = null;
  $('chapters').replaceChildren();
  $('chapters').hidden = true;
  $('narrationControls').hidden = true;
  $('versions').replaceChildren();
  $('versions').hidden = true;
  $('output').pause();
  $('output').removeAttribute('src');
  $('save').removeAttribute('href');
  $('result').hidden = true;
  $('action').textContent = '生成配音';
  update();
  if (longMode) {
    message('status',fragments.length ? '将使用已选片段生成配音。' : '自动提取人声、生成配音并检查成品。');
    return;
  }
  if ($('voiceSelect').value) {
    message('status','已选择库中声音。输入新台词即可配音。');
    return;
  }
  message('status', !selected().length ? 'AI 会检查台词、音色和语气，有疑点时先试最多 3 版，再按需自动微调最多 4 次。' :
    $('rights').hidden ? '已载入示例。发现疑点会自动重试，先试最多 3 版，再按需自动微调最多 4 次。' : audioOnly ? '录音已就绪。确认授权后即可生成配音。' : '请核对录音原文，确保文字和声音一致。');
}
async function post(endpoint, body) {
  const response = await fetch('/'+endpoint, {method:'POST', headers:{'X-Shengjian':'1'}, body});
  if (!response.ok) throw new Error((await response.json()).message);
  return response;
}
async function referenceData() {
  if (longMode) {
    if (!longFile) throw new Error('请先选择长录音。');
    if (!$('longConsent').checked) throw new Error('请先确认你有权使用这段长录音。');
    if (!fragments.length) await extractLong();
    return {consent:true, referenceMode:'audio', clips:fragments.map(item => ({audio:item.audio}))};
  }
  const voiceId = $('voiceSelect').value;
  if (voiceId) return {voiceId, consent:true};
  const used = selected();
  if (!used.length) throw new Error('请先录音、导入文件或选择库中声音。');
  if (used.some(c => c.demo) && !used.every(c => c.demo)) throw new Error('请删掉剩余的示例，保留同一个人的录音。');
  if (!audioOnly && used.some(c => !c.text.value.trim())) throw new Error('请补全录音对应的原文。');
  if (!$('rights').hidden && !$('consent').checked) throw new Error('请先确认你有权使用这些录音。');
  const recordings = await Promise.all(used.map(async c => ({
    ...(audioOnly ? {} : {text:c.text.value.trim()}), audio:await encode(c.blob)
  })));
  return {clips:recordings, consent:true, referenceMode:audioOnly ? 'audio' : 'transcript'};
}

async function displayVoice(id, changed) {
  $('voiceSelect').value = id;
  if (changed) {
    pauseAudio();
    invalidate();
  }
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  $('previewVoice').removeAttribute('src');
  const voice = library.find(item => item.id === id);
  update();
  if (!voice) return;
  $('voiceMeta').textContent = voice.count + ' 段录音 · ' + (voice.frames/24000).toFixed(1) +
    ' 秒 · ' + (voice.withText ? '录音加原文' : '直接用录音');
  const response = await post('voices', JSON.stringify({action:'preview',id}));
  previewUrl = URL.createObjectURL(await response.blob());
  $('previewVoice').src = previewUrl;
}

async function manageVoices(action, name) {
  if (locked || libraryBusy) return;
  const id = $('voiceSelect').value;
  libraryBusy = true;
  message('libraryStatus','');
  if (action !== 'list') lock(true);
  else update();
  try {
    if (action === 'select') return await displayVoice(id,true);
    if (action === 'new') return await displayVoice('',true);
    const data = {action, id, name};
    if (action === 'save') {
      if (!name) throw new Error('请先填写声音名称。');
      Object.assign(data,await referenceData());
    }
    const response = await post('voices',JSON.stringify(data));
    const result = await response.json();
    library = result.voices;
    const selectedId = library.some(item => item.id === result.id) ? result.id : '';
    $('voiceSelect').replaceChildren(new Option('使用新录音',''),...library.map(item=>new Option(item.name,item.id)));
    if (action === 'save') {
      $('voiceName').value = '';
      for (const c of clips) setClip(c, null, '', false, true);
      for (const take of takes) take.request = {text:take.script, voiceId:selectedId, consent:true, emotion:take.request.emotion};
      if (!takes.length) message('status','声音已就绪，输入新台词即可配音。');
    }
    await displayVoice(selectedId,action === 'delete' || (action === 'list' && id !== selectedId));
    const messages = {save:'声音已保存。下次可直接在声音库选择。',rename:'声音已重命名。',delete:'已从声音库删除。'};
    message('libraryStatus',messages[action] || '');
  } catch (error) {
    message('libraryStatus',error.message,true);
  } finally {
    libraryBusy = false;
    if (action !== 'list') lock(false);
    else update();
  }
}
$('voiceSelect').onchange = () => manageVoices('select');
$('newVoice').onclick = () => manageVoices('new');
$('refreshVoices').onclick = () => manageVoices('list');
$('saveVoice').onclick = () => manageVoices('save',$('voiceName').value.trim());
$('renameVoice').onclick = () => {
  const name = prompt('新的声音名称', $('voiceSelect').selectedOptions[0].text);
  if (name !== null) manageVoices('rename',name.trim());
};
$('deleteVoice').onclick = () => {
  const name = $('voiceSelect').selectedOptions[0].text;
  if (confirm('从本机声音库永久删除「' + name + '」和它的参考录音？此操作无法撤销。')) manageVoices('delete');
};

function setClip(c, blob=null, text='', demo=false, preserveResult=false) {
  c.player.pause();
  if (c.url) URL.revokeObjectURL(c.url);
  c.blob = blob;
  c.demo = demo;
  c.url = blob ? URL.createObjectURL(blob) : '';
  if (blob) c.player.src = c.url;
  else c.player.removeAttribute('src');
  c.text.value = text;
  c.prompt.hidden = !!blob;
  c.recorded.hidden = !blob;
  c.remove.hidden = !blob;
  c.label.textContent = blob ? '重录' : '录音';
  c.name.textContent = (demo ? '示例 ' : '录音 ') + (c.index+1);
  $('consent').checked = false;
  message('notice','');
  if (!preserveResult) invalidate();
}
async function switchMode(direct) {
  if (locked || direct === audioOnly) return;
  audioOnly = direct;
  $('audioOnly').setAttribute('aria-pressed', String(direct));
  $('withText').setAttribute('aria-pressed', String(!direct));
  $('modeHint').textContent = direct
    ? '导入同一个人的 1 至 3 段清晰录音，无需提供原文。建议每段 4 至 8 秒。'
    : '可以照读提示，也可导入录音。本机会转写原文，请核对后再生成。';
  invalidate();
  message('notice','');
  if (direct) return;
  lock(true);
  try {
    for (const c of selected()) {
      if (c.text.value.trim()) continue;
      message('notice','正在本机转写录音…');
      c.text.value = (await (await post('transcribe', c.blob)).json()).message;
    }
    const missing = selected().some(c => !c.text.value.trim());
    message('notice', missing ? '有录音未能转写，请补充原文或切回直接用录音。' : '', missing);
  } catch (err) { message('notice',err.message,true); }
  finally { lock(false); }
}
$('audioOnly').onclick = () => switchMode(true);
$('withText').onclick = () => switchMode(false);

async function accept(c, files) {
  const targets = [c, ...clips.filter(item => item !== c && !item.blob)];
  if (files.length > targets.length) {
    return message('notice','位置不足，请减少文件数量或先删除不用的录音。',true);
  }
  lock(true);
  try {
    const ready = [];
    for (const blob of files) {
      if (blob.size > 8000000) throw new Error('请导入小于 8 MB 的文件。');
      message('notice',audioOnly ? '正在检查录音格式和时长…' : '正在本机转写录音…');
      const response = await post(audioOnly ? 'validate' : 'transcribe', blob);
      const text = audioOnly ? '' : (await response.json()).message;
      ready.push({blob,text});
    }
    ready.forEach(({blob,text},i) => setClip(targets[i],blob,text));
    if (!audioOnly && ready.some(item => !item.text)) {
      message('notice','有录音未能转写，请填写原文或切回直接用录音。',true);
    }
  } catch (err) {
    if (files.length === 1 && (files[0].size > 8000000 || err.message.includes('超过了 12 秒'))) {
      selectLongFile(files[0]);
    } else {
      message('notice',err.message,true);
    }
  } finally { lock(false); }
}
async function record(c) {
  if (currentRecording === c) {
    c.stop();
    return;
  }
  if (locked) return;
  pauseAudio();
  lock(true);
  let stream;
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error();
    message('notice','请允许浏览器使用麦克风。');
    stream = await navigator.mediaDevices.getUserMedia({audio:true});
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    const start = performance.now();
    let timer;
    c.stop = () => {
      clearInterval(timer);
      if (recorder.state !== 'inactive') recorder.stop();
      stream.getTracks().forEach(track => track.stop());
    };
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      clearInterval(timer);
      stream.getTracks().forEach(track => track.stop());
      currentRecording = null;
      c.mic.classList.remove('active');
      c.label.textContent = c.blob ? '重录' : '录音';
      accept(c,[new Blob(chunks,{type:recorder.mimeType})]);
    };
    recorder.start();
    currentRecording = c;
    c.mic.classList.add('active');
    c.label.textContent = '停止 0s';
    update();
    message('notice','正在录音。读完点停止，最长 12 秒。');
    timer = setInterval(() => {
      const elapsed = (performance.now()-start) / 1000;
      c.label.textContent = '停止 '+ Math.floor(elapsed)+'s';
      if (elapsed >= 11.9) c.stop();
    },100);
  } catch {
    stream?.getTracks().forEach(track => track.stop());
    message('notice','麦克风不可用。请在浏览器中允许录音，或导入 WAV、MP3、M4A 文件。',true);
    lock(false);
  }
}
lines.forEach((line,index) => {
  const row = $('clip').content.firstElementChild.cloneNode(true);
  const find = sel => row.querySelector(sel);
  const c = {index, name:find('.name'), player:find('audio'), text:find('[type=text]'),
    prompt:find('.prompt'), recorded:find('.recorded'), mic:find('.mic'),
    label:find('.mic span'), remove:find('.remove')};
  c.name.textContent = '录音 ' + (index+1);
  c.prompt.textContent = line;
  c.text.setAttribute('aria-label', '录音 '+(index+1)+' 原文');
  c.text.oninput = invalidate;
  const upload = find('[type=file]');
  find('.upload').onclick = () => upload.click();
  upload.onchange = () => {
    const files = Array.from(upload.files);
    if (files.length && !locked) accept(c,files);
    upload.value = '';
  };
  c.remove.onclick = () => setClip(c);
  c.mic.onclick = () => record(c);
  clips.push(c);
  $('clips').append(row);
});
$('useDemo').onclick = async () => {
  lock(true);
  try {
    const blobs = await Promise.all(clips.map(async c => {
      const response = await fetch('/take'+(c.index+1)+'.wav');
      if (!response.ok) throw new Error('无法读取示例录音。');
      return response.blob();
    }));
    clips.forEach((c,i) => setClip(c,blobs[i],lines[i],true));
  } catch(err) { message('notice',err.message,true); }
  finally { lock(false); }
};
$('clear').onclick = () => { clips.forEach(c => setClip(c)); };
function changeScene() {
  plannedMoods.clear();
  invalidate();
  message('plan', $('emotion').value ? '将按你指定的「' + $('emotion').value + '」配音和检查。' : '');
}

$('script').oninput = changeScene;
$('context').oninput = changeScene;
$('emotion').onchange = changeScene;
$('sceneDemo').onclick = () => {
  $('script').value = '你终于回来了，我一直在等你。';
  $('context').value = scenes[sceneExample];
  sceneExample = (sceneExample + 1) % scenes.length;
  $('emotion').value = '';
  $('sceneDemo').textContent = '换一段剧情';
  changeScene();
};

async function readScene(plan, index) {
  if ($('emotion').value) return $('emotion').value;
  const context = $('context').value.trim();
  if (!context) return null;
  const label = plan.batches.length > 1 ? '第 ' + (index+1) + ' / ' + plan.batches.length + ' 批 · ' : '';
  if (!plannedMoods.has(index)) {
    message('plan',label + '正在本机分析角色和剧情…');
    try {
      const reply = await post('direct', JSON.stringify({context, text:plan.batches[index]}));
      plannedMoods.set(index, await reply.json());
    } catch (err) {
      message('plan',label + err.message,true);
      throw err;
    }
  }
  const mood = plannedMoods.get(index);
  message('plan',label + '建议用「' + mood.emotion + '」配音。' + mood.reason);
  return mood.emotion;
}

$('analyze').onclick = async () => {
  if ($('emotion').value) {
    $('emotion').value = '';
    changeScene();
  }
  lock(true);
  try {
    const plan = planScript($('script').value);
    for (let i=0; i<plan.batches.length; i++) await readScene(plan,i);
    if (plan.batches.length > 1) {
      message('plan',plan.batches.map((_,i)=>'第 ' + (i+1) + ' 批 · ' + plannedMoods.get(i).emotion).join('，'));
    }
  }
  catch { /* readScene already displayed the error. */ }
  finally { lock(false); }
};
$('example').onclick = () => {
  exampleIndex = (exampleIndex + 1) % examples.length;
  $('script').value = examples[exampleIndex];
  changeScene();
};
function encode(blob) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error('无法读取录音。'));
    reader.readAsDataURL(blob);
  });
}
// Working thresholds for comparing takes, not probabilities or listener ratings.
const similarityCutoff = 0.60;
const naturalnessCutoff = 75;

function voiceWarnings(voice) {
  const warnings = [];
  if (Number.isFinite(voice?.similarity) && voice.similarity < similarityCutoff) {
    warnings.push('音色差异较大');
  }
  if (Number.isFinite(voice?.naturalness) && voice.naturalness < naturalnessCutoff) {
    warnings.push('语气需回听');
  }
  return warnings;
}

function hasBothScores(voice) {
  return Number.isFinite(voice?.similarity) && Number.isFinite(voice?.naturalness);
}

function showVoice(voice) {
  $('voiceDetails').hidden = !voice;
  if (!voice) return;
  const {similarity, naturalness, notes = [], reason} = voice;
  $('similarity').textContent = Number.isFinite(similarity)
    ? (similarity >= similarityCutoff ? '接近' : '差异较大') + ' · ' + similarity.toFixed(3)
    : '暂无法评估';
  $('naturalness').textContent = Number.isFinite(naturalness)
    ? (naturalness >= naturalnessCutoff ? '较自然' : '需回听') + ' · ' + naturalness + ' 分'
    : '暂无法评估';
  const details = [];
  if (reason) details.push(reason);
  if (notes.length) details.push(notes.join('、'));
  else if (Number.isFinite(naturalness)) {
    details.push(naturalness >= naturalnessCutoff
      ? '音高起伏、轻重和节奏未见明显异常' : '整体语调和节奏与原声有差异');
  }
  $('voiceNotes').textContent = details.length ? details.join('。') + '。' : '';
}

function moodWarning(report) {
  const state = report.emotion?.state;
  return state === 'uncertain' || state === 'mismatch';
}

function showMood(emotion) {
  $('moodReport').hidden = !emotion;
  if (!emotion) return;
  const {state, target, heard} = emotion;
  const labels = {match:'符合预期', mismatch:'情绪不符', uncertain:'判断不确定', unavailable:'暂无法评估'};
  $('match').textContent = labels[state];
  $('moodCompare').textContent = '目标是「' + target + '」。' +
    (state === 'unavailable' ? '无法识别成品情绪，请回听。' :
     state === 'uncertain' ? '声音中的情绪不够明确，请回听。' : '检查员听到的是「' + heard + '」。');
}

function showReview(report, script) {
  const panel = $('inspection');
  showVoice(report?.voice);
  showMood(report?.emotion);
  if (!report) {
    panel.dataset.state = 'pending';
    $('verdict').textContent = '正在检查…';
    $('guidance').textContent = '正在本机核对台词、音色和语气。你可以先试听。';
    $('comparison').hidden = true;
    $('issues').replaceChildren();
    return;
  }
  const warnings = voiceWarnings(report.voice);
  if (moodWarning(report)) warnings.push('情绪需回听');
  const incomplete = report.status === 'incomplete';
  const partial = (report.voice && !hasBothScores(report.voice)) || report.emotion?.state === 'unavailable';
  const clear = report.status === 'clear' && !report.issues.length && !warnings.length;
  if (incomplete) {
    panel.dataset.state = 'incomplete';
    $('verdict').textContent = '未完成检查';
    $('guidance').textContent = '未能完整核对台词，请手动试听。配音仍可下载。';
  } else if (clear) {
    panel.dataset.state = partial ? 'partial' : 'clear';
    $('verdict').textContent = partial ? '部分项目未评估' : '未发现明显问题';
    $('guidance').textContent = '台词核对通过。语气是否符合情境，请试听确认。';
  } else {
    panel.dataset.state = 'review';
    $('verdict').textContent = (report.issues.length + warnings.length) + ' 处建议回听';
    $('guidance').textContent = report.issues.length
      ? '点时间回听台词和节奏疑点。听写有时会出错。'
      : '台词核对通过。建议对比试听不同版本。';
  }
  $('issues').replaceChildren();
  for (const issue of report.issues) {
    const item = document.createElement('li');
    const jump = document.createElement('button');
    const seconds = Math.floor(issue.start);
    jump.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2,'0');
    jump.setAttribute('aria-label', '回听第 ' + issue.start.toFixed(1) + ' 秒附近的配音');
    jump.onclick = async () => {
      const player = $('output');
      player.currentTime = Math.max(0, issue.start - 0.8);
      try {
        await player.play();
      } catch {
        message('status','请点击播放器上的播放按钮。',true);
      }
    };
    const description = document.createElement('span');
    description.textContent = issue.message;
    item.append(jump, description);
    $('issues').append(item);
  }
  $('comparison').hidden = !report.transcript;
  $('expected').textContent = script;
  $('heard').textContent = report.transcript;
}

async function reviewAudio(audio, request) {
  try {
    const body = JSON.stringify({...request, audio:await encode(audio)});
    const response = await post('inspect',body);
    const report = await response.json();
    if (['clear','review','incomplete'].includes(report.status) && Array.isArray(report.issues)) {
      return report;
    }
  } catch {
    // Keep the playable take if local recognition is unavailable.
  }
  return {status:'incomplete', issues:[], transcript:''};
}

function qualityRank(report) {
  if (report.status === 'incomplete') return null;
  let affected = 0;
  for (const issue of report.issues) {
    if (issue.kind === 'fast' || issue.kind === 'pause') continue;
    // A spectral repeat may not have a corresponding word in the transcript.
    affected += issue.characters ?? 1;
  }
  const {voice} = report;
  const passed = report.status === 'clear' && !report.issues.length &&
    !voiceWarnings(voice).length && !moodWarning(report) && report.emotion?.state !== 'unavailable';
  const complete = hasBothScores(voice);
  // Prefer correct lines, then full passes. Compare only measured qualities.
  let quality = complete ? (100 * voice.similarity + voice.naturalness) / 2 : 0;
  if (report.emotion) {
    // A confident match should help without rewarding a completely different voice.
    const bonus = {match:30, uncertain:8, mismatch:0, unavailable:0};
    quality = quality * .7 + (bonus[report.emotion.state] || 0);
  }
  return [affected, complete ? 0 : 1, passed ? 0 : 1, 10 * report.issues.length - quality];
}

function chooseTake() {
  let best = null;
  let bestRank = null;
  for (const take of takes) {
    if (!take.report || take.rejected) continue;
    const rank = qualityRank(take.report);
    if (!rank) continue;
    const difference = bestRank ? rank.findIndex((value, i) => value !== bestRank[i]) : -1;
    if (!best || (difference >= 0 && rank[difference] < bestRank[difference])) {
      best = take;
      bestRank = rank;
    }
  }
  return best;
}

function takeLabel(take) {
  if (!take.report) return '检查中';
  if (take.rejected) return '微调未通过';
  if (take.report.status === 'incomplete') return '未核实';
  if (moodWarning(take.report)) return take.report.emotion.state === 'mismatch' ? '情绪不符' : '情绪待确认';
  if (take.report.emotion?.state === 'unavailable') return '情绪未评估';
  const warnings = voiceWarnings(take.report.voice);
  if (!take.report.issues.length) {
    if (warnings.length) return warnings.length === 1 ? warnings[0] : '音色和语气';
    return hasBothScores(take.report.voice) ? '未见异常' : '台词通过';
  }
  const kinds = {
    missing:'漏读', extra:'多读', different:'读音差异', repeat:'重复',
    pause:'停顿', fast:'过快', unclear:'未听清'
  };
  const issues = take.report.issues;
  const count = issues.length + warnings.length;
  return count === 1 ? kinds[issues[0].kind] || '需回听' : count + ' 处疑点';
}

function renderVersions() {
  $('versions').hidden = takes.length < 2;
  $('versions').replaceChildren();
  for (const take of takes) {
    const button = document.createElement('button');
    button.setAttribute('aria-pressed', String(take === activeTake));
    const name = document.createElement('strong');
    name.textContent = '第 ' + take.number + ' 版' + (take === recommended ? ' · 推荐' : '');
    const label = document.createElement('span');
    label.textContent = takeLabel(take);
    button.append(name, label);
    button.onclick = () => selectTake(take);
    $('versions').append(button);
  }
}

function selectTake(take) {
  if (activeTake !== take) {
    activeTake = take;
    $('output').pause();
    $('output').src = take.url;
    $('save').href = take.url;
    $('comparison').open = false;
  }
  $('save').download = takes.length > 1 ? '声间-AI配音-第' + take.number + '版.wav' : '声间-AI配音.wav';
  $('result').hidden = false;
  renderVersions();
  $('refine').hidden = !canRefine(take);
  $('adjustment').hidden = !take.adjustment && !take.rejected;
  $('adjustment').textContent = take.adjustment ? '根据第 ' + (take.number - 1) + ' 版反馈调整：' + take.adjustment + '。' : '';
  if (take.base) {
    $('adjustment').textContent = '沿用第 ' + take.base.number + ' 版录音，' + take.adjustment + '。';
  }
  if (take.rejected) $('adjustment').textContent += take.rejected + '，未替换推荐版。';
  showReview(take.report, take.script);
}

function feedbackCodes({issues, voice, emotion}) {
  const codes = new Set(issues.map(issue => issue.kind));
  if (emotion && emotion.state !== 'unavailable') codes.add(emotion.state);
  if (emotion?.state === 'mismatch' && emotion.heard) codes.add('heard:' + emotion.heard);
  if (Number.isFinite(voice?.similarity) && voice.similarity < similarityCutoff) codes.add('voice');
  if (Number.isFinite(voice?.naturalness) && voice.naturalness < naturalnessCutoff) {
    codes.add('natural');
    const noteCodes = {
      '音高起伏偏小':'flat', '轻重变化偏少':'flat', '音高变化比原声明显':'excess',
      '语速偏快':'fast', '语速偏慢':'slow', '有较长或不合句意的停顿':'pause'
    };
    for (const note of voice.notes || []) {
      if (noteCodes[note]) codes.add(noteCodes[note]);
    }
  }
  return [...codes];
}

function canRefine(take) {
  const report = take?.report;
  return report?.status === 'clear' && !report.issues.length &&
    (!report.emotion || report.emotion.state === 'match') &&
    voiceWarnings(report.voice).length > 0;
}

function regression(base, report) {
  if (!base) return '';
  const before = base.report;
  if (report.status !== 'clear' || report.issues.length) return '台词或节奏未通过复核';
  if (before.emotion && report.emotion?.state !== 'match') return '原有情绪未通过复核';
  for (const [key, threshold, name] of [
    ['similarity', similarityCutoff, '音色'],
    ['naturalness', naturalnessCutoff, '自然度']
  ]) {
    const oldScore = before.voice?.[key];
    const score = report.voice?.[key];
    if (!Number.isFinite(oldScore)) continue;
    if (!Number.isFinite(score)) return name + '无法复核';
    if (score < Math.min(oldScore, threshold)) return name + '退步';
  }
  return '';
}

async function produceTake(request, feedback, base, variant) {
  const number = takes.length + 1;
  const body = {...request};
  if (feedback.length) Object.assign(body, {attempt:feedback.length + 1, feedback});
  if (base) {
    if (variant !== undefined) body.variant = variant;
    body.baseAudio = await encode(base.audio);
    body.baseIndex = feedback.length === 1 ? 0 : base.number - 1;
    body.gentle = takes.some(t => t.base === base) || Boolean(base.base);
  }
  const result = await post('synthesize', JSON.stringify(body));
  const audio = await result.blob();
  const adjustment = decodeURIComponent(result.headers.get('X-Adjustment') || '');
  const take = {number, script:request.text, request, adjustment, audio, base,
    url:URL.createObjectURL(audio), report:null};
  takes.push(take);
  if (!narration) selectTake(activeTake || take);
  if (!narration && number === 1) $('result').scrollIntoView({block:'nearest',behavior:'smooth'});
  $('action').textContent = '正在复核第 ' + number + ' 版…';
  message('status','正在检查第 ' + number + ' 版。' + (narration ? '' : '你可以先试听或下载。'));
  take.report = await reviewAudio(audio, request);
  if (request.emotion && !take.report.emotion) {
    take.report.emotion = {target:request.emotion,state:'unavailable'};
  }
  take.rejected = regression(base, take.report);
  if (base && !take.rejected && variant !== undefined) {
    const old = base.report.voice;
    const next = take.report.voice;
    if (next.naturalness < old.naturalness || next.similarity < old.similarity) {
      take.rejected = '音色或自然度退步';
    } else if (!(old.similarity < similarityCutoff && next.similarity > old.similarity) &&
               !(old.naturalness < naturalnessCutoff && next.naturalness > old.naturalness)) {
      take.rejected = '未达标项没有改善';
    }
  }
  if (!narration) selectTake(activeTake);
  return take;
}

async function generateTakes(request) {
  const feedback = [];
  for (let number = 1; number <= maxTakes; number++) {
    const best = chooseTake();
    const base = canRefine(best) ? best : null;
    $('action').textContent = '第 ' + number + ' / ' + maxTakes + (base ? ' 版 · 正在微调…' : ' 版 · 正在生成…');
    if (base) message('status', '沿用第 ' + base.number + ' 版录音，只微调未达标项。');
    else if (number > 1) message('status', '正在根据上一版的检查意见重新配音。');
    const take = await produceTake(request, feedback, base);
    feedback.push(feedbackCodes(take.report));
    if (take.report.status === 'incomplete' && !take.report.issues.length) return;
    if (base && (!hasBothScores(take.report.voice) || take.report.emotion?.state === 'unavailable')) return;
    if (!take.rejected && !take.report.issues.length && !voiceWarnings(take.report.voice).length && !moodWarning(take.report)) return;
  }
  let stalled = 0;
  for (let round = 1; round <= maxExtra; round++) {
    const base = chooseTake();
    if (!canRefine(base) || !hasBothScores(base.report.voice)) return;
    const flags = feedbackCodes(base.report);
    const targets = voiceWarnings(base.report.voice);
    const goal = targets.length === 2 ? '音色和自然度' : flags.includes('voice') ? '音色' : '自然度';
    $('action').textContent = '自动微调 ' + round + ' / ' + maxExtra;
    message('status', '以第 ' + base.number + ' 版为基础，只调整' + goal + '。');
    const candidate = await produceTake(request, [flags], base, stalled);
    if (!hasBothScores(candidate.report.voice) || candidate.report.status === 'incomplete' ||
        candidate.report.emotion?.state === 'unavailable') return '复核未完成，已停止自动微调。';
    if (!candidate.rejected && !canRefine(candidate)) return;
    stalled = candidate.rejected ? stalled + 1 : 0;
    if (stalled >= maxStalled) return '连续三次没有改善，已停止微调。';
  }
  return '已完成四次额外微调。';
}

$('refine').onclick = async () => {
  const base = activeTake;
  if (locked || !canRefine(base)) return;
  if (longMode ? !$('longConsent').checked : (!$('rights').hidden && !$('consent').checked)) {
    return message('status','请先确认录音授权。',true);
  }
  pauseAudio();
  lock(true);
  $('action').textContent = '正在微调第 ' + base.number + ' 版…';
  try {
    const take = await produceTake(base.request, [feedbackCodes(base.report)], base);
    recommended = chooseTake();
    selectTake(recommended || base);
    const outcome = take.rejected || (recommended === take ? '微调版通过原有达标项复核' : '微调版未优于推荐版');
    message('status', outcome + '。推荐第 ' + activeTake.number + ' 版。原版仍可试听和下载。');
  } catch (error) {
    message('status', '微调未完成，原版已保留。' + error.message, true);
  } finally {
    lock(false);
    $('action').textContent = '重新生成配音';
  }
};

function finishTakes(error, stopReason) {
  if (!takes.length) {
    message('status',error || '未能生成配音，请重试。',true);
    return;
  }
  recommended = chooseTake();
  selectTake(recommended || takes[0]);
  const last = takes[takes.length - 1];
  const interrupted = !last.report || (last.report.status === 'incomplete' && !last.report.issues.length);
  let summary = stopReason || '';
  if (error) summary = '重试中断，已保留生成的版本。' + error;
  else if (interrupted) summary = '检查中断，已停止重试。';
  if (!recommended) {
    summary += '没有能完整核对的版本，请手动试听。';
  } else if (takes.length > 1) {
    summary += '共生成 ' + takes.length + ' 版，推荐第 ' + recommended.number + ' 版。';
    if (recommended.report.emotion && recommended.report.emotion.state !== 'match') {
      summary += '推荐版的情绪尚未确认符合剧情，请回听。';
    } else if (recommended.report.issues.length || voiceWarnings(recommended.report.voice).length) {
      const voice = recommended.report.voice;
      summary += canRefine(recommended) && voice.similarity < similarityCutoff && Number.isFinite(voice.similarity)
        ? '音色相似度 ' + voice.similarity.toFixed(3) + '，仍低于 0.60。请回听。' : '仍有疑点，请回听。';
    } else if (hasBothScores(recommended.report.voice)) {
      summary += recommended.report.emotion ? '台词、音色、语气和情绪均通过检查。' : '台词、音色和语气均通过检查。';
    } else {
      summary += '音色或语气请试听确认。';
    }
  } else if (!error) {
    summary = recommended.report.emotion?.state === 'unavailable' ? '未能判断情绪，请试听确认。' :
      hasBothScores(recommended.report.voice)
      ? '首版未发现明显问题，无需重试。' : '首版台词通过，音色或语气请试听确认。';
  }
  message('status', summary, Boolean(error || interrupted));
}

$('create').onclick = async () => {
  if (!/[\p{L}\p{N}]/u.test($('script').value)) return message('status','请先输入配音台词。',true);
  const plan = planScript($('script').value);
  const {parts} = plan;
  let reference;
  lock(true);
  pauseAudio();
  try { reference = await referenceData(); }
  catch (error) {
    lock(false);
    return message('status',error.message,true);
  }
  invalidate();
  message('status','AI 会核对台词、音色和语气，先试最多 3 版，再按需自动微调最多 4 次。');
  const start = performance.now();
  let error = '';
  let stopReason;
  try {
    if (parts.length > 1) {
      narration = {request:reference,...plan,completed:[],batchStart:0,url:null};
      await runNarration();
      return;
    }
    const emotion = await readScene(plan,0);
    const request = {text:parts[0], ...reference};
    if (emotion) request.emotion = emotion;
    stopReason = await generateTakes(request);
  } catch(err) {
    error = err.message;
  } finally {
    lock(false);
    if (!narration) {
      $('action').textContent = takes.length ? '重新生成配音' : '生成配音';
      finishTakes(error, stopReason);
      if (takes.length) $('status').textContent += '用时 ' + ((performance.now()-start)/1000).toFixed(1) + ' 秒。';
    }
  }
};
update();
manageVoices('list');

function switchTab(isLong) {
  if (longMode === isLong) return;
  pauseAudio();
  longMode = isLong;
  history.replaceState(null, '', isLong ? '#long' : location.pathname);
  invalidate();
}
$('shortTab').onclick = () => switchTab(false);
$('longTab').onclick = () => switchTab(true);
for (const tab of [$('shortTab'),$('longTab')]) {
  tab.onkeydown = event => {
    if (!['ArrowLeft','ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    switchTab(!longMode);
    $(longMode ? 'longTab' : 'shortTab').focus();
  };
}
function selectLongFile(file) {
  if (!file) return;
  switchTab(true);
  pauseAudio();
  for (const item of fragments) URL.revokeObjectURL(item.url);
  fragments = [];
  $('fragments').replaceChildren();
  $('longStore').hidden = true;
  $('longConsent').checked = false;
  $('longVoiceName').value = '';
  $('longSaved').textContent = '';
  longFile = file.size <= 256000000 ? file : null;
  $('longName').textContent = longFile ? (file.name || '麦克风录音') + ' · 更换' : '选择长录音';
  message('longStatus',longFile ? '确认授权后，点击「自动选段并克隆」。原文件只在本机临时处理。' :
    '录音超过 256 MB，请换一个较小的文件。',!longFile);
  invalidate();
}
$('pickLong').onclick = () => $('longFile').click();
$('longFile').onchange = () => {
  selectLongFile($('longFile').files[0]);
  $('longFile').value = '';
};
function formatTime(seconds) {
  const ticks = Math.round(seconds*10);
  return Math.floor(ticks/600) + ':' + String(Math.floor(ticks/10)%60).padStart(2,'0') + '.' + ticks%10;
}
async function extractLong() {
  $('action').textContent = '正在分析长录音…';
  message('longStatus','正在检测人声、过滤静音和杂音、比对音色。长文件可能需要几分钟。');
  try {
    const response = await fetch('/long-audio',{method:'POST',body:longFile,
      headers:{'X-Shengjian':'1','X-Voice-Consent':'1'}});
    const data = await response.json();
    if (!response.ok) throw new Error(data.message);
    const rows = document.createDocumentFragment();
    fragments = data.clips.map((item,index) => {
      const bytes = Uint8Array.from(atob(item.audio), ch=>ch.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], {type:'audio/wav'}));
      const row = document.createElement('article');
      const label = document.createElement('strong');
      label.textContent = '片段 ' + (index+1) + '　' + formatTime(item.start) + ' – ' + formatTime(item.end);
      const player = document.createElement('audio');
      player.controls = true;
      player.src = url;
      player.setAttribute('aria-label','试听片段 ' + (index+1));
      row.append(label, player);
      rows.append(row);
      return {...item,url};
    });
    $('fragments').replaceChildren(rows);
    $('longStore').hidden = false;
    const total = fragments.reduce((sum,item)=>sum+item.end-item.start,0);
    message('longStatus','原录音 ' + formatTime(data.duration) + '，选出 ' + fragments.length + ' 段，共 ' + total.toFixed(1) + ' 秒。');
  } catch (error) {
    message('longStatus',error.message,true);
    throw error;
  }
}
$('saveLong').onclick = async () => {
  const name = $('longVoiceName').value.trim();
  if (!name) return message('longSaved','请先填写声音名称。',true);
  lock(true);
  try {
    const reference = await referenceData();
    await post('voices', JSON.stringify({action:'save',name,...reference}));
    message('longSaved','已保存「' + name + '」，可在「短录音与声音库」中选择。');
    $('longVoiceName').value = '';
  } catch (error) {
    message('longSaved',error.message,true);
    return;
  } finally { lock(false); }
  await manageVoices('list');
};

if (location.hash === '#long') switchTab(true);

function showChapter(part) {
  const issues = part.report.issues.map(issue => ({
    ...issue, start:part.offset + Math.max(0, issue.start - part.trim)
  }));
  showReview({...part.report,issues}, part.text);
  for (const button of $('chapters').children) {
    button.setAttribute('aria-pressed', String(button === part.button));
  }
}

function publishBatch(job, batch) {
  const start = job.batchStart;
  const segments = job.completed.slice(start);
  const link = document.createElement('a');
  link.download = '声间-第' + (batch+1) + '批.wav';
  link.href = URL.createObjectURL(joinSegments(segments));
  link.textContent = '下载第 ' + (batch+1) + ' 批';
  $('batchFiles').append(link);
  $('batchFiles').hidden = false;
  job.batchStart = job.completed.length;
}

function renderNarration() {
  const {completed,parts} = narration;
  if (!completed.length) return true;
  const complete = completed.length === parts.length;
  const combined = joinSegments(completed);
  if (narration.url) URL.revokeObjectURL(narration.url);
  if (!combined) {
    $('result').hidden = true;
    return false;
  }
  narration.url = URL.createObjectURL(combined);
  $('output').src = narration.url;
  $('save').href = narration.url;
  $('save').download = complete ? '声间-完整配音.wav' : '声间-前' + completed.length + '段.wav';
  $('result').hidden = false;
  $('adjustment').hidden = true;
  $('refine').hidden = true;
  $('chapters').hidden = false;
  $('chapters').replaceChildren();
  for (const [i,part] of completed.entries()) {
    const button = document.createElement('button');
    part.button = button;
    const prefix = narration.batches.length > 1 ? '第 ' + (narration.batchOf[i]+1) + ' 批 · ' : '';
    button.textContent = prefix + '第 ' + (i+1) + ' 段 · ' + formatTime(part.offset) + ' · ' + part.label +
      '　' + part.text.slice(0,18) + (part.text.length>18 ? '…' : '');
    button.title = part.text;
    button.onclick = () => {
      showChapter(part);
      $('output').currentTime = part.offset;
      $('output').play().catch(()=>message('status','请点击播放器试听。'));
    };
    $('chapters').append(button);
  }
  showChapter(completed.find(part=>part.label!=='未见异常') || completed[0]);
  return true;
}

async function runNarration() {
  const job = narration;
  job.pause = false;
  job.running = true;
  $('narrationControls').hidden = false;
  $('pauseScript').textContent = '本段完成后暂停';
  $('pauseScript').disabled = false;
  let error = '';
  try {
    while (job.completed.length < job.parts.length && !job.pause) {
      const index = job.completed.length;
      const text = job.parts[index];
      const batch = job.batchOf[index];
      const prefix = job.batches.length > 1 ? '第 ' + (batch+1) + ' / ' + job.batches.length + ' 批 · ' : '';
      $('progress').textContent = prefix + '第 ' + (index+1) + ' / ' + job.parts.length + ' 段';
      const emotion = await readScene(job,batch);
      const request = {...job.request,text};
      if (emotion) request.emotion = emotion;
      try {
        await generateTakes(request);
      } catch (err) {
        if (!chooseTake()) throw err;
        error = err.message;
      }
      const chosen = chooseTake() || takes.find(t=>t.report);
      if (!chosen) throw new Error('本段没有可用的配音。');
      const audio = await readSegment(chosen.audio);
      job.completed.push({...audio,text,report:chosen.report,label:takeLabel(chosen)});
      releaseTakes();
      if (job.batches.length > 1 && job.batchOf[index+1] !== batch) publishBatch(job,batch);
      if (error) break;
    }
  } catch (err) {
    error = err.message;
  } finally {
    releaseTakes();
    job.running = false;
    const count = job.completed.length;
    const done = count === job.parts.length;
    const remaining = job.completed.filter(part=>part.label!=='未见异常').length;
    $('progress').textContent = '已完成 ' + count + ' / ' + job.parts.length + ' 段';
    $('pauseScript').textContent = '继续配音';
    $('pauseScript').disabled = false;
    $('narrationControls').hidden = done;
    $('action').textContent = '重新生成配音';
    if (!renderNarration()) {
      message('status','总时长超出单份 WAV 的容量，请按批次下载已完成的音频。' + error,true);
      return;
    }
    const batchInfo = job.batches.length > 1 ? job.batches.length + ' 批，共 ' : '';
    const progress = done ? '已合并全部 ' + batchInfo + count + ' 段，可下载完整 WAV。' :
      '配音已暂停。' + (count ? '可先下载已完成的 ' + count + ' 段。' : '');
    message('status',progress + (remaining ? remaining + ' 段建议回听。' : '') + error,Boolean(error));
  }
}

$('pauseScript').onclick = async () => {
  if (!narration) return;
  if (locked) {
    if (!narration.running) return;
    narration.pause = true;
    $('pauseScript').disabled = true;
    $('pauseScript').textContent = '准备暂停…';
    return;
  }
  const consent = longMode ? $('longConsent').checked : $('rights').hidden || $('consent').checked;
  if (!consent) return message('status','请先确认录音授权。',true);
  lock(true);
  pauseAudio();
  try { await runNarration(); }
  finally { lock(false); }
};
