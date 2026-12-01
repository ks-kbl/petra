const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const ol = require('./build/utils/outputLanguage.js');

// 用户原话：「语言换回来还是会抽风说之前的方言格式」——换语言那轮必须压一条改口边界。
assert.match(ol.buildLanguageSwitchNote('zh-yue', 'zh-cn'), /之前用的是广东话/);
assert.match(ol.buildLanguageSwitchNote('zh-yue', 'zh-cn'), /从这一句起改成中文（普通话）/);
assert.match(ol.buildLanguageSwitchNote('zh-yue', 'zh-cn'), /不要照着说/);
assert.equal(ol.buildLanguageSwitchNote('zh-cn', 'zh-cn'), '', '语言没变不插边界');
assert.match(ol.buildLanguageInstruction('zh-sichuan'), /不要模仿/);
assert.match(ol.buildLanguageInstruction('ja'), /不要模仿/);
assert.match(ol.buildLanguageInstruction('', { pinChinese: true }), /不要模仿/);

// 冷启动时从历史判断上一轮说的什么话（只认方言特征字，认不出就当没变）。
const src = fs.readFileSync('src/assistant/AssistantPanel.ts', 'utf8');
const ast = ts.createSourceFile('a.ts', src, ts.ScriptTarget.Latest, true);
const fn = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'lastHistoryLanguage');
assert.ok(fn, '找不到 lastHistoryLanguage');
const ctx = vm.createContext({});
vm.runInContext(ts.transpileModule(fn.getText(ast), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText, ctx);
(async () => {
  assert.equal(await ctx.lastHistoryLanguage([{ role: 'assistant', content: '唔該你幫我睇一睇，唔使急。' }]), 'zh-yue');
  assert.equal(await ctx.lastHistoryLanguage([{ role: 'assistant', content: '要得嘛，巴适得很。' }]), 'zh-sichuan');
  assert.equal(await ctx.lastHistoryLanguage([{ role: 'assistant', content: '好的，我们开始吧。' }]), '');
  assert.equal(await ctx.lastHistoryLanguage([{ role: 'assistant', content: '唔該你幫我睇一睇。\n---\n普通话翻译：谢谢你帮我看看。' }]), 'zh-yue');
  assert.equal(await ctx.lastHistoryLanguage([{ role: 'assistant', content: '好的。\n---\n唔該晒' }]), '', '只看原文不看译文');
  assert.equal(await ctx.lastHistoryLanguage([{ role: 'user', content: '唔該' }]), '', '用户的话不算');
  console.log('language-switch: all assertions passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
