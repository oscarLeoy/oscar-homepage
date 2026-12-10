// 推送前加 --dry-run；非 main 仓库设置 DEFAULT_BRANCH。
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import console from 'node:console';
import process from 'node:process';

const dryRun = process.argv.includes('--dry-run');
const main = process.env.DEFAULT_BRANCH || 'main';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ok = (...args) => { try { git(...args); return true; } catch { return false; } };
const read = file => readFileSync(file, 'utf8');
const files = dir => !existsSync(dir) ? [] : readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const path = join(dir, entry.name);
  return entry.isDirectory() ? files(path) : entry.isFile() ? [path] : [];
});

const tasks = files('tasks');
const documents = ['STATUS.md', ...tasks].filter(existsSync);
const claimed = documents.map(read).join('\n');
const status = existsSync('STATUS.md') ? read('STATUS.md').split('\n') : [];
const item = /^\s*[-*]\s/;
const owner = /(?:（([^（）]+)）|\(([^()]+)\))\s*$/;
const namePart = /^[\p{L}\p{M}\p{N}_·.'-]+$/u;
const issues = [];
status.forEach((line, index) => {
  if (!item.test(line)) return;
  const next = line.split('→').at(-1);
  const match = next.match(owner);
  const person = match?.[1] ?? match?.[2] ?? '';
  const singleOwner = person.split(/ +/).every(part => namePart.test(part)) && !/(?:.+[和与及跟].+| +and +)/i.test(person);
  if (next === line || !singleOwner || !next.slice(0, match.index).trim()) {
    issues.push(`STATUS.md 第 ${index + 1} 行：请写成“→ 下一步（一个动手的人）”。`);
  }
});
const localPaths = [
  /(?<![\p{L}\p{N}_./~-])\/(?:private\/)?(?:var\/folders|tmp)(?=\/|[\s`)'">”’]|$)/u,
  /(?<![\p{L}\p{N}_./~-])(?:~|\/Users\/[^/\s]+)\/Downloads(?=\/|[\s`)'">”’]|$)/u,
];
for (const file of documents) {
  read(file).split('\n').forEach((line, index) => {
    if (localPaths.some(path => path.test(line))) {
      issues.push(`${file} 第 ${index + 1} 行：请把资料收进仓库，改用仓库内路径。`);
    }
  });
}
if (issues.length) console.log(issues.join('\n'));

// 整个分支名都出现才算点名，codex/ui-2 不等于 codex/ui。
const isClaimed = name => {
  for (let at = claimed.indexOf(name); at !== -1; at = claimed.indexOf(name, at + 1)) {
    const before = claimed.slice(0, at), after = claimed.slice(at + name.length);
    if (/[\p{L}\p{M}\p{N}\p{Pc}./-]$/u.test(before)) continue;
    if (!/^[\p{L}\p{M}\p{N}\p{Pc}/-]|^\.[\p{L}\p{M}\p{N}\p{Pc}]/u.test(after)) return true;
  }
  return false;
};

git('fetch', '--quiet', 'origin', '+refs/heads/*:refs/remotes/origin/*');
if (git('rev-parse', '--is-shallow-repository') === 'true') {
  console.log('浅克隆无法判断分支是否合并，请用完整克隆检查。');
  process.exit(dryRun && !issues.length ? 0 : 1);
}
const remote = git('ls-remote', '--heads', 'origin').split('\n').filter(Boolean).map(line => {
  const [sha, ref] = line.split('\t');
  return [ref.slice(11), sha];
});
const mainSha = remote.find(([name]) => name === main)?.[1];
if (!mainSha || git('rev-parse', `origin/${main}`) !== mainSha || (!dryRun && git('rev-parse', 'HEAD') !== mainSha)) {
  console.error('主分支已变化或当前检出不是最新主分支，请重新检查。');
  process.exit(1);
}
const branches = remote.filter(([name]) => name !== main);
const deleted = [], unclaimed = [], stuck = [];
for (const [name, sha] of branches) {
  if (isClaimed(name)) continue;
  const tracking = `refs/remotes/origin/${name}`;
  if (!ok('cat-file', '-e', `${sha}^{commit}`) || !ok('rev-parse', '--verify', tracking) ||
      git('rev-parse', tracking) !== sha) {
    stuck.push(`${name}（分支已变化，请重新检查）`);
  } else if (!ok('merge-base', '--is-ancestor', sha, mainSha)) {
    unclaimed.push(`${name}（最后提交 ${git('log', '-1', '--format=%cs', sha)}）`);
  } else if (dryRun) {
    deleted.push(name);
  } else if (git('ls-remote', '--heads', 'origin', `refs/heads/${main}`).split('\t')[0] !== mainSha) {
    stuck.push(`${name}（主分支已变化，请重新检查）`);
    break;
  } else if (ok('push', '--quiet', `--force-with-lease=refs/heads/${name}:${sha}`, 'origin', `:refs/heads/${name}`)) {
    deleted.push(name);
  } else {
    stuck.push(`${name}（分支已变化或无删除权限）`);
  }
}

const now = Date.now() / 1000;
const daysSince = time => time ? Math.floor((now - time) / 86400) : 0;
const stale = tasks.filter(file => file.endsWith('.md')).flatMap(file => {
  const days = daysSince(Number(git('log', '-1', '--format=%ct', '--', file)));
  return days >= 14 ? [`${file}（${days} 天没动）`] : [];
});
const times = [];
if (status.length) {
  const blame = git('blame', '--line-porcelain', '--', 'STATUS.md');
  for (const [, seconds] of blame.matchAll(/^committer-time (\d+)$/gm)) times.push(Number(seconds));
}
const staleStatus = status.flatMap((line, index) => {
  const days = daysSince(times[index]);
  return item.test(line) && days >= 14 ? [`第 ${index + 1} 行（${days} 天没改）：${line.trim().slice(2, 32)}`] : [];
});

function report(items, title) {
  if (items.length) console.log(`${title}：\n  ${items.join('\n  ')}`);
}
report(deleted, dryRun ? '已合并、会被删掉的分支' : '已合并、已删掉的分支');
report(stuck, '未能检查或删除');
report(unclaimed, '没人认领的分支（还在做就写进 STATUS.md，不要了就删）');
report(stale, '提醒：放了很久的任务文件（每周巡检处理）');
report(staleStatus, '提醒：STATUS.md 里很久没改的行（每周巡检处理）');
if (!deleted.length && !stuck.length && !unclaimed.length) console.log(`OK  除 ${main} 外只有点了名的分支`);
process.exit(issues.length || unclaimed.length || stuck.length ? 1 : 0);
