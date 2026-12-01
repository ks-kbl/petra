const assert = require('node:assert/strict');
const b = require('./build/assistant/bond.js');

const DAY = 24 * 60 * 60 * 1000;
const t0 = new Date('2026-12-01T10:00:00').getTime();

// ---------- 账本记的是什么 ----------
let bond = b.emptyBond(t0);
assert.equal(b.daysTogether(bond, t0), 1, '第一天算 1 天');
bond = b.noteChat(bond, t0);
bond = b.noteChat(bond, t0);
assert.equal(bond.days.length, 1, '同一天多条消息只算一天');
assert.equal(bond.chats, 2);

bond = b.noteChat(bond, t0 + DAY);
assert.equal(bond.days.length, 2);
assert.equal(b.streakDays(bond, t0 + DAY), 2, '连着聊两天');
assert.equal(b.streakDays(bond, t0 + 3 * DAY), 0, '断了两天就没有连续');

// ---------- 关系阶段 ----------
const newBond = b.noteChat(b.emptyBond(t0), t0);
assert.equal(b.bondStage(newBond, t0, 0.5), 'new', '刚认识');
let close = b.emptyBond(t0 - 12 * DAY);
for (let i = 0; i < 5; i++) close = b.noteChat(close, t0 - i * 2 * DAY);
assert.equal(b.bondStage(close, t0, 0.6), 'close');
let attached = b.emptyBond(t0 - 40 * DAY);
for (let i = 0; i < 15; i++) attached = b.noteChat(attached, t0 - i * 2 * DAY);
assert.equal(b.bondStage(attached, t0, 0.8), 'attached', '久了 + 好感高 = 很亲近');

// ---------- 拌嘴 / 和好 ----------
bond = b.noteQuarrel(bond, '不要你了', t0);
bond = b.noteQuarrel(bond, '我讨厌你', t0);
bond = b.noteReconcile(bond);
assert.equal(bond.quarrels.length, 2);
assert.equal(bond.reconciles, 1);

// ---------- 一起做过的事 ----------
{
  let sh = b.emptyBond(t0);
  sh = b.noteShared(sh, '听过《漠河舞厅》', t0);
  sh = b.noteShared(sh, '听过《漠河舞厅》', t0 + 60_000);
  assert.equal(sh.shared.length, 1, '同一件事短时间内不重复记');
  sh = b.noteShared(sh, '抽到过一张金卡（深夜）', t0 + 7 * 60 * 60 * 1000);
  assert.equal(sh.shared.length, 2, '换一件事要记');
  const line = b.bondLine(sh, t0, 0.7);
  assert.match(line, /漠河舞厅/, '要能说出一起听过什么');
  sh = b.noteShared(sh, '一起打过一局麻将', t0 + 8 * 60 * 60 * 1000);
  assert.match(b.bondLine(sh, t0, 0.7), /攒了不少/, '攒多了要能一笔带过');
}

// ---------- 给模型看的那句话 ----------
const line = b.bondLine(bond, t0 + DAY, 0.8);
assert.match(line, /^【你们的关系】/, '必须以标签开头');
assert.match(line, /我讨厌你/, '要带上最近一次拌嘴的具体原因');
assert.match(line, /别扭/, '要说明闹过别扭');
assert.doesNotMatch(line, /两次别扭。.*不要你了/, '只讲最近一次，不罗列全部旧账');
assert.match(line, /和好/, '要提和好过');
assert.doesNotMatch(line, /\d+ ?天|\d+ ?次|\d+ ?%/, '不能把准确数字念给用户');
// 刚认识时不能一上来就"黏人"
const fresh = b.bondLine(b.noteChat(b.emptyBond(t0), t0), t0, 0.5);
assert.match(fresh, /不熟|客气/);
assert.doesNotMatch(fresh, /吃醋|想你/, '刚认识不该出现恋人式表达');
// 很亲近时要有恋爱感的指引
const deep = b.bondLine(attached, t0, 0.9);
assert.match(deep, /吃醋|惦记/, '亲近后要有恋爱感的行为指引');
console.log('bond: all assertions passed');
