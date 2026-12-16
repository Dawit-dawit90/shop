const { pool, testDatabaseConnection } = require('./database');

async function main() {
  try {
    await testDatabaseConnection();
    console.log('PostgreSQL connection successful.');
  } catch (error) {
    const code = typeof error.code === 'string' ? ` (${error.code})` : '';
    console.error(
      `PostgreSQL connection failed${code}. Check backend/.env and Neon availability; connection details were not logged.`
    );
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main().catch(() => {
  console.error('The PostgreSQL connection check could not finish cleanly.');
  process.exitCode = 1;
});
