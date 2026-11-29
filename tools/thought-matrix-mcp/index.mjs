#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { MatrixBackend } from './backend.mjs';
import { createServer } from './server.mjs';

try {
  const env = process.env;
  // stdout is reserved for MCP protocol messages.
  const backend = new MatrixBackend({
    url: env.THOUGHT_MATRIX_SUPABASE_URL,
    key: env.THOUGHT_MATRIX_SUPABASE_ANON_KEY
  });
  await createServer(backend, { readOnly: env.THOUGHT_MATRIX_READ_ONLY === 'true' }).connect(new StdioServerTransport());
} catch {
  console.error('思维矩阵 MCP 启动失败：请检查本机配置中的 HTTPS 项目地址和 anon/publishable key。');
  process.exitCode = 1;
}
