const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;

function getErrorCode(error) {
  if (typeof error?.code === 'string' && /^[A-Z0-9_]+$/.test(error.code)) {
    return error.code;
  }

  return 'Error';
}

function installGracefulShutdown(
  server,
  pool,
  {
    processObject = process,
    logger = console,
    timeoutMs = DEFAULT_SHUTDOWN_TIMEOUT_MS,
  } = {}
) {
  let shutdownPromise;

  async function performShutdown(signal) {
    let shutdownFailed = false;
    let timeout;
    logger.log(`Received ${signal}; stopping the HTTP server.`);

    try {
      const serverClosed = new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });
      const timeoutElapsed = new Promise((resolve) => {
        timeout = setTimeout(() => resolve(true), timeoutMs);
      });
      const timedOut = await Promise.race([
        serverClosed.then(() => false),
        timeoutElapsed,
      ]);

      if (timedOut) {
        logger.warn(
          `HTTP shutdown exceeded ${timeoutMs}ms; closing remaining connections.`
        );
        server.closeAllConnections();
        await serverClosed;
      }

      logger.log('HTTP server closed.');
    } catch (error) {
      shutdownFailed = true;
      logger.error(`HTTP server shutdown failed (${getErrorCode(error)}).`);
    } finally {
      clearTimeout(timeout);
    }

    try {
      await pool.end();
      logger.log('PostgreSQL connection pool closed.');
    } catch (error) {
      shutdownFailed = true;
      logger.error(`PostgreSQL connection pool shutdown failed (${getErrorCode(error)}).`);
    }

    if (shutdownFailed) {
      processObject.exitCode = 1;
    }
  }

  function shutdown(signal) {
    if (!shutdownPromise) {
      shutdownPromise = performShutdown(signal);
    }

    return shutdownPromise;
  }

  processObject.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  processObject.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  return shutdown;
}

module.exports = { installGracefulShutdown };
