import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { incrementVersion, pendingSources, releaseState } from '../scripts/release-policy.js';
import { tempDir } from './temp.js';

test('release queue includes batched editorial/outside-package commits and reuses failed assignments', async () => {
  const root = await tempDir('release-policy-');
  const hooks = join(root, 'empty-hooks'); await mkdir(hooks);
  const git = args => execFileSync('git', ['-c', `core.hooksPath=${hooks}`, '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  try {
    git(['init', '--initial-branch=main']);
    git(['config', 'core.autocrlf', 'false']);
    git(['config', 'user.name', 'Release fixture']); git(['config', 'user.email', 'fixture@example.invalid']);
    const commit = async (path, text, subject) => { await writeFile(join(root, path), text); git(['add', path]); git(['commit', '-m', subject]); return git(['rev-parse', 'HEAD']); };
    const baseline = await commit('package.json', '{"version":"0.1.6"}\n', 'Baseline');
    git(['tag', 'v0.1.6']);
    const docs = await commit('README.md', 'Editorial update\n', 'Edit documentation');
    const outside = await commit('maintenance.txt', 'Outside the npm allowlist\n', 'Adjust maintenance');
    const plan = completedTags => pendingSources(git, { baseline, head: 'HEAD', completedTags });
    assert.deepEqual(plan(new Set()), [docs, outside]);
    const tree = git(['rev-parse', `${docs}^{tree}`]);
    const versionCommit = git(['commit-tree', tree, '-p', docs, '-m', `Release 0.1.7\n\nRelease-Source: ${docs}\nRelease-Version: 0.1.7`]);
    git(['tag', 'v0.1.7', versionCommit]);
    assert.equal(releaseState(git).assignments.get(docs).version, '0.1.7');
    // A tag reservation alone is incomplete and must be retried, not skipped.
    assert.deepEqual(plan(new Set()), [docs, outside]);
    assert.deepEqual(plan(new Set(['v0.1.7'])), [outside]);
    assert.equal(incrementVersion(releaseState(git).latest), '0.1.8');
    // Even if version bookkeeping reaches main, it does not enqueue itself.
    git(['merge', '--no-ff', 'v0.1.7', '-m', 'Merge version bookkeeping']);
    const pending = plan(new Set(['v0.1.7']));
    assert.ok(!pending.includes(versionCommit)); assert.ok(pending.includes(outside));
    git(['tag', 'v0.1.8', outside]); // Numeric ordering, independent of lexicographic tag order.
    git(['tag', 'v0.1.10', baseline]);
    assert.equal(releaseState(git).latest, '0.1.10');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('explicit version increments and conflicting source assignments are rejected deterministically', async () => {
  assert.equal(incrementVersion('1.2.3'), '1.2.4');
  assert.equal(incrementVersion('1.2.3', 'minor'), '1.3.0');
  assert.equal(incrementVersion('1.2.3', 'major'), '2.0.0');
  assert.throws(() => incrementVersion('1.2.3', 'skip'));
  assert.throws(() => incrementVersion('1.2.3-beta', 'patch'));
  const source = 'a'.repeat(40), commit = 'b'.repeat(40);
  const git = args => {
    if (args[0] === 'tag') return 'v0.1.7\nv0.1.8';
    if (args[0] === 'rev-parse') return args[1].endsWith('^') ? source : commit;
    return `Release-Source: ${source}\nRelease-Version: 0.1.7\nRelease-Version: 0.1.8`;
  };
  assert.throws(() => releaseState(git), /Multiple versions/);
});
