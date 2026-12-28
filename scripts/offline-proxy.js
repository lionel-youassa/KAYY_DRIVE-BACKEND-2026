const net = require('node:net');

const routes = [
  { name: 'core-api', listenPort: 3000, host: 'core-api', port: 3000 },
  { name: 'ia-service', listenPort: 8000, host: 'ia-service', port: 8000 },
  { name: 'osrm-backend', listenPort: 5000, host: 'osrm-backend', port: 5000 },
  { name: 'minio-api', listenPort: 9000, host: 'minio', port: 9000 },
  { name: 'minio-console', listenPort: 9001, host: 'minio', port: 9001 },
];

for (const route of routes) {
  const server = net.createServer((client) => {
    const upstream = net.connect({ host: route.host, port: route.port });
    const shutdown = () => {
      client.destroy();
      upstream.destroy();
    };

    client.on('error', shutdown);
    upstream.on('error', shutdown);
    client.pipe(upstream);
    upstream.pipe(client);
  });

  server.on('error', (error) => {
    console.error(`[offline-proxy] ${route.name}: ${error.message}`);
    process.exitCode = 1;
  });

  server.listen(route.listenPort, '0.0.0.0', () => {
    console.log(`[offline-proxy] ${route.name} -> ${route.host}:${route.port}`);
  });
}
