import test from 'node:test';
import assert from 'node:assert/strict';
import { owner, fetchPublicRepos, fetchStarredRepos, summarize, updateReadme, updateLanguages, renderSnapshot } from './update-profile.mjs';

const repo = (overrides = {}) => ({ private: false, owner: { login: owner }, fork: false, stargazers_count: 3, ...overrides });

test('public counts exclude private and other owners; stars exclude forks', () => {
  const stats = summarize([repo(), repo({ fork: true, stargazers_count: 100 }), repo({ private: true }), repo({ owner: { login: 'other' } })], [{ id: 11 }, { id: 12 }], new Date('2026-10-20T00:00:00Z'));
  assert.deepEqual(stats, { publicRepos: 2, originals: 1, starred: 2, languages: [], starsReceived: 3, date: '2026-10-20' });
  assert.match(renderSnapshot(stats), /2 public repositories, 2 repositories starred, 3 stars received/);
  assert.throws(() => summarize([]), /No public repositories/);
});

test('fetches subsequent pages and stops after the partial page', async () => {
  const urls = [];
  const repos = await fetchPublicRepos(async url => {
    urls.push(url);
    return { ok: true, json: async () => urls.length === 1 ? Array.from({ length: 100 }, () => repo()) : [repo()] };
  });
  assert.equal(repos.length, 101);
  assert.equal(urls.length, 2);
  assert.match(urls[0], new RegExp(`/users/${owner}/repos\\?`));
  assert.match(urls[1], /page=2$/);
  await assert.rejects(fetchPublicRepos(async () => ({ ok: false, status: 403 })), /403/);
  await assert.rejects(fetchPublicRepos(async () => ({ ok: true, json: async () => ({ message: 'error' }) })), /repository array/);
});

test('replaces only the stats block and rejects malformed markers', () => {
  const stats = summarize([repo()], []);
  const input = 'Before\n<!-- STATS:START -->\nold\n<!-- STATS:END -->\nAfter';
  const output = updateReadme(input, stats);
  assert.ok(output.startsWith('Before\n<!-- STATS:START -->'));
  assert.ok(output.endsWith('<!-- STATS:END -->\nAfter'));
  assert.match(output, /1 public repositories · 0 repositories starred/);
  assert.equal(updateReadme(output, stats), output);
  for (const invalid of ['', '<!-- STATS:END --><!-- STATS:START -->', input + '<!-- STATS:START -->']) {
    assert.throws(() => updateReadme(invalid, stats), /stats markers/);
  }
});


test('starred repository count follows GitHub public starred pagination', async () => {
  const urls = [];
  const entries = await fetchStarredRepos(async url => {
    urls.push(url);
    return { ok: true, json: async () => urls.length === 1
      ? Array.from({ length: 100 }, (_, id) => ({ id }))
      : [{ id: 101 }] };
  });
  assert.equal(entries.length, 101);
  assert.match(urls[0], new RegExp(`/users/${owner}/starred\\\\?`));
  assert.equal(urls.length, 2);
  const s = summarize([repo()], entries);
  assert.equal(s.starred, 101);
  await assert.rejects(fetchStarredRepos(async () => ({ ok: false, status: 403 })), /403/);
  await assert.rejects(fetchStarredRepos(async () => ({ ok: true, json: async () => ({ error: 'bad data' }) })), /starred repository array/);
  assert.throws(() => summarize([repo()], null), /Starred repository data unavailable/);
});


test('language summary tracks original public repositories, not private data or forks', () => {
  const stats = summarize([
    repo({ language: 'Python' }),
    repo({ language: 'Python' }),
    repo({ language: 'Go' }),
    repo({ language: 'Rust', fork: true }),
    repo({ language: 'TypeScript', private: true }),
    repo({ language: 'JavaScript', owner: { login: 'other' } }),
  ], []);
  assert.deepEqual(stats.languages, [['Python', 2], ['Go', 1]]);
  const before = 'Before\n<!-- LANGUAGES:START -->\nold\n<!-- LANGUAGES:END -->\nAfter';
  const changed = updateLanguages(before, stats);
  assert.match(changed, /Python \(2\) · Go \(1\)/);
  assert.equal(updateLanguages(changed, stats), changed);
  assert.throws(() => updateLanguages('without markers', stats), /language markers/);
  assert.doesNotMatch(changed, /Rust|TypeScript|JavaScript/);
});

test('featured work uses current project links and avoids obsolete portfolio cards', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const readme = await readFile(fileURLToPath(new URL('../README.md', import.meta.url)), 'utf8');
  const projects = ['RescuePC', 'TestLab3D', 'DeskWidgets', 'Hardware Analyzer Pro'];
  const selected = readme.split('## Selected work')[1].split('## My toolkit')[0];
  let previous = -1;
  for (const project of projects) {
    const index = selected.indexOf(project);
    assert.ok(index > previous, `Missing or out-of-order project: ${project}`);
    previous = index;
  }
  assert.match(selected, /tyler-keesee\.github\.io\/TestLab3D-Web\//);
  assert.match(selected, /github\.com\/Tyler-Keesee\/TestLab3D-Web/);
  assert.match(selected, /github\.com\/Tyler-Keesee\/Productivity-Booster/);
  assert.doesNotMatch(selected, /Electrical Engineering Learning Lab|PyLearn IDE|Bully: Scholarship Edition PC Fix/);
  assert.match(readme, /assets\/header\.svg/);
  assert.match(readme, /assets\/github-snapshot\.svg/);
  assert.doesNotMatch(readme, /github.com\/RescuePC\/|rescuepc-repairs.github.io\/Portfolio/);
  assert.match(readme, /five minutes/);
  assert.match(readme, /<!-- STATS:START -->/);
  assert.match(readme, /<!-- LANGUAGES:START -->/);
});

test('profile keeps its graphics, project destinations and evidence boundaries', async () => {
  const { readFile } = await import('node:fs/promises');
  const root = new URL('../', import.meta.url);
  const readme = await readFile(new URL('README.md', root), 'utf8');
  for (const file of ['assets/header.svg', 'assets/github-snapshot.svg']) {
    const svg = await readFile(new URL(file, root), 'utf8');
    assert.match(svg, /<svg\b/);
    assert.ok(readme.includes(file));
  }
  const selected = readme.split('## Selected work')[1].split('## My toolkit')[0];
  assert.equal((selected.match(/<td\b/g) || []).length, 4);
  assert.equal((selected.match(/<\/td>/g) || []).length, 4);
  for (const url of [
    'https://www.rescuepcrepairs.com/',
    'https://tyler-keesee.github.io/TestLab3D-Web/',
    'https://github.com/Tyler-Keesee/TestLab3D-Web',
    'https://github.com/Tyler-Keesee/Productivity-Booster',
    'https://github.com/Tyler-Keesee/Hardware-Analyzer-Pro'
  ]) assert.ok(selected.includes(url), 'Missing project link: ' + url);
  assert.match(selected, /Compiled preview files/);
  assert.match(selected, /Development source is private/);
  assert.match(selected, /not a substitute for certified physical testing/);
  for (const marker of ['STATS:START','STATS:END','LANGUAGES:START','LANGUAGES:END'])
    assert.equal(readme.split('<!-- ' + marker + ' -->').length, 2);
});
