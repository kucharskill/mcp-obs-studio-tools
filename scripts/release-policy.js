/** @param {string} version */
export function versionParts(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Unsupported stable version: ${version}`);
  return version.split('.').map(Number);
}

/** @param {string} current @param {string} bump */
export function incrementVersion(current, bump = 'patch') {
  const [major, minor, patch] = versionParts(current);
  if (bump === 'major') return `${major + 1}.0.0`;
  if (bump === 'minor') return `${major}.${minor + 1}.0`;
  if (bump === 'patch') return `${major}.${minor}.${patch + 1}`;
  throw new Error('Release increment must be patch, minor or major');
}

/** Tags persist assignments before publication, including interrupted releases.
 * @param {(args: string[]) => string} git */
export function releaseState(git) {
  /** @type {Map<string, {version: string, tag: string, commit: string}>} */
  const assignments = new Map();
  const versions = [];
  for (const tag of git(['tag', '--list', 'v*']).split('\n').filter(Boolean)) {
    if (!/^v\d+\.\d+\.\d+$/.test(tag)) continue;
    const version = tag.slice(1);
    versions.push(version);
    const commit = git(['rev-parse', `${tag}^{commit}`]);
    const message = git(['show', '-s', '--format=%B', commit]);
    const source = /^Release-Source: ([a-f0-9]{40})$/m.exec(message)?.[1];
    if (!source) continue;
    if (!message.includes(`Release-Version: ${version}`) || git(['rev-parse', `${commit}^`]) !== source) throw new Error(`Invalid release assignment: ${tag}`);
    if (assignments.has(source)) throw new Error(`Multiple versions assigned to source ${source}`);
    assignments.set(source, { version, tag, commit });
  }
  versions.sort((a, b) => {
    const av = versionParts(a), bv = versionParts(b);
    return av[0] - bv[0] || av[1] - bv[1] || av[2] - bv[2];
  });
  return { assignments, latest: versions.at(-1) ?? '0.0.0' };
}

/** Include every reachable source commit, regardless of paths or commit subject.
 * @param {(args: string[]) => string} git
 * @param {{baseline: string, head: string, completedTags: Set<string>}} options */
export function pendingSources(git, { baseline, head, completedTags }) {
  const { assignments } = releaseState(git);
  const bookkeeping = new Set([...assignments.values()].map(value => value.commit));
  return git(['rev-list', '--reverse', '--topo-order', `${baseline}..${head}`]).split('\n').filter(Boolean).filter(source => {
    if (bookkeeping.has(source)) return false;
    const assignment = assignments.get(source);
    return !assignment || !completedTags.has(assignment.tag);
  });
}
