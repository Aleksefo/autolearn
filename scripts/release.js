#!/usr/bin/env node

/**
 * One command to ship whatever is committed.
 *
 *   bun run release                    decides by itself: update over the air, or new build
 *   bun run release "Fixed the totals" same, with the update description given up front
 *   bun run release --dry-run          only says what it would do; publishes and changes nothing
 *   bun run release --ota              update over the air even if native changes are detected
 *   bun run release --build            make a new build even if nothing native changed
 *   bun run release --local            when a build is needed, make it on this Mac and upload it
 *                                      (no cloud build quota; needs the Android SDK and Java)
 *   bun run release --yes              no questions: suggested version, build confirmed (an
 *                                      update still needs its description on the command line)
 *
 * How it decides: the native fingerprint of the project is compared with the one EAS recorded
 * for the latest finished build. Same fingerprint: the installed apps can run this code, so it
 * goes out over the air. Different: the version is raised, a new build is made, and the previous
 * version gets one last update that replaces the app with an "Update required" screen linking
 * to the new .apk.
 *
 * That last update is bundled from the commit of the newest update EAS has for that version (or
 * of the build itself when it never got one). That is code the installed apps are known to run,
 * which the current code with its new native libraries would not be.
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');

const ROOT = path.join(__dirname, '..');
const APP_JSON = path.join(ROOT, 'app.json');
const LOCAL_BUILDS = path.join(ROOT, 'scripts', 'local-builds.json');
const PLATFORM = 'android';
const PROFILE = 'preview';
const NOTICE_VARIABLE = 'EXPO_PUBLIC_UPDATE_REQUIRED_URL';

let rl;

/** Asks on the terminal. Resolves to '' when input ends, so piped or closed input cannot hang. */
function ask(question) {
  rl ??= readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  return new Promise(resolve => {
    const onClose = () => resolve('');
    rl.once('close', onClose);
    rl.question(question, answer => {
      rl.off('close', onClose);
      resolve(answer.trim());
    });
  });
}

function fail(message) {
  rl?.close();
  console.error(`\n${message}`);
  process.exit(1);
}

/** Runs a command and returns what it printed; its progress messages go to the terminal. */
function capture(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['inherit', 'pipe', options.quiet ? 'ignore' : 'inherit'],
    ...options,
  });
  if (result.error) fail(`Could not run ${command}: ${result.error.message}`);
  return { ok: result.status === 0, output: (result.stdout ?? '').trim() };
}

/** Runs a command attached to the terminal; true when it succeeded. */
function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    stdio: 'inherit',
    ...options,
  });
  if (result.error) fail(`Could not run ${command}: ${result.error.message}`);
  return result.status === 0;
}

function parseArgs(args) {
  const flags = {
    ota: false,
    build: false,
    dryRun: false,
    local: false,
    yes: false,
  };
  const words = [];
  for (const arg of args) {
    if (arg === '--ota') flags.ota = true;
    else if (arg === '--build') flags.build = true;
    else if (arg === '--dry-run') flags.dryRun = true;
    else if (arg === '--local') flags.local = true;
    else if (arg === '--yes') flags.yes = true;
    else if (arg.startsWith('--')) fail(`Unknown option ${arg}.`);
    else words.push(arg);
  }
  if (flags.ota && flags.build) fail('Use either --ota or --build, not both.');
  return { ...flags, message: words.join(' ').trim() };
}

const readAppJson = () => JSON.parse(fs.readFileSync(APP_JSON, 'utf8')).expo;
const readVersion = () => readAppJson().version;
/** Name for files and temporary folders, e.g. "drugumentary". */
const appName = () => readAppJson().slug.toLowerCase();

/**
 * EAS keeps a fingerprint for a build uploaded from this Mac, but neither its version nor its
 * commit. Those are recorded here per fingerprint, in a file that is committed with the release.
 */
function readLocalBuilds() {
  try {
    return JSON.parse(fs.readFileSync(LOCAL_BUILDS, 'utf8'));
  } catch {
    return {};
  }
}

