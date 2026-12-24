import { handleApiWebRequest } from '../lib/apiHandler.js';
import { stealthNotFoundResponse } from '../lib/security.js';

function resolveOverridePath(request) {
  const url = new URL(request.url);
  const apiSub = url.searchParams.get('__api');
  if (apiSub !== null) {
    const cleaned = String(apiSub).replace(/^\/+/, '');
    if (cleaned.includes('..') || cleaned.includes('\\') || cleaned.includes('//') || /[\u0000-\u001f\u007f]/.test(cleaned)) {
      return null;
    }
    return `/api/${cleaned}`;
  }
  return url.pathname;
}

async function dispatch(request) {
  const resolved = resolveOverridePath(request);
  if (!resolved || resolved === '/api/portal' || resolved.startsWith('/api/portal/')) {
    return stealthNotFoundResponse();
  }
  return handleApiWebRequest(request, resolved);
}

export async function GET(request) {
  return dispatch(request);
}

export async function HEAD(request) {
  return dispatch(request);
}

export async function POST(request) {
  return dispatch(request);
}

export async function PUT(request) {
  return dispatch(request);
}

export async function PATCH(request) {
  return dispatch(request);
}

export async function DELETE(request) {
  return dispatch(request);
}
