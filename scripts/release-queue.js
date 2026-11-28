import { readFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import spawn from 'cross-spawn';
import { incrementVersion, pendingSources, releaseState } from './release-policy.js';

const root = process.cwd();
const config = JSON.parse(readFileSync('.github/release-config.json', 'utf8'));
/** @param {string} command @param {string[]} args @param {{cwd?: string, capture?: boolean, env?: NodeJS.ProcessEnv}} [options] */
function run(command, args, { cwd = root, capture = false, env = process.env } = {}) {
  const result = spawn.sync(command, args, { cwd, env, encoding: 'utf8', windowsHide: true, stdio: capture ? 'pipe' : 'inherit' });
  if (result.error || result.status !== 0) throw new Error(`${command} ${args[0]} failed (${result.status})`);
  return result.stdout?.trim() ?? '';
}
/** @param {string[]} args */
const git = args => run('git', args, { capture: true });
/** @param {string} key @param {string} value */
function output(key, value) {
  if (!process.env.GITHUB_OUTPUT) throw new Error('Missing Actions output');
  appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
}
async function completedTags() {
  const tags = new Set();
  for (let page = 1; ; page++) {
    const releases = JSON.parse(run('gh', ['api', `repos/${config.repository}/releases?per_page=100&page=${page}`], { capture: true }));
    for (const release of releases) if (!release.draft && !release.prerelease) tags.add(release.tag_name);
    if (releases.length < 100) return tags;
  }
}
/** @param {string} name @param {string} version */
async function registered(name, version) {
  const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}/${version}?verify=${Date.now()}`);
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`Registry returned ${response.status}`);
  return response.json();
}
/** @param {string} name @param {string} version @param {string} integrity */
async function waitForArchive(name, version, integrity) {
  const deadline = Date.now() + 15 * 60000;
  while (Date.now() < deadline) {
    const metadata = await registered(name, version);
    if (metadata?.dist?.integrity) {
      if (metadata.dist.integrity !== integrity) throw new Error(`Immutable registry archive differs for ${version}`);
      const response = await fetch(`${metadata.dist.tarball}?verify=${Date.now()}`);
      if (response.ok) {
        const bytes = Buffer.from(await response.arrayBuffer());
        if (`sha512-${createHash('sha512').update(bytes).digest('base64')}` !== integrity) throw new Error('Registry archive checksum differs');
        return;
      }
    }
    await delay(10000);
  }
  throw new Error(`Registry did not expose the checked archive ${version}; rerun this release`);
}

/** @param {string} name @param {string} version */
async function waitForLatest(name, version) {
  const deadline = Date.now() + 15 * 60000;
  while (Date.now() < deadline) {
    const response = await fetch(`https://registry.npmjs.org/-/package/${encodeURIComponent(name)}/dist-tags?verify=${Date.now()}`);
    if (response.ok && (await response.json()).latest === version) {
      try {
        const actual = run('npx', ['-y', '--prefer-online', `${name}@latest`, '--version'], { capture: true });
        if (actual === version) return;
      } catch { /* Registry metadata and tarball availability may propagate separately. */ }
    }
    await delay(10000);
  }
  throw new Error(`npx latest did not resolve ${version}; rerun this release`);
}

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_REPOSITORY !== config.repository) throw new Error('Release queue runs only in the configured GitHub Actions repository');
git(['fetch', 'origin', config.branch, '--tags']);
const head = git(['rev-parse', `origin/${config.branch}`]);
const completed = process.argv[2] === 'check' ? new Set() : await completedTags();
if (process.argv[2] === 'check') {
  for (const source of JSON.parse(process.env.RELEASE_SOURCES ?? '[]')) {
    if (!/^[a-f0-9]{40}$/.test(source)) throw new Error('Invalid source commit');
    mkdirSync('.tmp', { recursive: true });
    const work = resolve('.tmp', `check-${source}`);
    git(['worktree', 'add', '--detach', work, source]);
    try {
      run('npm', ['ci', '--ignore-scripts'], { cwd: work });
      run('npm', ['run', 'check'], { cwd: work });
    } finally { git(['worktree', 'remove', '--force', work]); }
  }
} else if (process.argv[2] === 'plan') {
  const sources = pendingSources(git, { baseline: config.baseline, head, completedTags: completed });
  output('sources', JSON.stringify(sources)); output('has_sources', String(sources.length > 0));
} else if (process.argv[2] === 'publish') {
  /** @type {string[]} */
  const sources = JSON.parse(process.env.RELEASE_SOURCES ?? '[]');
  const eligible = new Set(pendingSources(git, { baseline: config.baseline, head, completedTags: completed }));
  for (const source of sources) {
    if (!/^[a-f0-9]{40}$/.test(source)) throw new Error('Invalid source commit');
    if (!eligible.has(source)) continue;
    const state = releaseState(git);
    let assignment = state.assignments.get(source);
    const bump = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && source === process.env.GITHUB_SHA ? process.env.RELEASE_BUMP ?? 'patch' : 'patch';
    const version = assignment?.version ?? incrementVersion(state.latest, bump);
    const tag = assignment?.tag ?? `v${version}`;
    mkdirSync('.tmp', { recursive: true });
    const work = resolve('.tmp', `release-${version}`);
    git(['worktree', 'add', '--detach', work, assignment?.commit ?? source]);
    try {
      if (!assignment) {
        run('npm', ['version', version, '--no-git-tag-version', '--ignore-scripts'], { cwd: work });
        run('git', ['add', 'package.json', 'package-lock.json'], { cwd: work });
        const date = git(['show', '-s', '--format=%cI', source]);
        run('git', ['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com', '-c', 'commit.gpgsign=false', 'commit', '-m', `Release ${version}\n\nRelease-Source: ${source}\nRelease-Version: ${version}`], { cwd: work, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
        const commit = run('git', ['rev-parse', 'HEAD'], { cwd: work, capture: true });
        git(['tag', tag, commit]);
        // Reserve the exact source/version assignment before any registry write.
        git(['push', 'origin', `refs/tags/${tag}`]);
        assignment = { commit, version, tag };
      }
      run('npm', ['ci', '--ignore-scripts'], { cwd: work });
      const pkg = JSON.parse(readFileSync(join(work, 'package.json'), 'utf8'));
      if (pkg.name !== config.packageName || pkg.version !== version || pkg.private === true || pkg.repository?.url !== `git+https://github.com/${config.repository}.git`) throw new Error('Unexpected release package');
      const packed = JSON.parse(run('npm', ['pack', '--ignore-scripts', '--json'], { cwd: work, capture: true }));
      const archive = Array.isArray(packed) ? packed[0] : Object.values(packed)[0];
      const path = join(work, archive.filename);
      run(process.execPath, [join(root, 'scripts/verify-package.js'), path], { cwd: work });
      run(process.execPath, [join(root, 'scripts/smoke-package.js'), path, version], { cwd: work });
      const existing = await registered(pkg.name, version);
      if (existing?.dist?.integrity && existing.dist.integrity !== archive.integrity) throw new Error('Assigned version already contains a different archive');
      if (!existing) {
        try { run('npm', ['publish', path, '--ignore-scripts', '--access', 'public', '--tag', config.channel, '--provenance'], { cwd: work }); }
        catch { console.error('Publication result is uncertain; checking the assigned immutable version before failing.'); await waitForArchive(pkg.name, version, archive.integrity); }
      }
      await waitForArchive(pkg.name, version, archive.integrity);
      await waitForLatest(pkg.name, version);
      run('gh', ['release', 'create', tag, '--repo', config.repository, '--verify-tag', '--title', tag, '--notes', `Source commit: [${source}](https://github.com/${config.repository}/commit/${source})`]);
      console.log(`Completed ${tag} for source ${source}`);
    } finally { git(['worktree', 'remove', '--force', work]); }
  }
} else throw new Error('Usage: node scripts/release-queue.js plan|check|publish');
