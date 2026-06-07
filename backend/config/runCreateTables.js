const { createTables } = require('./createTables');

(async () => {
  await createTables();
  process.exit(0);
})();
