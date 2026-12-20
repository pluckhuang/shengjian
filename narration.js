'use strict';

// Keep model calls within the original, individually reviewed 120-character limit.
const batchLimit = 3000;
function splitScript(text) {
  const chars = Array.from(text);
  if (chars.length <= 120) return [text];
  const parts = [];
  const word = /[\p{L}\p{N}]/u;
  let start = 0;
  while (chars.length - start > 120) {
    const end = start + Math.min(105, Math.ceil((chars.length - start) / 2));
    let cut = 0;
    for (const mark of [/[。！？!?；;\n]/, /[，、,：:\s]/]) {
      for (let i = end - 1; i >= start + 35; i--) {
        if (!mark.test(chars[i])) continue;
        cut = i + 1;
        while (cut < start + 120 && /[。！？!?…”’」』）\s]/.test(chars[cut])) cut++;
        break;
      }
      if (cut) break;
    }
    if (!cut) cut = end;
    parts.push(chars.slice(start, cut).join(''));
    start = cut;
  }
  parts.push(chars.slice(start).join(''));
  // An all-punctuation block cannot be synthesized. Never discard spoken words.
  return parts.filter(part => word.test(part));
}

// Pack whole synthesis segments so a batch boundary never adds another cut.
function planScript(text) {
  const parts = splitScript(text);
  const batches = [];
  const batchOf = [];
  let size = 0;
  for (const part of parts) {
    const length = Array.from(part).length;
    if (!batches.length || size + length > batchLimit) {
      batches.push('');
      size = 0;
    }
    const index = batches.length - 1;
    batchOf.push(index);
    batches[index] += part;
    size += length;
  }
  return {parts,batches,batchOf};
}

const pcmRate = 24000;
async function readSegment(blob) {
  // The local engine always emits a 44-byte PCM header followed by mono int16.
  const bytes = await blob.arrayBuffer();
  const view = new DataView(bytes);
  if (bytes.byteLength <= 44 || view.getUint32(0) !== 0x52494646 ||
      view.getUint32(8) !== 0x57415645 || view.getUint32(36) !== 0x64617461 ||
      view.getUint16(20,true) !== 1 || view.getUint16(22,true) !== 1 ||
      view.getUint32(24,true) !== pcmRate || view.getUint16(34,true) !== 16 ||
      view.getUint32(40,true) !== bytes.byteLength - 44) {
    throw new Error('这段配音的音频格式异常，请重试。');
  }
  const pcm = new Int16Array(bytes,44);
  let left = 0, right = pcm.length;
  while (left < right && Math.abs(pcm[left]) < 100) left++;
  while (right > left && Math.abs(pcm[right-1]) < 100) right--;
  if (right === left) throw new Error('这段没有清晰的声音，请重试。');
  return {header:bytes.slice(0,44),pcm:blob.slice(44),left,right};
}

function joinSegments(segments) {
  const header = segments[0].header.slice(0);
  const pieces = [header];
  let frames = 0;
  for (let i=0; i<segments.length; i++) {
    const part = segments[i];
    if (i) {
      const previous = segments[i-1].text.trimEnd();
      const seconds = /[。！？!?.”’」』]$/.test(previous) ? .36 : /[，；、,:：;]$/.test(previous) ? .2 : .12;
      const silence = new Int16Array(Math.round(seconds * pcmRate));
      pieces.push(silence);
      frames += silence.length;
    }
    const start = i ? Math.max(0,part.left - 960) : 0;
    const end = i === segments.length-1 ? part.pcm.size/2 : Math.min(part.pcm.size/2,part.right + 960);
    part.offset = frames / pcmRate;
    part.trim = start / pcmRate;
    pieces.push(part.pcm.slice(start*2,end*2));
    frames += end-start;
  }
  // RIFF stores its length in an unsigned 32-bit field. Keep the individual
  // batch downloads available instead of emitting a corrupt full-length file.
  if (36 + frames * 2 > 0xffffffff) return null;
  const view = new DataView(header);
  view.setUint32(4,36 + frames*2,true);
  view.setUint32(40,frames*2,true);
  return new Blob(pieces,{type:'audio/wav'});
}
