const path = require('node:path');
const { StringDecoder } = require('node:string_decoder');
const { createInterface } = require('node:readline/promises');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });

const { pool } = require('../config/database');
const { createInitialAdmin } = require('../services/user-service');

function readHiddenPassword(prompt) {
  const { stdin, stdout } = process;

  if (!stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== 'function') {
    return Promise.reject(new Error('Run this command in an interactive terminal.'));
  }

  return new Promise((resolve, reject) => {
    const decoder = new StringDecoder('utf8');
    let password = '';

    const cleanup = () => {
      stdin.removeListener('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
    };

    const onData = (chunk) => {
      for (const character of decoder.write(chunk)) {
        if (character === '\u0003') {
          cleanup();
          reject(new Error('Password input cancelled.'));
          return;
        }

        if (character === '\r' || character === '\n') {
          cleanup();
          resolve(password);
          return;
        }

        if (character === '\u007f' || character === '\b') {
          password = [...password].slice(0, -1).join('');
        } else if (!/[\u0000-\u001f\u007f]/u.test(character)) {
          password += character;
        }
      }
    };

    stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

async function main() {
  let usernamePrompt;

  try {
    usernamePrompt = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const username = (await usernamePrompt.question('Administrator username: ')).trim();
    usernamePrompt.close();
    usernamePrompt = null;

    const password = await readHiddenPassword('Administrator password (hidden): ');
    const confirmation = await readHiddenPassword('Confirm password (hidden): ');

    if (password !== confirmation) {
      const error = new Error('Passwords do not match.');
      error.status = 400;
      throw error;
    }

    const user = await createInitialAdmin({ username, password });
    console.log(`Initial administrator created with user ID ${user.user_id}.`);
  } catch (error) {
    if (error.status === 400 || error.status === 409) {
      console.error(error.message);
    } else {
      const code = typeof error.code === 'string' ? ` (${error.code})` : '';
      console.error(
        `Administrator creation failed${code}. Check the local configuration; sensitive details were not logged.`
      );
    }

    process.exitCode = 1;
  } finally {
    if (usernamePrompt) {
      usernamePrompt.close();
    }
    await pool.end();
  }
}

main().catch(() => {
  console.error('Administrator creation could not finish cleanly.');
  process.exitCode = 1;
});
