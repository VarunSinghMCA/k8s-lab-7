const name = process.argv[2] || 'task';

console.log(`[${new Date().toISOString()}] ${name} started`);
console.log(`env=${process.env.APP_ENV || 'unset'}`);
console.log(`apiKeyLoaded=${Boolean(process.env.API_KEY)}`);
console.log(`${name} completed`);
