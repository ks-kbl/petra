const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function load(file, dependencies, globals = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { exports, require: id => {
    assert.ok(id in dependencies, `Unexpected import: ${id}`);
    return dependencies[id];
  }, ...globals });
  return exports;
}
(async () => {
  const settings = { asr: { cloudFirst: true }, assistant: { provider: 'deepseek', activePresetId: '' } };
  const calls = [];
  const api = { invoke: async (command, args) => { calls.push({ command, ...args }); return 'test-key'; } };
  const key = load('src/assistant/apiKey.ts', {
    '@tauri-apps/api/core': api, '../utils/settings': { loadSettings: () => settings },
  });
  await key.setApiKey('one');
  assert.equal(calls.at(-1).scope, 'deepseek');
  settings.assistant.provider = 'openai';
  await key.getApiKey();
  assert.equal(calls.at(-1).scope, 'openai');
  settings.assistant.activePresetId = 'custom-one';
  await key.setApiKey('two');
  assert.equal(calls.at(-1).scope, 'preset:custom-one');
  await key.getApiKey();
  assert.equal(calls.at(-1).scope, 'preset:custom-one');
  settings.assistant.activePresetId = '';
  await key.getApiKey();
  assert.equal(calls.at(-1).scope, 'openai');

  // Exercise the real panel patch handler against persisted state and model bounds.
  const mainSource = ts.createSourceFile('main.ts', fs.readFileSync('src/main.ts', 'utf8'), ts.ScriptTarget.Latest, true);
  const html = fs.readFileSync('src-tauri/panel/index.html', 'utf8');
  const persona = html.slice(html.indexOf('id: "persona", label: "人设"'), html.indexOf('id: "voice", label: "语音"'));
  assert.match(persona, /type: "personapresets"/);
  assert.doesNotMatch(persona, /type: "presets"|含API/);
  const voice = html.indexOf('id: "voice", label: "语音"');
  const fun = html.indexOf('id: "fun", label: "娱乐"');
  assert.match(html.slice(voice, fun), /type: "ttsprobe"/, '语音自检归语音页');
  assert.equal((html.match(/type: "ttsprobe"/g) || []).length, 1);
  const posted = [];
  let probeState;
  const probeCtx = vm.createContext({
    flushVoiceSettings: async () => {}, renderTtsProbeStatus() {}, ttsProbeUI: { id: '', message: '', error: false },
    api: async (url, opts) => {
      if (url === '/api/action') {
        const action = JSON.parse(opts.body);
        posted.push(action);
        probeState = { id: action.payload?.requestId, status: 'error', message: '请先填写音色 ID' };
        return {};
      }
      assert.equal(url, '/api/state');
      return { meta: { ttsProbe: probeState } };
    },
  });
  const probeStart = html.indexOf('  async function runTtsProbe(');
  vm.runInContext(html.slice(probeStart, html.indexOf('  function ttsProbeCard(', probeStart)), probeCtx);
  await probeCtx.runTtsProbe('切，你听见了吧？', false);
  assert.equal(posted[0].id, '__data:tts-probe');
  assert.equal(posted[0].payload.text, '切，你听见了吧？');
  assert.equal(posted[0].payload.prosody, false);
  assert.equal(probeCtx.ttsProbeUI.message, '请先填写音色 ID');
  assert.equal(probeCtx.ttsProbeUI.error, true);

  const selected = new Set(['deepAssign', 'applyPanelPatch']);
  const functions = mainSource.statements.filter(n => ts.isFunctionDeclaration(n) && selected.has(n.name?.text)).map(n => n.getText(mainSource)).join('\n');
  let stored = { assistant: { provider: 'deepseek', customBaseUrl: '', model: 'old-model', activePresetId: 'saved', presets: [] }, boundsPaddings: { A: { left: 10, right: 20, top: 0, bottom: 0 }, B: { left: 30, right: 40, top: 0, bottom: 0 } }, fileDenyPaths: ['/keep'] };
  const ctx = vm.createContext({
    settings: null, loadSettings: () => structuredClone(stored),
    saveSettingsRaw: value => { stored = structuredClone(value); },
    panelAssistantModels: ['old-model'], clearPetTalkKeyCache() {}, clearApiKeyCache() {},
    normalizeOpenAIBase: key.normalizeOpenAIBase, invoke: async () => {},
    schedulePanelSync() {}, toast() {}, lastPanelToastAt: 0, PANEL_FIELD_LABELS: {},
    currentBoundsPadding: () => ctx.settings.boundsPaddings.A,
    setCurrentBoundsPadding: value => { ctx.settings.boundsPaddings.A = value; },
  });
  vm.runInContext(ts.transpileModule(functions, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText, ctx);
  await ctx.applyPanelPatch({ assistant: { provider: 'openai' } });
  assert.equal(stored.assistant.activePresetId, '');
  assert.equal(stored.assistant.model, '');
  assert.deepEqual(stored.fileDenyPaths, ['/keep'], 'unrelated persisted settings survive');
  await ctx.applyPanelPatch({ boundsPadding: { left: 15 } });
  assert.equal(stored.boundsPaddings.A.left, 15);
  assert.equal(stored.boundsPaddings.A.right, 20);
  assert.equal(stored.boundsPaddings.B.left, 30, 'other model bounds remain unchanged');

  // 语音字段从已经选中的槽投影，快切与延迟保存不得把 A 槽写进 B。
  const lang = load('src/utils/outputLanguage.ts', {});
  const profiles = load('src/tts/voiceProfiles.ts', { '../utils/outputLanguage': lang });
  const flash = 'cosyvoice-v3.5-flash', plus = 'cosyvoice-v3.5-plus', v2 = 'cosyvoice-v2';
  const slotA = `aliyun:${flash}`, slotB = `aliyun:${plus}`;
  const idA = `${flash}-voice-a`, idB = `${plus}-voice-b`, idVolc = 'S_volc-demo';
  const voiceCalls = [];
  Object.assign(ctx, {
    projectActiveTtsVoice: profiles.projectActiveTtsVoice,
    syncTtsPlayer: () => voiceCalls.push({ ...ctx.settings.tts }),
  });
  stored.tts = {
    enabled: true, provider: 'aliyun', aliyunModel: flash, aliyunHost: 'https://example.invalid',
    speakerId: idA, speakerIds: { [slotA]: idA, [slotB]: idB, volc: idVolc },
    languages: { [slotA]: 'zh-yue', [slotB]: 'ja', volc: 'en' },
  };
  stored.assistant.outputLanguage = 'zh-yue';
  await ctx.applyPanelPatch({ tts: { aliyunModel: plus } });
  assert.equal(stored.tts.speakerId, idB);
  assert.equal(voiceCalls.at(-1).speakerId, idB, '播放器只能收到新模型自己的音色');
  assert.equal(stored.assistant.outputLanguage, 'ja');
  // 特意让旧输入晚到；作用的是原槽，不是 Plus。
  await ctx.applyPanelPatch({ tts: { speakerIds: { [slotA]: `${idA}-new` }, languages: { [slotA]: 'en' } } });
  await ctx.applyPanelPatch({ tts: { speakerId: idA } }); // 旧版的未标槽补丁不得覆盖派生字段
  assert.equal(stored.tts.speakerId, idB);
  assert.equal(stored.assistant.outputLanguage, 'ja');
  await ctx.applyPanelPatch({ tts: { provider: 'volc' } });
  assert.equal(stored.tts.speakerId, idVolc);
  assert.equal(stored.assistant.outputLanguage, 'en');
  await ctx.applyPanelPatch({ tts: { provider: 'aliyun', aliyunModel: v2 } });
  assert.equal(stored.tts.speakerId, '', '没配过的模型不继承厂商或上一模型的 ID');
  assert.equal(stored.assistant.outputLanguage, '');
  await ctx.applyPanelPatch({ tts: { aliyunModel: flash } });
  assert.equal(stored.tts.speakerId, `${idA}-new`);
  assert.equal(stored.assistant.outputLanguage, 'en');

  const reopened = JSON.parse(JSON.stringify(stored));
  profiles.hydrateTtsVoiceProfiles(reopened);
  assert.equal(reopened.tts.speakerId, `${idA}-new`);
  assert.equal(reopened.assistant.outputLanguage, 'en');
  assert.equal(profiles.readTtsVoiceProfile(reopened.tts, 'aliyun', plus).speakerId, idB);
  assert.equal(profiles.readTtsVoiceProfile(reopened.tts, 'volc').speakerId, idVolc);
  assert.equal(reopened.tts.aliyunHost, 'https://example.invalid');
  const legacy = { tts: { provider: 'volc', aliyunModel: plus, speakerId: idA,
    speakerIds: { aliyun: idB, volc: idVolc } }, assistant: { outputLanguage: 'en' } };
  profiles.hydrateTtsVoiceProfiles(legacy);
  assert.equal(legacy.tts.speakerId, idVolc, '升级时移除错误归属，但保留已配的火山 ID');
  assert.equal(profiles.readTtsVoiceProfile(legacy.tts, 'aliyun', flash).speakerId, idA);
  assert.equal(profiles.readTtsVoiceProfile(legacy.tts, 'aliyun', plus).speakerId, idB);
  assert.equal(profiles.readTtsVoiceProfile(legacy.tts, 'aliyun', v2).speakerId, '');
  // 换语言只动 assistant，但朗读必须立刻改口音；以前这里只认 tts 变化。
  voiceCalls.length = 0;
  await ctx.applyPanelPatch({ assistant: { outputLanguage: 'zh-yue' } });
  assert.equal(stored.assistant.outputLanguage, 'zh-yue');
  assert.equal(voiceCalls.at(-1)?.speakerId, stored.tts.speakerId);
  await ctx.applyPanelPatch({ tts: { speakerIds: { [slotA]: '' } } });
  profiles.hydrateTtsVoiceProfiles(stored);
  assert.equal(stored.tts.speakerId, '', '显式清空的槽在重启后不会被旧值填回');

  // 执行面板实际的保存队列：模型 v3.5 的点必须是槽名的一部分，不是 JSON 路径。
  const outbox = [];
  const acknowledgements = [];
  const web = vm.createContext({
    state: { settings: { tts: { provider: 'aliyun', aliyunModel: flash, speakerIds: { [slotA]: idA, [slotB]: idB } } } },
    setTimeout() {}, clearTimeout() {}, flashSaved() {}, toast() {},
    api: async (url, opts) => {
      assert.equal(url, '/api/settings');
      outbox.push(JSON.parse(opts.body).patch.tts);
      return new Promise(resolve => acknowledgements.push(resolve));
    },
  });
  vm.runInContext(html.slice(html.indexOf('  let pendingVoicePatch ='), html.indexOf('  /** 底下那个胶囊闪一下')), web);
  web.commitVoiceSettings({ speakerIds: { [slotA]: `${idA}-edited` } }, 150);
  web.commitVoiceSettings({ aliyunModel: plus });
  web.commitVoiceSettings({ provider: 'volc' });
  const drained = web.flushVoiceSettings();
  const turn = () => new Promise(resolve => setImmediate(resolve));
  await turn();
  assert.deepEqual(outbox, [{ aliyunModel: plus, speakerIds: { [slotA]: `${idA}-edited` } }]);
  assert.equal(web.voiceSlotFor(web.state.settings.tts), 'volc');
  acknowledgements[0]();
  await turn();
  assert.deepEqual(outbox[1], { provider: 'volc' }, '切换请求有序，未确认的旧请求不能被后续切换超车');
  acknowledgements[1]();
  await drained;

  // 用最小 DOM 执行右键实际弹窗，模型 change 发生时 DOM select 已经是新值。
  class Element {
    constructor() { this.children = new Map(); this.value = ''; this.style = {}; this.isConnected = true; }
    setAttribute() {}
    remove() { this.isConnected = false; }
    querySelector(selector) {
      const key = selector.slice(1);
      for (const [id, child] of this.children) {
        if (id === key) return child;
        const nested = child.querySelector(selector);
        if (nested) return nested;
      }
      return null;
    }
    set innerHTML(html) {
      this.children.clear();
      for (const [, tag, id, props] of html.matchAll(/<(input|select|div|button) id="([^"]+)"([^>]*)>/g)) {
        const child = new Element();
        child.value = /value="([^"]*)"/.exec(props)?.[1] || '';
        if (tag === 'select') {
          const content = html.split(`id="${id}"`)[1].split('</select>')[0];
          child.value = /value="([^"]*)" selected/.exec(content)?.[1] ?? /value="([^"]*)"/.exec(content)?.[1];
        }
        this.children.set(id, child);
      }
    }
  }
  let dlg;
  let dialogStored = structuredClone(reopened);
  const dialogSource = mainSource.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'showTtsDialog');
  const dialogCtx = vm.createContext({ ...profiles, ttsLanguageOptions: lang.ttsLanguageOptions,
    settings: null, document: { getElementById: () => dlg, createElement: () => new Element(), body: { appendChild: el => { dlg = el; } } },
    keepDialogFullyVisible() {}, toast() {}, syncTtsPlayer() {}, loadSettings: () => structuredClone(dialogStored),
    loadTtsKey: async () => '', saveSettings: s => { dialogStored = structuredClone(s); },
  });
  vm.runInContext(ts.transpileModule(dialogSource.getText(mainSource), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText, dialogCtx);
  dialogCtx.showTtsDialog();
  const field = id => dlg.querySelector('#tts-' + id);
  const model = value => { field('model').value = value; field('model').onchange(); };
  assert.equal(field('s').value, `${idA}-new`);
  field('s').value = `${idA}-draft`;
  model(plus);
  assert.equal(field('s').value, idB);
  assert.equal(field('lang').value, 'ja');
  field('s').value = `${idB}-draft`;
  field('p-volc').onclick();
  assert.equal(field('s').value, idVolc);
  field('p-aliyun').onclick();
  assert.equal(field('s').value, `${idB}-draft`);
  model(flash);
  assert.equal(field('s').value, `${idA}-draft`);
  model(v2);
  assert.equal(field('s').value, '');
  await field('ok').onclick();
  assert.equal(dialogStored.tts.aliyunModel, v2, '允许选择尚未配置音色的模型');
  assert.equal(dialogStored.tts.speakerId, '');
  assert.equal(dialogStored.tts.speakerIds[slotA], `${idA}-draft`);
  assert.equal(dialogStored.tts.speakerIds[slotB], `${idB}-draft`);

  const logic = load('src/asr/asrLogic.ts', {});
  const wakeGate = { holdWake: () => {}, releaseWake: () => {}, wakeHeld: () => false };
  const asr = load('src/asr/SpeechRecognizer.ts', {
    '@tauri-apps/api/core': api, './asrLogic': logic,
    '../utils/settings': { loadSettings: () => settings },
    '../audio/wakeGate': wakeGate,
  }, { window: { SpeechRecognition: function() {} } });
  const recognizer = asr.getSpeechRecognizer();
  assert.equal(recognizer.needsApiKey(), true);
  settings.asr.cloudFirst = false;
  assert.equal(asr.getSpeechRecognizer(), recognizer);
  assert.equal(recognizer.needsApiKey(), false);
  let started;
  recognizer.startWebSpeech = () => { started = 'web-speech'; };
  recognizer.startSiliconFlow = async () => { started = 'siliconflow'; };
  recognizer.start();
  assert.equal(started, 'web-speech');
  settings.asr.cloudFirst = true;
  recognizer.start();
  assert.equal(started, 'siliconflow');
  recognizer.active = true;
  settings.asr.cloudFirst = false;
  assert.equal(recognizer.getBackendName(), 'siliconflow', 'active recording must retain its backend');
  recognizer.active = false;
  assert.equal(recognizer.getBackendName(), 'web-speech');
  // 原生识别冷却期内 → 回落到云端（需要 Key）
  recognizer.webSpeechRetryAt = Date.now() + 60 * 1000;
  assert.equal(recognizer.needsApiKey(), true, 'broken native backend must still fall back');
  // 冷却到期后自动恢复原生识别 —— 不再"一次失败就整场会话放弃"
  recognizer.webSpeechRetryAt = Date.now() - 1;
  assert.equal(recognizer.needsApiKey(), false, 'native backend must recover after cooldown');
  console.log('panel-regressions: all assertions passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
