const assert = require('node:assert/strict');
const e = require('./build/assistant/expression.js');

// 用户确认：话术 + 声音 + 动作可以同时体现；动作放括号、不读、但看得见。
const EMOTIONS = ['happy','proud','warm','shy','love','angry','hurt','sad','lonely','jealous','guilty','worried','tired','bored','surprised','curious','relieved'];
for (const emo of EMOTIONS) {
  const list = e.EXPRESSIONS[emo];
  assert.ok(Array.isArray(list) && list.length >= 3, `${emo} 至少要有 3 种表达`);
  for (const item of list) {
    assert.ok(item.say && item.voice && item.action, `${emo}/${item.id} 三段都要有`);
    assert.match(item.action, /^（.*）$/, `${emo}/${item.id} 的动作必须写在括号里（否则会被念出来）`);
  }
}

// 同一个情绪不能每次都同一种说法
const seq = [];
for (let i = 0; i < 8; i++) seq.push(e.pickExpression('angry', i, seq[i - 1]?.id).id);
for (let i = 1; i < seq.length; i++) assert.notEqual(seq[i], seq[i - 1], '不能连着两次同一种表达');

// 给模型的说明要同时包含三件事，并强调动作在括号里
const p = e.expressionPrompt('angry', 1, 'onset');
assert.match(p, /话术：/);
assert.match(p, /声音：/);
assert.match(p, /全角括号/);
assert.match(p, /朗读跳过/);
assert.match(p, /刚起来/, '要带上情绪阶段（刚起来时话短、不平整）');
assert.match(e.expressionPrompt('sad', 0, 'fading'), /快消气/);

// 动作旁白不会被朗读（TTS 侧已有剥括号规则，这里确认规则存在）
const tts = require('node:fs').readFileSync('src/tts/TTSPlayer.ts', 'utf8');
assert.match(tts, /\[（\(\]\[\^）\)\]\*\[）\)\]/, 'TTS 必须剥掉括号里的动作');
console.log('expression: all assertions passed');

// ---------- 五阶段 ----------
assert.equal(e.stageFromAge(0.05), 'onset', '刚开始');
assert.equal(e.stageFromAge(0.3), 'middle');
assert.equal(e.stageFromAge(0.7), 'fading');
assert.equal(e.stageFromAge(0.9), 'nearOver');
assert.equal(e.stageFromAge(1.4), 'after', '半衰期过了只剩余波');
assert.match(e.expressionPrompt('angry', 0, 'nearOver'), /基本不气了/);
assert.match(e.expressionPrompt('angry', 0, 'after'), /余波/);

// ---------- 两种念法 ----------
const heavy = e.pickExpression('angry', 0);
assert.ok(heavy.voiceHeavy, '高频情绪要有"重"的念法');
assert.notEqual(e.voiceOf(heavy, false), e.voiceOf(heavy, true), '轻重两种念法要不一样');
assert.match(e.expressionPrompt('angry', 0, 'onset'), new RegExp(e.voiceOf(heavy, true).slice(0, 6)));
assert.match(e.expressionPrompt('angry', 0, 'fading'), new RegExp(e.voiceOf(heavy, false).slice(0, 6)));

// ---------- 八组混合情绪 ----------
assert.equal(e.MIXED_MOODS.length, 8, '混合搭配表要 8 组');
for (const m of e.MIXED_MOODS) {
  assert.ok(e.EXPRESSIONS[m.surface] && e.EXPRESSIONS[m.under], `${m.id} 的两种情绪都要有表达表`);
  assert.ok(m.hint.length > 8);
}
const mix = e.mixedMoodFor('angry', 'hurt');
assert.ok(mix, '又气又委屈要能查到');
assert.match(e.mixedPrompt(mix), /表面上是「angry」/);
assert.match(e.mixedPrompt(mix), /不要两种各说一半/, '混合不是各说一半');
assert.equal(e.mixedMoodFor('angry'), undefined, '只有一种情绪就没有混合档');
