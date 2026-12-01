const http = require('http');

const PORT = process.env.PORT || 3000;

http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    message: process.env.APP_MESSAGE || 'no message',
    env: process.env.APP_ENV || 'unset',
    apiKeyLoaded: Boolean(process.env.API_KEY)
  }) + '\n');
}).listen(PORT, () => console.log(`Listening on ${PORT}`));
