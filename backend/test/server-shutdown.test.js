const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const http = require('node:http');
const { test } = require('node:test');
const { installGracefulShutdown } = require('../src/server-shutdown');

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve(`http://127.0.0.1:${server.address().port}`);
    });
  });
}

function get(url) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, (response) => {
      response.resume();
      response.once('end', () => resolve(response.statusCode));
    });
    request.once('error', reject);
  });
}

test('shutdown stops new requests, finishes active requests, then closes the pool once', async () => {
  let requestStarted;
  const activeRequestStarted = new Promise((resolve) => {
    requestStarted = resolve;
  });
  let requestFinished = false;
  let poolEndCount = 0;
  let closeCount = 0;
  const server = http.createServer((req, res) => {
    requestStarted();
    setTimeout(() => {
      requestFinished = true;
      res.end('finished');
    }, 40);
  });
  const url = await listen(server);
  const close = server.close.bind(server);
  server.close = (callback) => {
    closeCount += 1;
    return close(callback);
  };
  const processObject = new EventEmitter();
  const shutdown = installGracefulShutdown(
    server,
    {
      async end() {
        poolEndCount += 1;
        assert.equal(requestFinished, true);
      },
    },
    { processObject, timeoutMs: 1000, logger: { log() {}, warn() {}, error() {} } }
  );
  const activeRequest = get(url);
  await activeRequestStarted;

  processObject.emit('SIGTERM');
  processObject.emit('SIGINT');
  await assert.rejects(get(url));
  assert.equal(await activeRequest, 200);
  await shutdown('SIGTERM');

  assert.equal(server.listening, false);
  assert.equal(closeCount, 1);
  assert.equal(poolEndCount, 1);
});

test('shutdown force-closes connections after the graceful timeout', async () => {
  let requestStarted;
  const activeRequestStarted = new Promise((resolve) => {
    requestStarted = resolve;
  });
  let poolEndCount = 0;
  const server = http.createServer(() => {
    requestStarted();
  });
  const url = await listen(server);
  const processObject = new EventEmitter();
  const messages = [];
  const shutdown = installGracefulShutdown(
    server,
    { async end() { poolEndCount += 1; } },
    {
      processObject,
      timeoutMs: 30,
      logger: {
        log(message) { messages.push(message); },
        warn(message) { messages.push(message); },
        error(message) { messages.push(message); },
      },
    }
  );
  const activeRequest = get(url).catch((error) => error);
  await activeRequestStarted;

  processObject.emit('SIGTERM');
  await shutdown('SIGTERM');

  assert.ok(await activeRequest instanceof Error);
  assert.equal(server.listening, false);
  assert.equal(poolEndCount, 1);
  assert.ok(messages.some((message) => message.includes('closing remaining connections')));
});

test('shutdown errors are logged safely and do not skip pool cleanup', async () => {
  const messages = [];
  const processObject = new EventEmitter();
  const serverError = Object.assign(new Error('sensitive connection details'), {
    code: 'E_HTTP_CLOSE',
  });
  const poolError = Object.assign(new Error('postgres://private-credentials'), {
    code: 'E_POOL_CLOSE',
  });
  let poolEndCount = 0;
  const server = {
    close(callback) {
      callback(serverError);
    },
  };
  const shutdown = installGracefulShutdown(
    server,
    {
      async end() {
        poolEndCount += 1;
        throw poolError;
      },
    },
    {
      processObject,
      logger: {
        log(message) { messages.push(message); },
        warn(message) { messages.push(message); },
        error(message) { messages.push(message); },
      },
    }
  );

  processObject.emit('SIGTERM');
  await shutdown('SIGTERM');

  assert.equal(poolEndCount, 1);
  assert.equal(processObject.exitCode, 1);
  assert.ok(messages.some((message) => message.includes('(E_HTTP_CLOSE)')));
  assert.ok(messages.some((message) => message.includes('(E_POOL_CLOSE)')));
  assert.doesNotMatch(messages.join('\n'), /sensitive connection details|private-credentials/);
});
