#!/usr/bin/env node

/**
 * Publishes an over-the-air update.
 *
 *   bun run ota                        asks what changed, publishes to "preview"
 *   bun run ota "Fixed the totals"     uses the given text, no prompt
 *   bun run ota --channel production   another channel (production asks to confirm)
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const DEFAULT_CHANNEL = 'preview';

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

function parseArgs(args) {
  let channel = DEFAULT_CHANNEL;
  const words = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--channel') channel = args[++i] ?? '';
    else if (args[i].startsWith('--channel='))
      channel = args[i].slice('--channel='.length);
    else words.push(args[i]);
  }
  return { channel, message: words.join(' ').trim() };
}

/**
 * Variables the matching build profile in eas.json is built with. The update has to be bundled
 * with the same values, otherwise it would pick up whatever the local .env file says.
 */
function buildProfileEnv(profile) {
  try {
    const eas = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', 'eas.json'), 'utf8'),
    );
    return eas.build?.[profile]?.env ?? {};
  } catch {
    return {};
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { channel } = args;

  if (!channel) {
    console.error('Missing channel name after --channel.');
    process.exit(1);
  }

  const message = args.message || (await ask('What changed? '));
  if (!message) {
    console.error('No description given, nothing published.');
    process.exit(1);
  }

  if (channel === 'production') {
    const answer = await ask(
      'This goes to everyone on the PRODUCTION channel. Publish? (y/N) ',
    );
    if (answer.toLowerCase() !== 'y') {
      console.error('Cancelled, nothing published.');
      process.exit(1);
    }
  }

  rl?.close();
  console.log(`\nPublishing to the "${channel}" channel: ${message}\n`);

  // Arguments are passed as a list, so quotes or other special characters in the message are safe.
  const result = spawnSync(
    'bunx',
    [
      'eas-cli',
      'update',
      '--channel',
      channel,
      '--environment',
      channel,
      '--message',
      message,
    ],
    { stdio: 'inherit', env: { ...process.env, ...buildProfileEnv(channel) } },
  );

  if (result.error) {
    console.error(`Could not start the update: ${result.error.message}`);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

main();
