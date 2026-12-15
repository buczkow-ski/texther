// spec: ARCHITECTURE §4.2, §4.7 (zero-dependency minimal RFC 6455 WebSocket client over Node net)
import * as crypto from 'node:crypto';
import * as net from 'node:net';

export interface MiniWsOptions {
  host: string;
  port: number;
  path: string;
  protocols?: string[];
  headers?: Record<string, string>;
}

export class MiniWebSocket {
  private socket: net.Socket | null = null;
  private buffer = Buffer.alloc(0);
  private upgraded = false;
  private closed = false;
  private readonly messageHandlers = new Set<(text: string) => void>();
  private readonly closeHandlers = new Set<(code: number) => void>();
  private readonly errorHandlers = new Set<(err: Error) => void>();

  connect(opts: MiniWsOptions): Promise<{ selectedProtocol: string | null }> {
    return new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString('base64');
      const expectedAccept = crypto
        .createHash('sha1')
        .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest('base64');

      const sock = net.createConnection({ host: opts.host, port: opts.port });
      this.socket = sock;

      sock.on('connect', () => {
        const lines = [
          `GET ${opts.path} HTTP/1.1`,
          `Host: ${opts.host}:${opts.port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
        ];
        if (opts.protocols && opts.protocols.length > 0) {
          lines.push(`Sec-WebSocket-Protocol: ${opts.protocols.join(', ')}`);
        }
        if (opts.headers) {
          for (const [k, v] of Object.entries(opts.headers)) {
            lines.push(`${k}: ${v}`);
          }
        }
        lines.push('', '');
        sock.write(lines.join('\r\n'));
      });

      sock.on('data', (chunk: Buffer) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        if (!this.upgraded) {
          const headerEnd = this.buffer.indexOf('\r\n\r\n');
          if (headerEnd === -1) return;
          const headerBlock = this.buffer.subarray(0, headerEnd).toString('utf8');
          this.buffer = this.buffer.subarray(headerEnd + 4);

          const [statusLine, ...rawHeaders] = headerBlock.split('\r\n');
          if (!statusLine || !statusLine.includes('101')) {
            sock.destroy();
            reject(new Error(`WebSocket upgrade rejected: ${statusLine ?? 'empty response'}`));
            return;
          }
          const headers = new Map<string, string>();
          for (const h of rawHeaders) {
            const idx = h.indexOf(':');
            if (idx > 0) {
              headers.set(h.slice(0, idx).trim().toLowerCase(), h.slice(idx + 1).trim());
            }
          }
          if (headers.get('sec-websocket-accept') !== expectedAccept) {
            sock.destroy();
            reject(new Error('Invalid Sec-WebSocket-Accept header'));
            return;
          }
          this.upgraded = true;
          resolve({ selectedProtocol: headers.get('sec-websocket-protocol') ?? null });
        }
        this.drainFrames();
      });

      sock.on('error', (err) => {
        if (!this.upgraded) reject(err);
        for (const fn of this.errorHandlers) fn(err);
      });

      sock.on('close', () => {
        if (!this.closed) {
          this.closed = true;
          for (const fn of this.closeHandlers) fn(1006);
        }
      });
    });
  }

  private drainFrames(): void {
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0]!;
      const b1 = this.buffer[1]!;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        payloadLen = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (this.buffer.length < offset + maskLen + payloadLen) return;

      const maskKey = masked ? this.buffer.subarray(offset, offset + 4) : null;
      offset += maskLen;
      const payload = Buffer.from(this.buffer.subarray(offset, offset + payloadLen));
      this.buffer = this.buffer.subarray(offset + payloadLen);

      if (maskKey) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] = (payload[i] ?? 0) ^ (maskKey[i % 4] ?? 0);
        }
      }

      if (opcode === 0x1) {
        const text = payload.toString('utf8');
        for (const fn of this.messageHandlers) fn(text);
      } else if (opcode === 0x8) {
        this.close();
      } else if (opcode === 0x9) {
        // Respond to ping with masked pong
        this.sendFrame(0x0a, payload);
      }
    }
  }

  private sendFrame(opcode: number, payload: Buffer): void {
    if (!this.socket || this.closed) return;
    const mask = crypto.randomBytes(4);
    const len = payload.length;
    let header: Buffer;
    if (len < 126) {
      header = Buffer.alloc(6);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | len;
      mask.copy(header, 2);
    } else if (len < 65536) {
      header = Buffer.alloc(8);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
      mask.copy(header, 4);
    } else {
      header = Buffer.alloc(14);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
      mask.copy(header, 10);
    }
    const masked = Buffer.alloc(len);
    for (let i = 0; i < len; i++) {
      masked[i] = (payload[i] ?? 0) ^ (mask[i % 4] ?? 0);
    }
    this.socket.write(Buffer.concat([header, masked]));
  }

  sendText(text: string): void {
    this.sendFrame(0x1, Buffer.from(text, 'utf8'));
  }

  onMessage(fn: (text: string) => void): () => void {
    this.messageHandlers.add(fn);
    return () => this.messageHandlers.delete(fn);
  }

  onClose(fn: (code: number) => void): () => void {
    this.closeHandlers.add(fn);
    return () => this.closeHandlers.delete(fn);
  }

  onError(fn: (err: Error) => void): () => void {
    this.errorHandlers.add(fn);
    return () => this.errorHandlers.delete(fn);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.sendFrame(0x8, Buffer.alloc(0));
      this.socket?.end();
      this.socket?.destroy();
    } catch {
      // ignore
    }
    for (const fn of this.closeHandlers) fn(1000);
  }
}
