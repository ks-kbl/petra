const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

// 用户反馈「问她几点了的时候，时间不准确」：以前只注入到"几点"，09:50 会被答成"九点"。
const src = fs.readFileSync('src/assistant/AssistantPanel.ts', 'utf8');
const ast = ts.createSourceFile('a.ts', src, ts.ScriptTarget.Latest, true);
const fn = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'buildChatContext');
assert.ok(fn, '找不到 buildChatContext');

class FakeDate extends Date {
  constructor(...args) { super(...(args.length ? args : ['2026-11-30T09:50:00'])); }
}
const ctx = vm.createContext({
  Date: FakeDate,
  isChineseOutput: (code) => !code || code === 'zh-cn' || String(code).startsWith('zh-'),
  langNameOf: (code) => ({ en: '英语', ja: '日语' })[code] ?? code,
});
vm.runInContext(ts.transpileModule(fn.getText(ast), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText, ctx);

const text = ctx.buildChatContext('老大', 'zh-cn');
assert.match(text, /09:50/, '必须带分钟，不能只到小时');
assert.match(text, /24 小时制/, '要说明是 24 小时制');
assert.match(text, /不要只报到小时/, '要明确禁止只报到小时');
assert.match(text, /不要估算或编造/, '要明确禁止估算');
assert.match(text, /老大/, '称呼仍在');
const en = ctx.buildChatContext('', 'en');
assert.match(en, /09:50/, '外语模式同样带分钟');
console.log('chat-time: all assertions passed');
