import { handleApiWebRequest } from '../lib/apiHandler.js';
import { handlePortalWebRequest } from './portal.js';

function resolveOverridePath(request) {
  const url = new URL(request.url);
  const apiSub = url.searchParams.get('__api');
  if (apiSub !== null) {
    return `/api/${apiSub.replace(/^\/+/, '')}`;
  }
  return url.pathname;
}

async function dispatch(request) {
  const resolved = resolveOverridePath(request);
  if (resolved === '/api/portal' || resolved.startsWith('/api/portal/')) {
    return handlePortalWebRequest(request);
  }
  return handleApiWebRequest(request, resolved);
}

export async function GET(request) {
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
