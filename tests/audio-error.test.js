const assert = require('node:assert/strict');
const fs = require('node:fs');

// 用户截图：没开歌词，放完歌/视频却弹「音频走丢了：音频捕获不可用：0x88890004」。
// 0x88890004 是 AUDCLNT_E_DEVICE_INVALIDATED —— 播放停止/切设备都会出现，重连即可。
// 这里锁住：这类码走静默重连，只有真故障才提示，且同一问题 10 分钟内只提示一次。
const src = fs.readFileSync('src/main.ts', 'utf8');
const start = src.indexOf('listen<string | object>("audio:error"');
assert.ok(start > 0, '找不到 audio:error 监听');
const handler = src.slice(start, start + 1400);
assert.match(handler, /0x88890004/, '必须识别设备失效码');
assert.match(handler, /DEVICE_INVALIDATED/i, '必须识别设备失效常量');
assert.match(handler, /return;/, '瞬时中断必须提前返回，不弹窗');
assert.match(handler, /lastAudioErrorAt/, '真故障也要节流');
assert.match(handler, /10 \* 60 \* 1000/, '同类故障 10 分钟内只提示一次');
// 提前返回的静默分支必须在 toast 之前
assert.ok(handler.indexOf('0x88890004') < handler.indexOf('toast('), '静默分支要排在弹窗之前');

const rs = fs.readFileSync('src-tauri/src/audio.rs', 'utf8');
assert.match(rs, /fn is_transient_capture_error/, 'Rust 侧也要分流瞬时错误');
assert.match(rs, /0x88890004/, 'Rust 侧识别设备失效码');
assert.match(rs, /if is_transient_capture_error\(&e\)/, '瞬时错误不进上报分支');
console.log('audio-error: all assertions passed');
