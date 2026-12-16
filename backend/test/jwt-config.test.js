const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { afterEach, test } = require('node:test');

const { getJwtSecret, validateJwtSecret } = require('../src/config/jwt');
const originalJwtSecret = process.env.JWT_SECRET;

afterEach(() => {
  if (originalJwtSecret === undefined) {
    delete process.env.JWT_SECRET;
  } else {
    process.env.JWT_SECRET = originalJwtSecret;
  }
});

test('JWT configuration rejects a missing secret', () => {
  delete process.env.JWT_SECRET;

  assert.throws(validateJwtSecret, {
    status: 500,
    message: 'JWT_SECRET is required and must not be empty.',
  });
});

test('JWT configuration rejects an empty or whitespace-only secret', () => {
  for (const secret of ['', ' '.repeat(32)]) {
    process.env.JWT_SECRET = secret;
    assert.throws(validateJwtSecret, {
      status: 500,
      message: 'JWT_SECRET is required and must not be empty.',
    });
  }
});

test('JWT configuration rejects a secret shorter than 32 UTF-8 bytes', () => {
  process.env.JWT_SECRET = 'short-secret';

  assert.throws(validateJwtSecret, {
    status: 500,
    message: 'JWT_SECRET must be at least 32 UTF-8 bytes.',
  });
});

test('JWT configuration accepts and returns a secret at least 32 bytes long', () => {
  const secret = '0123456789abcdef'.repeat(2);
  process.env.JWT_SECRET = secret;

  assert.equal(validateJwtSecret(), undefined);
  assert.equal(getJwtSecret(), secret);
});

test('server exits before listening when JWT configuration is invalid', () => {
  const serverPath = path.resolve(__dirname, '..', 'src', 'server.js');
  const result = spawnSync(process.execPath, [serverPath], {
    cwd: path.resolve(__dirname, '..'),
    encoding: 'utf8',
    timeout: 5000,
    windowsHide: true,
    env: {
      ...process.env,
      DATABASE_URL:
        'postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=verify-full',
      JWT_SECRET: 'too-short',
    },
  });

  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /Invalid JWT configuration: JWT_SECRET must be at least 32 UTF-8 bytes\./
  );
  assert.doesNotMatch(result.stdout + result.stderr, /API server listening/);
  assert.doesNotMatch(result.stdout + result.stderr, /too-short/);
});
