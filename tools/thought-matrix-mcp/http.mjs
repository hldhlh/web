import { createHash, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createServer } from './server.mjs';

export function createHttpHandler(backend, { tokenSha256, allowedOrigins = [], readOnly = false } = {}) {
  if (!/^[a-f0-9]{64}$/.test(tokenSha256 ?? '')) throw new Error('MCP bearer token hash must be configured');
  const digest = Buffer.from(tokenSha256, 'hex');
  const trustedOrigins = new Set(allowedOrigins);

  return async request => {
    const origin = request.headers.get('Origin');
    if (origin !== null && !trustedOrigins.has(origin)) {
      return new Response('Forbidden origin', { status: 403 });
    }
    const cors = origin === null ? {} : {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, GET, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID',
      'Access-Control-Expose-Headers': 'MCP-Protocol-Version, MCP-Session-Id'
    };
    const headers = { 'Cache-Control': 'no-store', Vary: 'Origin', ...cors };
    if (request.method === 'OPTIONS' && origin) return new Response(null, { status: 204, headers });

    const authorization = request.headers.get('Authorization') ?? '';
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorization)?.[1];
    if (!token || !timingSafeEqual(digest, createHash('sha256').update(token).digest())) {
      return new Response('Unauthorized', { status: 401, headers: { ...headers, 'WWW-Authenticate': 'Bearer' } });
    }

    if (request.method === 'GET') {
      return new Response(null, { status: 405, headers: { ...headers, Allow: 'POST, OPTIONS' } });
    }

    // A fresh stateless transport per HTTP request works across Edge instances.
    // The tools already use database CAS for simultaneous edits by separate clients.
    const server = createServer(backend, { readOnly });
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    try {
      await server.connect(transport);
      const response = await transport.handleRequest(request);
      const outputHeaders = new Headers(response.headers);
      for (const [name, value] of Object.entries(headers)) outputHeaders.set(name, value);
      return new Response(response.body, { status: response.status, headers: outputHeaders });
    } finally {
      await server.close();
    }
  };
}
