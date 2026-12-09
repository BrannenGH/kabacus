// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Forward 127.0.0.1:<port> to kabacus-server's unix socket: k6 speaks TCP only.
// usage: node bridge.js <socket> <port>
const net = require('net');
const [socket, port] = process.argv.slice(2);
net.createServer((client) => {
  const server = net.connect(socket);
  client.pipe(server);
  server.pipe(client);
  client.on('error', () => server.destroy());
  server.on('error', () => client.destroy());
}).listen(Number(port), '127.0.0.1');
