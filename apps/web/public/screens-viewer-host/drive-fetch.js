(() => {
  const sendFetch = window.fetch.bind(window);
  const viewerApiPrefix = "/api/drive/screens-view/";
  const commentsPath = /^\/api\/drive\/screens-view\/[A-Za-z0-9_-]{1,64}\/api\/comments$/;
  const firstLookMs = 6000;
  const lookEveryMs = 4000;
  const lookLimitMs = 5000;
  const giveUpMs = 75000;
  const failureLooks = 3;
  const failureLookEveryMs = 1500;
  const serverClockMarginMs = 2000;
  const localClockMarginMs = 120000;

  const pause = (ms) => new Promise((resolve) => setTimeout(() => resolve(null), ms));

  function askedComment(body) {
    if (typeof body !== "string") return null;
    try {
      const parsed = JSON.parse(body);
      if (!parsed || typeof parsed.screen !== "string" || typeof parsed.text !== "string") return null;
      return {
        screen: parsed.screen,
        text: parsed.text.trim(),
        replyTo: typeof parsed.replyTo === "string" ? parsed.replyTo : null,
        images: Array.isArray(parsed.images) ? parsed.images.length : 0,
      };
    } catch {
      return null;
    }
  }

  function sameComment(entry, asked, since) {
    return (
      Boolean(entry) &&
      entry.kind === "human" &&
      entry.text === asked.text &&
      (entry.replyTo ?? null) === asked.replyTo &&
      (Array.isArray(entry.images) ? entry.images.length : 0) === asked.images &&
      Date.parse(entry.at) >= since
    );
  }

  async function savedComment(commentsUrl, asked, startedAt) {
    try {
      const response = await sendFetch(`${commentsUrl}/${encodeURIComponent(asked.screen)}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(lookLimitMs),
      });
      if (!response.ok) return null;
      const comments = await response.json();
      if (!Array.isArray(comments)) return null;
      const serverNow = Date.parse(response.headers.get("date") ?? "");
      const since = Number.isFinite(serverNow)
        ? serverNow - (Date.now() - startedAt) - serverClockMarginMs
        : startedAt - localClockMarginMs;
      return comments.filter((entry) => sameComment(entry, asked, since)).at(-1) ?? null;
    } catch {
      return null;
    }
  }

  function savedAnswer(entry) {
    return new Response(JSON.stringify(entry), { status: 201, headers: { "content-type": "application/json" } });
  }

  async function sendComment(input, init, commentsUrl, asked) {
    const startedAt = Date.now();
    const stop = new AbortController();
    const answer = sendFetch(input, { ...init, signal: stop.signal }).then(
      (response) => ({ response }),
      (error) => ({ error }),
    );
    let settled = await Promise.race([answer, pause(firstLookMs)]);
    while (!settled) {
      const found = await savedComment(commentsUrl, asked, startedAt);
      if (found) {
        stop.abort();
        return savedAnswer(found);
      }
      if (Date.now() - startedAt >= giveUpMs) {
        stop.abort();
        throw new TypeError("comment_unanswered");
      }
      settled = await Promise.race([answer, pause(lookEveryMs)]);
    }
    if (settled.response && settled.response.status < 500) return settled.response;
    for (let look = 1; look <= failureLooks; look += 1) {
      const found = await savedComment(commentsUrl, asked, startedAt);
      if (found) return savedAnswer(found);
      if (look < failureLooks) await pause(failureLookEveryMs);
    }
    if (settled.response) return settled.response;
    throw settled.error;
  }

  window.fetch = (input, init = {}) => {
    const request = input instanceof Request ? input : null;
    const url = new URL(request ? request.url : String(input), window.location.href);
    const method = String(init.method ?? request?.method ?? "GET").toUpperCase();
    const toDrive = url.origin === window.location.origin && url.pathname.startsWith(viewerApiPrefix);
    if (!toDrive || method === "GET" || method === "HEAD") return sendFetch(input, init);
    const headers = new Headers(init.headers ?? request?.headers);
    headers.set("x-polen", "1");
    const asked =
      method === "POST" && !request && !init.signal && commentsPath.test(url.pathname) ? askedComment(init.body) : null;
    return asked
      ? sendComment(input, { ...init, headers }, url.pathname, asked)
      : sendFetch(input, { ...init, headers });
  };
})();
