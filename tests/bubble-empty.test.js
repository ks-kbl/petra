const assert = require('node:assert/strict');
const fs = require('node:fs');

// 用户截图：语音同步模式下，气泡要等语音开口才铺字，于是屏幕上会挂着一个
// 只有小喇叭的黄色空框（「不要出现这个框，没有用，影响观感」）。
// 这里锁住三点：同步模式创建时先隐藏、有内容时统一显形、显形点覆盖所有写文字的出口。
const src = fs.readFileSync('src/assistant/AssistantPanel.ts', 'utf8');
assert.match(src, /if \(speechSync\) loading\.style\.visibility = "hidden";/, '同步模式创建的气泡必须是隐藏的');
assert.match(src, /const revealBubble = \(\) => \{/, '需要一个统一的显形入口');
assert.match(src, /const speechSync = ttsPlayer\.configured && s\.tts\.syncBubble !== false;/);
// 铺字的那一刻必须显形
const paint = src.slice(src.indexOf('const paintBubble = ('), src.indexOf('const paintBubble = (') + 400);
assert.match(paint, /revealBubble\(\)/, 'paintBubble 必须显形');
// 其它会往气泡写字的出口（歌词 / 工具结果 / 执行中 / 出错提示）也不能漏
for (const marker of ['正在查这首歌的歌词…', 'setBubbleText(loading, result);', '"(执行中…)', 'setBubbleText(loading, friendly);']) {
  const i = src.indexOf(marker);
  assert.ok(i > 0, `找不到出口：${marker}`);
  assert.match(src.slice(i, i + 260), /revealBubble\(\)/, `${marker} 这个出口漏了显形`);
}
console.log('bubble-empty: all assertions passed');
