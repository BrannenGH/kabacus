// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Sends 127.0.0.1:<port> to the unix socket of kabacus-server. k6 uses only TCP.
// Usage: node bridge.js <socket> <port>
const net = require('net');
const [socket, port] = process.argv.slice(2);
net.createServer((client) => {
  const server = net.connect(socket);
  client.pipe(server);
  server.pipe(client);
  client.on('error', () => server.destroy());
  server.on('error', () => client.destroy());
}).listen(Number(port), '127.0.0.1');
