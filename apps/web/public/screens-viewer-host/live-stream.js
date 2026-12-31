(() => {
  const NativeEventSource = window.EventSource;
  if (typeof NativeEventSource !== "function") return;
  const livePath = /^\/api\/drive\/screens-view\/[A-Za-z0-9_-]{1,64}\/api\/live$/;
  const firstRetryMs = 1000;
  const longestRetryMs = 30000;
  const silenceLimitMs = 45000;
  const connecting = 0;
  const open = 1;
  const closed = 2;
  const handlerTypes = ["open", "message", "error"];

  class LiveEventSource extends EventTarget {
    constructor(url, options = {}) {
      super();
      this.url = url;
      this.withCredentials = Boolean(options.withCredentials);
      this.onopen = null;
      this.onmessage = null;
      this.onerror = null;
      this.types = new Set([...handlerTypes, "ping"]);
      this.state = connecting;
      this.ended = false;
      this.retryMs = firstRetryMs;
      this.retryTimer = null;
      this.silenceTimer = null;
      this.stream = null;
      this.connect();
    }

    get readyState() {
      return this.state;
    }

    addEventListener(type, listener, options) {
      this.follow(String(type));
      super.addEventListener(type, listener, options);
    }

    close() {
      this.ended = true;
      this.state = closed;
      clearTimeout(this.retryTimer);
      clearTimeout(this.silenceTimer);
      this.stream?.close();
      this.stream = null;
    }

    follow(type) {
      if (this.types.has(type)) return;
      this.types.add(type);
      if (this.stream) this.listenTo(this.stream, type);
    }

    listenTo(stream, type) {
      stream.addEventListener(type, (event) => {
        if (this.stream === stream) this.relay(stream, type, event);
      });
    }

    connect() {
      this.retryTimer = null;
      if (this.ended) return;
      const stream = new NativeEventSource(this.url, { withCredentials: this.withCredentials });
      this.stream = stream;
      this.state = connecting;
      for (const type of this.types) this.listenTo(stream, type);
      this.watchSilence();
    }

    reconnect() {
      this.stream?.close();
      this.stream = null;
      clearTimeout(this.silenceTimer);
      if (this.ended || this.retryTimer) return;
      this.state = connecting;
      this.retryTimer = setTimeout(() => this.connect(), this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, longestRetryMs);
    }

    watchSilence() {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = setTimeout(() => this.reconnect(), silenceLimitMs);
    }

    relay(stream, type, event) {
      this.watchSilence();
      if (type === "open") {
        this.state = open;
        this.retryMs = firstRetryMs;
      }
      if (type === "error") {
        if (stream.readyState === closed) this.reconnect();
        else this.state = connecting;
      }
      const copy =
        type === "open" || type === "error"
          ? new Event(type)
          : new MessageEvent(type, { data: event.data, lastEventId: event.lastEventId, origin: event.origin });
      this.dispatchEvent(copy);
      const handler = handlerTypes.includes(type) ? this[`on${type}`] : null;
      if (typeof handler === "function") handler.call(this, copy);
    }
  }

  function ScreensEventSource(url, options) {
    const target = new URL(String(url), window.location.href);
    const live = target.origin === window.location.origin && livePath.test(target.pathname);
    return live ? new LiveEventSource(target.href, options) : new NativeEventSource(url, options);
  }

  ScreensEventSource.CONNECTING = connecting;
  ScreensEventSource.OPEN = open;
  ScreensEventSource.CLOSED = closed;
  ScreensEventSource.prototype = NativeEventSource.prototype;
  window.EventSource = ScreensEventSource;
})();
