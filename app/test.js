const test = require('node:test');
const assert = require('node:assert');
const { spawn, execFileSync } = require('child_process');

test('server returns the configured values', async (t) => {
  const server = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env: { ...process.env, PORT: '3100', APP_MESSAGE: 'test-message', APP_ENV: 'ci' }
  });
  t.after(() => server.kill());

  // Wait for the "Listening on" log line
  await new Promise((resolve, reject) => {
    server.stdout.once('data', resolve);
    server.once('exit', (code) => reject(new Error(`server exited with ${code}`)));
  });

  const res = await fetch('http://127.0.0.1:3100');
  const body = await res.json();
  assert.strictEqual(res.status, 200);
  assert.strictEqual(body.message, 'test-message');
  assert.strictEqual(body.env, 'prod');
});

test('task runs to completion', () => {
  const out = execFileSync(process.execPath, ['task.js', 'ci-task'], { cwd: __dirname });
  assert.match(out.toString(), /ci-task completed/);
});
