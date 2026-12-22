import { handleApiWebRequest } from '../lib/apiHandler.js';

function resolveOverridePath(request) {
  const url = new URL(request.url);
  const apiSub = url.searchParams.get('__api');
  if (apiSub !== null) {
    return `/api/${apiSub.replace(/^\/+/, '')}`;
  }
  return url.pathname;
}

export async function GET(request) {
  return handleApiWebRequest(request, resolveOverridePath(request));
}

export async function POST(request) {
  return handleApiWebRequest(request, resolveOverridePath(request));
}

export async function PUT(request) {
  return handleApiWebRequest(request, resolveOverridePath(request));
}

export async function PATCH(request) {
  return handleApiWebRequest(request, resolveOverridePath(request));
}

export async function DELETE(request) {
  return handleApiWebRequest(request, resolveOverridePath(request));
}
