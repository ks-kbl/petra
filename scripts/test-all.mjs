import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { readFileSync } from 'node:fs';

const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const suites = Object.keys(packageJson.scripts ?? {}).filter((name) => name.startsWith('test:'));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const results = [];

if (suites.length === 0) {
  console.error('没有找到 test:* 测试脚本。');
  process.exit(1);
}

console.log(`将按顺序运行 ${suites.length} 组测试。`);
for (const suite of suites) {
  console.log(`\n===== ${suite} =====`);
  const start = performance.now();
  const result = spawnSync(npm, ['run', suite], { stdio: 'inherit', shell: process.platform === 'win32' });
  const seconds = ((performance.now() - start) / 1000).toFixed(1);
  const passed = result.status === 0;
  results.push({ suite, passed, seconds, code: result.status ?? result.error?.code ?? 'unknown' });
  console.log(`===== ${suite}: ${passed ? '通过' : `失败（${results.at(-1).code}）`}，${seconds}s =====`);
}

console.log('\n===== 测试汇总 =====');
for (const { suite, passed, seconds } of results) {
  console.log(`${passed ? '通过' : '失败'}  ${suite}  ${seconds}s`);
}
const failed = results.filter(({ passed }) => !passed);
console.log(`\n合计：${results.length - failed.length}/${results.length} 组通过。`);
if (failed.length) process.exit(1);
