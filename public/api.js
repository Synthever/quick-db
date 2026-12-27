let token = '';

export function initToken() {
  const url = new URL(location.href);
  const fromQuery = url.searchParams.get('token');
  if (fromQuery) {
    token = fromQuery;
    sessionStorage.setItem('quick-db-token', fromQuery);
    url.searchParams.delete('token');
    history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  } else {
    token = sessionStorage.getItem('quick-db-token') ?? '';
  }
  return token;
}

export async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { 'content-type': 'application/json', 'x-token': token },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  if (text !== '') {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const err = new Error(data?.error?.message ?? `request failed (${res.status})`);
    err.status = res.status;
    err.code = data?.error?.code;
    err.detail = data?.error?.detail;
    throw err;
  }
  return data;
}
