const assert = require('node:assert/strict');
const v = require('./build/assistant/replyVariety.js');
const h = require('./build/assistant/habits.js');

// ---------- 防复读 ----------
assert.equal(v.openerOf('哦？你说这个啊。'), '哦？');
assert.equal(v.repeatNote(['哦？你说这个啊。'], '哦？我才不信呢。'), '', '只有一次不算复读');
const note = v.repeatNote(['哦？好的。', '哦？真的吗。'], '哦？你又来了。');
assert.match(note, /换个说法/, '连续第三次同样的开头要提醒');
assert.match(note, /哦？/, '要指出是哪个开头重复了');
assert.equal(v.repeatNote(['好的。'], '行吧。'), '', '不同开头不干预');
assert.deepEqual(v.recentOpeners(['哦？好的。', '行吧。', '嗯……'], 2), ['行吧。', '嗯……'].map(v.openerOf));

// ---------- 形态轮盘 ----------
const shapes = [];
for (let i = 0; i < 10; i++) shapes.push(v.pickShape(i, shapes[i - 1]));
for (let i = 1; i < shapes.length; i++) assert.notEqual(shapes[i], shapes[i - 1], `第 ${i} 轮不能和上一轮同形态`);
assert.match(v.shapeLine('tiny'), /很短|两三个字/);
assert.equal(v.shapeLine('quip').includes('吐槽'), true);

// ---------- 由头池 ----------
assert.equal(v.hookLine([], 0), '', '没有由头就不加');
const hook = v.hookLine(['一起听过《漠河舞厅》', '抽到过一张金卡'], 1);
assert.match(hook, /只提这一条/, '必须明确只提一条，防止念清单');
assert.match(hook, /金卡/);

// ---------- 口癖 ----------
{
  const parsed = h.parseHabit('本鱼才不信呢。[[habit:本鱼|自称，语气一下就活了]]');
  assert.equal(parsed.plain, '本鱼才不信呢。', '口癖声明不能显示出来');
  assert.deepEqual(parsed.habit, { word: '本鱼', reason: '自称，语气一下就活了' });
}
{
  const parsed = h.parseHabit('随便说说[[habit:本');
  assert.equal(parsed.plain, '随便说说', '残缺声明也要剥掉，不能念出方括号');
  assert.equal(parsed.habit, undefined);
}
{
  let list = [];
  for (const w of ['本鱼', '好家伙', '啧', '诶嘿']) list = h.addHabit(list, { word: w, reason: `用${w}更顺口` }, 1);
  assert.equal(list.length, h.HABIT_MAX, '最多留 3 条');
  assert.equal(list.at(-1).word, '诶嘿', '挤掉最早的那条');
  const prompt = h.habitsPrompt(list, { 诶嘿: 1, 好家伙: 9 });
  assert.match(prompt, /刚说过，这轮别再提/, '刚用过的不许立刻再用');
  assert.match(prompt, /可以偶尔用/);
  assert.match(prompt, /如果主人问你为什么老说/, '被问起时要能解释理由');
  assert.equal(h.allowedHabits(list, { 诶嘿: 1 }).some((x) => x.word === '诶嘿'), false, '冷却中的口癖不出现在可用列表');
}
console.log('reply-variety: all assertions passed');

// ---------- 连发两条 ----------
{
  const r = v.parseMore('本鱼才不困呢。[[more]]不过你要是陪我说话我就不困了。');
  assert.equal(r.first, '本鱼才不困呢。', '第一条是 [[more]] 之前');
  assert.equal(r.second, '不过你要是陪我说话我就不困了。', '第二条紧跟着');
  assert.equal(v.parseMore('就一句。').second, '', '没标就是单条');
  assert.equal(v.parseMore('说到一半[[mo').first, '说到一半', '残缺标记也要剥掉');
}

// 只凭"她之前几轮怎么开口"给下一轮约束
{
  const note = v.recentRepeatNote(['哦？好的。', '哦？真的吗。', '行吧。']);
  assert.match(note, /换个说法/);
  assert.match(note, /哦？/);
  assert.equal(v.recentRepeatNote(['好的。', '行吧。']), '', '开头都不一样就不干预');
  assert.equal(v.recentRepeatNote([]), '');
}

// ---------- 形态按心情挑 ----------
{
  const angry = [], happy = [];
  for (let i = 0; i < 12; i++) { angry.push(v.pickShape(i, angry[i - 1], -0.6)); happy.push(v.pickShape(i, happy[i - 1], 0.6)); }
  assert.equal(angry.includes('ownThing'), false, '气头上不主动讲自己的事');
  assert.ok(angry.includes('quip') || angry.includes('tiny'), '气头上要么顶一句要么短回');
  assert.equal(happy.includes('tiny'), false, '心情好不必只回两三个字');
  for (let i = 1; i < angry.length; i++) assert.notEqual(angry[i], angry[i - 1], '同心情下也不连续重复');
}