function recordLocalBuild(fingerprint, version) {
  const commit = capture('git', ['rev-parse', 'HEAD'], { quiet: true }).output;
  const builds = { ...readLocalBuilds(), [fingerprint]: { version, commit } };
  fs.writeFileSync(LOCAL_BUILDS, `${JSON.stringify(builds, null, 2)}\n`);
  const saved =
    run('git', ['add', '--', LOCAL_BUILDS]) &&
    run('git', [
      'commit',
      '--quiet',
      '-m',
      `Record build ${version}`,
      '--',
      LOCAL_BUILDS,
    ]);
  if (!saved)
    console.error(
      `Could not commit ${path.relative(ROOT, LOCAL_BUILDS)}. Commit it.`,
    );
}

/** Changes only the version line, so the rest of app.json keeps its formatting. */
function writeVersion(from, to) {
  const text = fs.readFileSync(APP_JSON, 'utf8');
  const line = `"version": "${from}"`;
  if (text.split(line).length !== 2)
    fail(`Expected exactly one ${line} in app.json.`);
  fs.writeFileSync(APP_JSON, text.replace(line, `"version": "${to}"`));
}

function nextMinor(version) {
  const [major, minor] = version.split('.').map(Number);
  return `${major}.${minor + 1}.0`;
}

function buildProfileEnv() {
  const eas = JSON.parse(fs.readFileSync(path.join(ROOT, 'eas.json'), 'utf8'));
  return eas.build?.[PROFILE]?.env ?? {};
}

/**
 * The newest finished build testers can have installed, as EAS reports it. A build made on this
 * Mac and uploaded has no profile name, so builds are filtered here and not by EAS: anything
 * for internal distribution that is not a development build counts.
 */
function latestBuild() {
  const { ok, output } = capture('bunx', [
    'eas-cli',
    'build:list',
    '--platform',
    PLATFORM,
    '--distribution',
    'internal',
    '--status',
    'finished',
    '--limit',
    '10',
    '--json',
    '--non-interactive',
  ]);
  if (!ok)
    fail(
      'Could not read the build list from EAS. Are you logged in (bunx eas-cli login)?',
    );
  const build = JSON.parse(output).find(
    item => (item.buildProfile ?? PROFILE) === PROFILE,
  );
  if (build && !build.appVersion) {
    const known = readLocalBuilds()[build.fingerprint?.hash];
    if (!known) {
      fail(
        `The latest build (${build.id}) was uploaded from a computer and ` +
          `${path.relative(ROOT, LOCAL_BUILDS)} has no entry for its fingerprint, so its version ` +
          'is unknown. Add { "<fingerprint>": { "version": "...", "commit": "..." } } there.',
      );
    }
    build.appVersion = known.version;
    build.gitCommitHash = known.commit;
  }
  return build;
}

