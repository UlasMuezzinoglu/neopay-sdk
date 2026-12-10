export interface RecordedCall {
  url: string;
  init?: RequestInit;
}

/** A `customFetch` stand-in: answers from `handler`, records every call, and returns 404 when the handler has no answer. */
export function fakeFetch(handler: (url: string, init?: RequestInit) => Response | undefined) {
  const calls: RecordedCall[] = [];
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    return handler(url, init) ?? new Response('not found', { status: 404 });
  };
  return { fetch, calls };
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** What api.binance.com answers for a pair it does not list. */
export function binanceInvalidSymbol(): Response {
  return json({ code: -1121, msg: 'Invalid symbol.' }, 400);
}

export function requestBody(call: RecordedCall): unknown {
  return typeof call.init?.body === 'string' ? JSON.parse(call.init.body) : undefined;
}
