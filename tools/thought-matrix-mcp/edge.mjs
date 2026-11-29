import { MatrixBackend } from './backend.mjs';
import { createHttpHandler } from './http.mjs';

export function serveEdge({
  tokenSha256 = Deno.env.get('THOUGHT_MATRIX_MCP_TOKEN_SHA256'),
  allowedOrigins = []
} = {}) {
  const backend = new MatrixBackend({
    url: Deno.env.get('SUPABASE_URL'),
    key: Deno.env.get('SUPABASE_ANON_KEY')
  });
  Deno.serve(createHttpHandler(backend, {
    tokenSha256,
    allowedOrigins,
    readOnly: Deno.env.get('THOUGHT_MATRIX_READ_ONLY') === 'true'
  }));
}
