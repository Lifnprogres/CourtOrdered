import fs from 'node:fs';
import path from 'node:path';
import { normalizeStoredRule } from './src/course-state-gate.mjs';

export function rulesFileFor(dataFile) {
  return path.join(path.dirname(path.resolve(dataFile)), 'course-state-rules.json');
}

// A missing file is the shipped empty list: every course stays available.
// A present file is re-read on each call so an edit applies without a restart.
export function readRulesFile(file) {
  if (!fs.existsSync(file)) return [];
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new Error('Course state rules file is unreadable');
  }
  if (!Array.isArray(parsed)) throw new Error('Course state rules file is unreadable');
  return parsed.map(normalizeStoredRule).filter(Boolean);
}

export function writeRulesFile(file, rules) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(rules), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function upsertRuleList(rules, rule) {
  const next = rules.filter(item => !(item.courseId === rule.courseId && item.state === rule.state));
  next.push(rule);
  next.sort((left, right) => left.courseId.localeCompare(right.courseId) || left.state.localeCompare(right.state));
  return next;
}

export function removeRule(rules, courseId, state) {
  return rules.filter(item => !(item.courseId === courseId && item.state === state));
}
