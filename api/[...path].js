// Vercel Function for every /api/* request.
//
// Vercel serves the Vite app as static files and runs the files in /api as
// functions. This catch-all entry passes API requests to the existing Worker
// backend (server/worker.js). It does not change any route, auth rule, cookie
// setting, wallet function, or response shape.
import worker from '../server/worker.js';

// Read runtime settings from Vercel Environment Variables. Vercel has no
// Cloudflare D1 binding, so the default backend here is Supabase. All three
// Supabase values are required; when they are missing the Worker returns a
// readable 503 "supabase_not_configured" JSON error.
function buildEnv() {
  return {
    BACKEND_MODE: process.env.BACKEND_MODE || 'supabase',
    APP_ORIGIN: process.env.APP_ORIGIN || '',
    SUPABASE_URL: process.env.SUPABASE_URL || '',
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY || '',
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || '',
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || '',
    STRIPE_API_BASE: process.env.STRIPE_API_BASE || '',
    ADMIN_EMAIL: process.env.ADMIN_EMAIL || '',
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || '',
  };
}

function createContext() {
  return {
    waitUntil(promise) {
      try {
        Promise.resolve(promise).catch(() => {});
      } catch {
        /* ignore */
      }
    },
    passThroughOnException() {},
  };
}

async function handle(request) {
  try {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname === '/api/') {
      return Response.json(
        { error: 'Not found.', code: 'not_found' },
        { status: 404, headers: { 'cache-control': 'no-store' } },
      );
    }
    return await worker.fetch(request, buildEnv(), createContext());
  } catch (error) {
    console.error('Vercel API function error', error?.message || error);
    return Response.json(
      { error: 'The server could not complete this request. Try again.', code: 'server_error' },
      { status: 500, headers: { 'cache-control': 'no-store' } },
    );
  }
}

export function GET(request) {
  return handle(request);
}

export function POST(request) {
  return handle(request);
}

export function PUT(request) {
  return handle(request);
}

export function PATCH(request) {
  return handle(request);
}

export function DELETE(request) {
  return handle(request);
}

export function OPTIONS(request) {
  return handle(request);
}

export function HEAD(request) {
  return handle(request);
}
