const path = require('node:path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const { validateJwtSecret } = require('./config/jwt');
let jwtConfigurationError;

try {
  validateJwtSecret();
} catch (error) {
  jwtConfigurationError = error;
}

if (jwtConfigurationError) {
  console.error(`Invalid JWT configuration: ${jwtConfigurationError.message}`);
  process.exitCode = 1;
} else {
  const app = require('./app');
  const { pool } = require('./config/database');
  const { installGracefulShutdown } = require('./server-shutdown');
  const port = Number(process.env.PORT || 3000);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('PORT must be an integer between 1 and 65535.');
    process.exitCode = 1;
  } else {
    const server = app.listen(port, () => {
      console.log(`API server listening on port ${port}`);
    });

    server.on('error', (error) => {
      console.error('Failed to start API server:', error.message);
      process.exitCode = 1;
    });
    installGracefulShutdown(server, pool);
  }
}
