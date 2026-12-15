const assert = require('node:assert/strict');
const f = require('./build/assistant/feelMark.js');

// 用户原话：「应该让AI自己判断这一句话是否需要什么情绪，不能只有这一句才回复相应的话」
// 所以情绪由模型标，我们只解析；标记必须剥干净、绝不能被念出来或显示出来。
{
  const r = f.parseFeelMark('……你这样说，我有点难过。[[feel:hurt:0.8:90]]');
  assert.equal(r.plain, '……你这样说，我有点难过。', '标记要剥掉，正文不能多空格');
  assert.deepEqual(r.feel, { kind: 'hurt', intensity: 0.8, halfLifeMin: 90 });
}
{
  const r = f.parseFeelMark('嗯，被夸了。[[feel:warm:0.6]]');
  assert.equal(r.plain, '嗯，被夸了。');
  assert.equal(r.feel.kind, 'warm');
  assert.equal(r.feel.halfLifeMin, undefined, '没写半衰期就交给本地按人设算');
}
{
  const r = f.parseFeelMark('行吧[[FEEL: angry : 0.4 ]]');
  assert.equal(r.plain, '行吧', '大小写和空格都要认');
  assert.equal(r.feel.kind, 'angry');
}
{
  const r = f.parseFeelMark('随便说说[[feel:hurt:3:99999]]');
  assert.equal(r.feel.intensity, 1, '强度钳到 0~1');
  assert.equal(r.feel.halfLifeMin, 1440, '半衰期钳到 20~1440 分钟');
}
{
  const r = f.parseFeelMark('说到一半[[feel:hu');
  assert.equal(r.plain, '说到一半', '残缺标记也要剥掉，不能念出方括号');
  assert.equal(r.feel, undefined);
}
{
  const r = f.parseFeelMark('普通的一句话。');
  assert.equal(r.plain, '普通的一句话。');
  assert.equal(r.feel, undefined, '没标就不记情绪');
}
// 提示词里必须要求"由你判断"而不是给关键词
assert.match(f.FEEL_MARK_HINT, /被伤到/);
assert.match(f.FEEL_MARK_HINT, /最多一个/);
console.log('feel-mark: all assertions passed');

// ---------- 17 种情绪都要能被 AI 标出来 ----------
{
  const kinds = ['happy','proud','warm','shy','love','angry','hurt','sad','lonely','jealous','guilty','worried','tired','bored','surprised','curious','relieved'];
  for (const k of kinds) {
    const r = f.parseFeelMark(`随便一句。[[feel:${k}:0.6]]`);
    assert.equal(r.plain, '随便一句。', `${k} 的标记要剥掉`);
    assert.equal(r.feel.kind, k, `${k} 必须能解析`);
  }
  // 未登记的情绪不能被当成有效标记，但仍要剥干净（不能把方括号念出来）
  const bad = f.parseFeelMark('算了。[[feel:hungry:0.5]]');
  assert.equal(bad.plain, '算了。');
  assert.equal(bad.feel, undefined, '不认识的标签当没标，但正文要干净');
  // 负面/记账判定
  assert.equal(f.isNegativeFeel('jealous'), true);
  assert.equal(f.isNegativeFeel('happy'), false);
  assert.equal(f.countsAsQuarrel('jealous'), true, '吃醋要记进关系账本');
  assert.equal(f.countsAsQuarrel('tired'), false, '累不算拌嘴');
  assert.equal(f.countsAsWarm('love'), true, '想黏人算被暖到');
}
