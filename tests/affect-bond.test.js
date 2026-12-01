const assert = require('node:assert/strict');
const af = require('./build/assistant/affect.js');

// 用户原话：「用户说了什么能让正常人伤心的话例如'不要你了'、'我讨厌你'之类的，
// 正常人听到这种话可能会伤心，她不会」——第一版关键词表里一条都不匹配。
assert.ok(af.insultStrength('不要你了') >= 0.8, '抛弃类必须是最重伤');
assert.ok(af.insultStrength('我讨厌你') >= 0.7, '讨厌类要记成伤心');
assert.ok(af.insultStrength('滚') > 0);
assert.equal(af.insultStrength('这个不要了'), 0, '「这个不要了」是丢东西，不是抛弃她');
assert.equal(af.insultStrength('我走了'), 0, '「我走了」不指向她，不能算抛弃');
assert.equal(af.insultStrength('今天天气不错'), 0);

// 消气时间由人设决定（用户原话：「根据人设让AI决定」），不是写死一个数。
const soft = af.angerHalfLife(['lazy', 'food'], 0.85, 110);
const proud = af.angerHalfLife(['proud'], 0.85, 110);
const cold = af.angerHalfLife(['cold'], 0.85, 110);
assert.ok(soft < proud && proud < cold, `心软的人要消得快：${soft} < ${proud} < ${cold}`);
assert.ok(af.angerHalfLife(['lazy'], 0.2, 60) < af.angerHalfLife(['lazy'], 0.9, 60), '伤得越重记得越久');
assert.ok(af.angerHalfLife([], 1, 110) <= 1440 && af.angerHalfLife([], 1, 110) >= 20, '钳到 20~1440 分钟');

// 事件真的会被记下来，并且强度是负的
const now = 1_700_000_000_000;
const ev = { id: 'x', kind: 'hurt', reason: '不要你了', intensity: -0.85, startedAt: now, halfLifeMin: 66 };
const after = af.addEvent([], ev, now);
assert.equal(after.length, 1);
assert.ok(af.currentMood(after, now).value < -0.5, '说完这句她应该是明显不高兴');
assert.ok(af.moodLine(after, now).includes('不要你了'), '要答得出"为什么生气"');
console.log('affect-bond: all assertions passed');
