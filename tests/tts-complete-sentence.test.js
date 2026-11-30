const assert = require('node:assert/strict');
const Module = require('node:module');

// Mock IPC，不合成、不播真实音频，只检查真正送给语音命令的内容。
global.window = { setTimeout: () => 1, clearTimeout() {} };
const calls = [];
let resolveOldKey;
let resolveNewKey;
const keyReads = [];
const originalLoad = Module._load;
let player;
try {
  Module._load = function (request, parent, ...rest) {
    if (request === '@tauri-apps/api/core') return {
      invoke: async (cmd, args) => {
        if (cmd === 'get_tts_key') {
          keyReads.push(args.provider);
          return new Promise(resolve => {
            if (args.provider === 'aliyun') resolveNewKey = resolve;
            else resolveOldKey = resolve;
          });
        }
        if (cmd === 'tts_synthesize') {
          calls.push(args);
          return new Promise(() => {});
        }
      },
    };
    return originalLoad.call(this, request, parent, ...rest);
  };
  ({ ttsPlayer: player } = require('./build/tts/TTSPlayer.js'));
} finally {
  Module._load = originalLoad;
}
const settle = () => new Promise(resolve => setImmediate(resolve));
const ali = { provider: 'aliyun', aliyunModel: 'cosyvoice-v3.5-plus', aliyunHost: 'https://example.invalid' };
const volc = { provider: 'volc' };
const phrase = '唔該你幫我睇一睇，呢段說話係一句完整嘅句子，唔應該趕住開聲先讀一小截，因為後半句仲有好多内容未講完';

(async () => {
  for (const [tts, language] of [[volc, 'zh-cn'], [ali, 'zh-cn'], [ali, 'zh-yue']]) {
    player.stop();
    calls.length = 0;
    player.setConfig(true, 'fake-key', 'fixture-voice', language, tts);
    for (const ch of phrase) player.pushDelta(ch);
    await settle();
    assert.equal(calls.length, 0, `句尾前没有请求：${tts.provider}/${language}`);
    player.pushDelta('。下一句说完了！');
    await settle();
    assert.deepEqual(calls.map(x => x.text), [phrase + '。', '下一句说完了！']);
    assert.ok(calls.every(x => x.provider === tts.provider && x.language === language));
    player.pushDelta('这是无句号的最后一句');
    await settle();
    assert.equal(calls.length, 2);
    player.pushDelta('\n---\n这行是翻译。');
    player.flush();
    await settle();
    assert.deepEqual(calls.map(x => x.text), [phrase + '。', '下一句说完了！', '这是无句号的最后一句。']);
  }

  calls.length = 0;
  player.setConfig(true, '', 'S_old-fixture', 'zh-cn', volc);
  player.pushDelta('旧厂商这一句不应该再播。');
  player.setConfig(true, undefined, 'cosyvoice-v3.5-plus-demo', 'zh-yue', ali);
  player.pushDelta('用新模型講返呢一句。');
  resolveOldKey('fake-volc');
  resolveNewKey('fake-aliyun');
  await settle();
  assert.deepEqual(keyReads, ['volc', 'aliyun']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].speaker, 'cosyvoice-v3.5-plus-demo');
  assert.equal(calls[0].provider, 'aliyun');
  assert.equal(calls[0].model, ali.aliyunModel);
  assert.equal(calls[0].apiKey, 'fake-aliyun');
  assert.equal(calls[0].language, 'zh-yue');
  console.log('tts-complete-sentence: all assertions passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
