// Talks to the post office.

export class OfficeError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// fetch cannot tell how much of a picture is out already. This older way can.
function sendWithProgress(address, { headers, body, onProgress }) {
  return new Promise((done, failed) => {
    const request = new XMLHttpRequest();
    request.open("POST", address);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.timeout = 120_000; // a picture over a weak connection takes a while
    request.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total);
    request.onload = () => done({ ok: request.status >= 200 && request.status < 300, json: async () => JSON.parse(request.responseText) });
    request.onerror = request.ontimeout = request.onabort = () => failed(new Error("no connection"));
    request.send(body);
  });
}

export function createOffice({ address, token, fetchFn = (...given) => fetch(...given), sendFn = sendWithProgress }) {
  // With "onProgress" it tells on the way how much is out, from 0 to 1.
  return async function call(action, body = {}, { onProgress } = {}) {
    const headers = { "Content-Type": "application/json" };
    const key = token();
    if (key) headers["x-person-token"] = key;
    const message = JSON.stringify({ action, ...body });
    let reply;
    try {
      reply = onProgress ? await sendFn(address, { headers, body: message, onProgress }) : await fetchFn(address, {
        method: "POST",
        headers,
        body: message,
        // Looking for news gives up sooner than sending, so "No connection right now" is not late.
        signal: AbortSignal.timeout(action === "home" ? 10_000 : 20_000),
      });
    } catch {
      throw new OfficeError("offline");
    }
    const answer = await reply.json().catch(() => null);
    // The phone forgot everything while this was on its way. Then the answer belongs to nobody any more.
    if (token() !== key) throw new OfficeError("unknown");
    if (reply.ok && answer?.ok) return answer;
    throw new OfficeError(answer?.code ?? "unknown");
  };
}
