'use strict';

// Minimal zero-dependency RFC 6455 WebSocket server for Node.js http.Server.
const crypto = require('crypto');
const EventEmitter = require('events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

class WSClient extends EventEmitter {
  constructor(socket, req) {
    super();
    this.socket = socket;
    this.req = req;
    this.readyState = 1; // 1 = OPEN, 3 = CLOSED
    this._buf = Buffer.alloc(0);
    this._fragOpcode = 0;
    this._fragChunks = [];
    this.isAlive = true;

    socket.setNoDelay(true);
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._cleanup());
    socket.on('error', () => this._cleanup());
    socket.on('end', () => this._cleanup());
  }

  _cleanup() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit('close');
  }

  _onData(chunk) {
    this._buf = this._buf.length === 0 ? chunk : Buffer.concat([this._buf, chunk]);
    while (this._buf.length >= 2) {
      const b0 = this._buf[0];
      const b1 = this._buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this._buf.length < 4) return;
        payloadLen = this._buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this._buf.length < 10) return;
        const hi = this._buf.readUInt32BE(2);
        const lo = this._buf.readUInt32BE(6);
        payloadLen = hi * 0x100000000 + lo;
        offset = 10;
      }

      // Guard against huge malicious frames (> 1 MB)
      if (payloadLen > 1024 * 1024) {
        this.close(1009, 'Message too big');
        return;
      }

      const maskLen = masked ? 4 : 0;
      if (this._buf.length < offset + maskLen + payloadLen) return;

      let maskKey = null;
      if (masked) {
        maskKey = this._buf.subarray(offset, offset + 4);
        offset += 4;
      }

      const payload = Buffer.allocUnsafe(payloadLen);
      this._buf.copy(payload, 0, offset, offset + payloadLen);
      this._buf = this._buf.subarray(offset + payloadLen);

      if (masked && maskKey) {
        for (let i = 0; i < payloadLen; i++) {
          payload[i] ^= maskKey[i & 3];
        }
      }

      // Handle control frames (can arrive mid-fragment)
      if (opcode === 0x8) {
        // Close
        this._sendFrame(0x8, payload.subarray(0, 2));
        this.socket.end();
        this._cleanup();
        return;
      } else if (opcode === 0x9) {
        // Ping -> Pong
        this._sendFrame(0xA, payload);
        continue;
      } else if (opcode === 0xA) {
        // Pong
        this.isAlive = true;
        continue;
      }

      // Data frames (text=1, binary=2, continuation=0)
      if (opcode !== 0) {
        this._fragOpcode = opcode;
        this._fragChunks = [payload];
      } else {
        this._fragChunks.push(payload);
      }

      if (fin) {
        const full = this._fragChunks.length === 1
          ? this._fragChunks[0]
          : Buffer.concat(this._fragChunks);
        const op = this._fragOpcode;
        this._fragChunks = [];
        this._fragOpcode = 0;
        if (op === 0x1) {
          this.emit('message', full.toString('utf8'));
        } else if (op === 0x2) {
          this.emit('message', full);
        }
      }
    }
  }

  _sendFrame(opcode, dataBuf) {
    if (this.readyState !== 1 || this.socket.destroyed) return;
    const len = dataBuf.length;
    let header;
    if (len < 126) {
      header = Buffer.allocUnsafe(2);
      header[0] = 0x80 | opcode;
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.allocUnsafe(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.allocUnsafe(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeUInt32BE(Math.floor(len / 0x100000000), 2);
      header.writeUInt32BE(len >>> 0, 6);
    }
    try {
      this.socket.write(Buffer.concat([header, dataBuf]));
    } catch (_) {
      this._cleanup();
    }
  }

  send(data) {
    if (this.readyState !== 1) return;
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    this._sendFrame(Buffer.isBuffer(data) ? 0x2 : 0x1, buf);
  }

  ping() {
    this._sendFrame(0x9, Buffer.alloc(0));
  }

  close(code = 1000, reason = '') {
    if (this.readyState !== 1) return;
    const reasonBuf = Buffer.from(reason, 'utf8');
    const payload = Buffer.allocUnsafe(2 + reasonBuf.length);
    payload.writeUInt16BE(code, 0);
    reasonBuf.copy(payload, 2);
    this._sendFrame(0x8, payload);
    this.readyState = 3;
    try { this.socket.end(); } catch (_) {}
    this.emit('close');
  }

  terminate() {
    this.readyState = 3;
    try { this.socket.destroy(); } catch (_) {}
    this.emit('close');
  }
}

class SimpleWSServer extends EventEmitter {
  constructor(httpServer, { path = '/ws' } = {}) {
    super();
    this.path = path;
    this.clients = new Set();

    httpServer.on('upgrade', (req, socket, head) => {
      const urlObj = new URL(req.url, 'http://localhost');
      if (urlObj.pathname !== this.path) {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }

      const key = req.headers['sec-websocket-key'];
      if (!key) {
        socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
        socket.destroy();
        return;
      }

      const accept = crypto
        .createHash('sha1')
        .update(key + GUID)
        .digest('base64');

      const headers = [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n',
      ];
      socket.write(headers.join('\r\n'));

      const client = new WSClient(socket, req);
      this.clients.add(client);
      client.on('close', () => this.clients.delete(client));
      if (head && head.length > 0) client._onData(head);
      this.emit('connection', client, req);
    });

    // Heartbeat keepalive every 25s
    this._heartbeat = setInterval(() => {
      for (const client of this.clients) {
        if (!client.isAlive) {
          client.terminate();
          continue;
        }
        client.isAlive = false;
        client.ping();
      }
    }, 25000);
    this._heartbeat.unref();
  }

  close() {
    clearInterval(this._heartbeat);
    for (const c of this.clients) c.terminate();
  }
}

module.exports = { SimpleWSServer, WSClient };