/** Builds in the EAS cloud and waits. Returns the .apk link, or undefined when it failed. */
function buildInCloud() {
  const result = capture('bunx', [
    'eas-cli',
    'build',
    '--platform',
    PLATFORM,
    '--profile',
    PROFILE,
    '--non-interactive',
    '--wait',
    '--json',
  ]);
  try {
    return result.ok
      ? JSON.parse(result.output)[0].artifacts.applicationArchiveUrl
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Builds on this Mac with the same profile and signing key, then uploads the .apk to EAS so it
 * has a download link and is recorded, with its fingerprint, as the latest build. Returns the
 * link, or undefined when the build or the upload failed.
 */
function buildLocally(version, fingerprint) {
  const file = path.join(ROOT, 'dist', `${appName()}-${version}.apk`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.rmSync(file, { force: true });
  const built = run('bunx', [
    'eas-cli',
    'build',
    '--local',
    '--platform',
    PLATFORM,
    '--profile',
    PROFILE,
    '--non-interactive',
    '--output',
    file,
  ]);
  if (!built || !fs.existsSync(file)) return undefined;
  console.log(`\nBuilt ${path.relative(ROOT, file)}. Uploading it to EAS...\n`);

  const upload = capture('bunx', [
    'eas-cli',
    'upload',
    '--platform',
    PLATFORM,
    '--build-path',
    file,
    '--fingerprint',
    fingerprint,
    '--json',
    '--non-interactive',
  ]);
  let page;
  try {
    page = upload.ok ? JSON.parse(upload.output).url : undefined;
  } catch {
    page = undefined;
  }
  if (!page) {
    console.error(`The .apk was built but not uploaded. It is at ${file}`);
    return undefined;
  }
  recordLocalBuild(fingerprint, version);
  // The upload answers with the build page, which can ask for a login. Prefer the file link.
  const view = capture('bunx', [
    'eas-cli',
    'build:view',
    page.split('/').pop(),
    '--json',
  ]);
  try {
    return JSON.parse(view.output).artifacts.applicationArchiveUrl || page;
  } catch {
    return page;
  }
}

function localFingerprint() {
  const { ok, output } = capture(
    'bunx',
    ['@expo/fingerprint', 'fingerprint:generate', '--platform', PLATFORM],
    { quiet: true },
  );
  if (!ok) fail('Could not compute the native fingerprint of the project.');
  return JSON.parse(output).hash;
}

/**
 * The commit of the newest code the installed apps of a build are running, as EAS recorded it:
 * the latest update published for that version, or the build's own commit if there is none.
 */
function lastReleasedCommit(build) {
  const list = capture('bunx', [
    'eas-cli',
    'update:list',
    '--branch',
    PROFILE,
    '--limit',
    '50',
    '--json',
    '--non-interactive',
  ]);
  try {
    const groups = JSON.parse(list.output).currentPage;
    const latest = groups.find(
      group => group.runtimeVersion === build.appVersion,
    );
    if (!latest) return build.gitCommitHash;
    const view = capture('bunx', [
      'eas-cli',
      'update:view',
      latest.group,
      '--json',
    ]);
    const updates = JSON.parse(view.output);
    const update =
      updates.find(item => item.platform === PLATFORM) ?? updates[0];
    return update.gitCommitHash;
  } catch {
    return undefined;
  }
}

const commitExists = commit =>
  capture('git', ['cat-file', '-e', `${commit}^{commit}`], { quiet: true }).ok;

/**
 * Publishes the "Update required" screen to the installed apps of an old version. It is bundled
 * from that version's last released commit in a temporary checkout, so the bundle only contains
 * code those apps can run.
 */
function publishNotice(oldVersion, newVersion, url, commit) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${appName()}-notice-`));
  const checkout = path.join(dir, 'app');
  if (!run('git', ['worktree', 'add', '--detach', checkout, commit]))
    return false;

  try {
    const hasScreen = capture(
      'git',
      ['grep', '-l', NOTICE_VARIABLE, '--', 'src'],
      {
        cwd: checkout,
        quiet: true,
      },
    ).ok;
    if (!hasScreen) {
      console.error(
        `The code at ${commit.slice(0, 7)} has no "Update required" screen, so it cannot show one.`,
      );
      return false;
    }
    for (const name of ['.env', '.env.local']) {
      const localEnv = path.join(ROOT, name);
      if (fs.existsSync(localEnv))
        fs.copyFileSync(localEnv, path.join(checkout, name));
    }

    console.log(
      `\nInstalling the packages of ${oldVersion} in a temporary folder...`,
    );
    if (!run('bun', ['install', '--frozen-lockfile'], { cwd: checkout }))
      return false;

    console.log(
      `\nTelling ${oldVersion} installs to download ${newVersion}...\n`,
    );
    return run(
      'bunx',
      [
        'eas-cli',
        'update',
        '--channel',
        PROFILE,
        '--environment',
        PROFILE,
        '--message',
        `Update required: ${newVersion} replaces ${oldVersion}`,
      ],
      {
        cwd: checkout,
        env: { ...process.env, ...buildProfileEnv(), [NOTICE_VARIABLE]: url },
      },
    );
  } finally {
    run('git', ['worktree', 'remove', '--force', checkout]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function releaseOverTheAir(version, message) {
  const text = message || (await ask('What changed? '));
  if (!text) fail('No description given, nothing published.');
  rl?.close();

  if (
    !run('node', [
      path.join(__dirname, 'ota-update.js'),
      '--channel',
      PROFILE,
      text,
    ])
  ) {
    fail('The update was not published.');
  }
  console.log(
    `\nDone. ${version} installs get the update on their next launches.`,
  );
}

async function releaseBuild(version, build, fingerprint, { local, yes }) {
  // A version that already differs from the latest build was raised by an earlier, failed run.
  const raise = build?.appVersion === version;
  let newVersion = version;
  if (raise) {
    const suggestion = nextMinor(version);
    newVersion =
      (yes ? '' : await ask(`New version [${suggestion}]: `)) || suggestion;
    if (!/^\d+\.\d+\.\d+$/.test(newVersion))
      fail(`"${newVersion}" is not a version like 1.2.0.`);
  }
  const answer = yes
    ? 'y'
    : await ask(
        local
          ? `Build ${newVersion} on this Mac and upload it to EAS? (y/N) `
          : `Build ${newVersion} in the EAS cloud (uses build quota)? (y/N) `,
      );
  rl?.close();
  if (answer.toLowerCase() !== 'y') fail('Cancelled, nothing changed.');

  if (raise) {
    writeVersion(version, newVersion);
    if (
      !run('git', [
        'commit',
        '--quiet',
        '-m',
        `Release ${newVersion}`,
        '--',
        'app.json',
      ])
    ) {
      fail('Could not commit the version change in app.json.');
    }
  }

  console.log(
    `\nBuilding ${newVersion}${local ? ' on this Mac' : ''}. This takes a while...\n`,
  );
  const url = local ? buildLocally(newVersion, fingerprint) : buildInCloud();
  if (!url) {
    fail(
      `The build did not finish. The version is already ${newVersion}; run "bun run release" again to retry.`,
    );
  }
  let noticed = false;
  const oldVersion = build?.appVersion;
  if (oldVersion && oldVersion !== newVersion) {
    const commit = lastReleasedCommit(build);
    if (commit && commitExists(commit)) {
      noticed = publishNotice(oldVersion, newVersion, url, commit);
    } else {
      console.error(
        `\nCould not find the commit ${oldVersion} installs run (${commit ?? 'unknown'}).`,
      );
    }
  }

  console.log(`\nBuild ${newVersion} is ready:\n  ${url}\n`);
  if (noticed) {
    console.log(
      `${oldVersion} installs now show "Update required" with that link.`,
    );
  } else if (oldVersion && oldVersion !== newVersion) {
    console.log(
      `${oldVersion} installs were NOT notified. Send them the link yourself.`,
    );
  }
  console.log('Remember to push the release commit (git push).');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  const dirty = capture('git', ['status', '--porcelain'], {
    quiet: true,
  }).output;
  if (dirty && !args.dryRun) {
    fail(
      `Commit or stash your changes first; a release is made from a commit.\n${dirty}`,
    );
  }

  const version = readVersion();
  console.log('Checking the latest build and the native fingerprint...');
  const build = latestBuild();
  const fingerprint = localFingerprint();
  const nativeChanged = !build || build.fingerprint?.hash !== fingerprint;
  const needsBuild =
    args.build ||
    (!args.ota && (nativeChanged || build.appVersion !== version));

  if (build) {
    console.log(
      `\nLatest build: ${build.appVersion} (commit ${build.gitCommitHash?.slice(0, 7)})`,
    );
    console.log(
      `Native code:  ${nativeChanged ? 'CHANGED since that build' : 'unchanged'}`,
    );
  } else {
    console.log('\nNo finished build yet.');
  }
  if (build && nativeChanged) {
    run('bunx', [
      'eas-cli',
      'fingerprint:compare',
      '--build-id',
      build.id,
      '--non-interactive',
    ]);
  }
  console.log(
    needsBuild
      ? '\nThis needs a NEW BUILD: installed apps cannot run it as an update.'
      : `\nThis can go OVER THE AIR to ${version} installs.`,
  );
  if (args.ota && nativeChanged) {
    console.log(
      '--ota given: publishing over the air anyway. Only safe if the JS still runs',
    );
    console.log(
      'on the installed build (for example when just the icon changed).',
    );
  }

  if (args.dryRun) {
    if (dirty)
      console.log(
        '\nNote: there are uncommitted changes; a real run needs a clean tree.',
      );
    rl?.close();
    return;
  }
  if (needsBuild) await releaseBuild(version, build, fingerprint, args);
  else await releaseOverTheAir(version, args.message);
}

main();
