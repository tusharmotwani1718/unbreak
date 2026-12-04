// Ping probe target. It must do no work at all (no auth, no DB, no body) so
// the client's timing measures the network, not our server. The proxy matcher
// skips this path as well.
const headers = { "Cache-Control": "no-store" };

export function GET() {
  return new Response(null, { status: 204, headers });
}

export function HEAD() {
  return new Response(null, { status: 204, headers });
}
