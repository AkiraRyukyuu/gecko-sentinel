// Vercel serverless function (Node.js runtime). Serves /api/* and /healthz via the rewrites in vercel.json.
// The static UI in public/ is served by Vercel's CDN. Same handler as the local server (server.js).
import { handleRequest } from '../src/handler.js';

export const config = {
  maxDuration: 60, // a scan takes ~10-30 s; Hobby allows up to 300 s
};

export default function handler(req, res) {
  return handleRequest(req, res);
}
