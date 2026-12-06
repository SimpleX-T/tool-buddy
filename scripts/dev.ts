const server = Bun.spawn(['bun', '--watch', 'server/src/index.ts'], {
  stdout: 'inherit',
  stderr: 'inherit',
  env: { ...process.env },
});

const client = Bun.spawn(['bunx', 'vite'], {
  stdout: 'inherit',
  stderr: 'inherit',
  env: { ...process.env },
});

const cleanup = () => {
  server.kill();
  client.kill();
  process.exit(0);
};

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);

await Promise.race([server.exited, client.exited]);
cleanup();

export {};
