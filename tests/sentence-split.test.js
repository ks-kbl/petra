const assert = require('node:assert/strict');
const { takeSpeechSentence, hasSentenceEnd } = require('./build/tts/sentenceSplit.js');

// 原回归：流到 48 字就会把第一个逗号前的几个字拿走，即使实际还在同一句里。
const long = '唔該你幫我睇一睇，呢段說話明明係一句完整嘅句子但係唔應該趕住開聲讀咗一截，後面仲有一大段想講畀你聽，等我講完再慢慢傾';
let buffer = '';
for (const ch of long) {
  buffer += ch;
  assert.equal(takeSpeechSentence(buffer), null, '完整句尾之前不能发合成请求');
}
assert.deepEqual(takeSpeechSentence(buffer + '。下一句。'), { segment: long + '。', rest: '下一句。' });
assert.deepEqual(takeSpeechSentence('好。又见面啦！'), { segment: '好。', rest: '又见面啦！' });
assert.equal(takeSpeechSentence('嗯……\n\n我先想一想；再同你讲'), null);
assert.equal(takeSpeechSentence('嗯……我再告诉你。').segment, '嗯……我再告诉你。');
assert.equal(takeSpeechSentence('佢话「过嚟啦！」'), null);
assert.equal(takeSpeechSentence('佢话「过嚟啦！」然后等了好久。').segment, '佢话「过嚟啦！」然后等了好久。');
assert.equal(takeSpeechSentence('圆周率系 3.'), null);
assert.equal(takeSpeechSentence('圆周率系 3.14，你记唔记得？').segment, '圆周率系 3.14，你记唔记得？');
assert.equal(takeSpeechSentence('Dr. Pet goes to example.com.'), null);
assert.equal(takeSpeechSentence('Dr. Pet goes to example.com. Next.').segment, 'Dr. Pet goes to example.com.');
assert.equal(takeSpeechSentence('A test.', true).segment, 'A test.');
assert.equal(takeSpeechSentence('1. 第一項，先说完它。').segment, '1. 第一項，先说完它。');
assert.equal(takeSpeechSentence('睇下 https://example.com/?a=1 就知啦。').segment, '睇下 https://example.com/?a=1 就知啦。');
assert.equal(takeSpeechSentence('```js\nconsole.log("好。")\n```好了。').segment, '```js\nconsole.log("好。")\n```好了。');
assert.equal(takeSpeechSentence('？！下一句也说完了！').segment, '下一句也说完了！');
assert.equal(takeSpeechSentence('Wait... let me think.'), null);
assert.equal(hasSentenceEnd('「就是这样。」'), true);
assert.equal(hasSentenceEnd('A test.'), true);
assert.equal(hasSentenceEnd('再说，'), false);
console.log('sentence-split: all assertions passed');
