import { appBridgeCallType, appBridgeResultType } from "@polen/shared";
import { jsonForScript } from "../work/artifacts/preview.ts";

const storageMembers = `storage: {
      get: function(key){ return call("storage.get", { key: text(key) }); },
      set: function(key, value){ return call("storage.set", { key: text(key), value: value === undefined ? null : value }); },
      remove: function(key){ return call("storage.remove", { key: text(key) }); },
      shared: {
        get: function(key){ return call("storage.shared.get", { key: text(key) }); },
        set: function(key, value){ return call("storage.shared.set", { key: text(key), value: value === undefined ? null : value }); },
        remove: function(key){ return call("storage.shared.remove", { key: text(key) }); },
        list: function(prefix){ return call("storage.shared.list", { prefix: prefix === undefined || prefix === null ? "" : String(prefix) }); }
      }
    }`;

const appMembers = `permissions: { request: function(permission){ return call("permissions.request", { permission: permission }); } },
    notify: function(options){ options = options || {}; return call("notify", { title: text(options.title), body: text(options.body) || "" }); },
    menuBar: { set: function(options){ return call("menuBar.set", { title: options && options.title ? String(options.title) : null }); } },
    shortcut: { set: function(options){ return call("shortcut.set", { accelerator: options && options.accelerator ? String(options.accelerator) : null }); } },
    window: { alwaysOnTop: function(options){ return call("window.alwaysOnTop", { on: typeof options === "boolean" ? options : Boolean(options && options.on) }); } },
    ${storageMembers},
    connectors: { call: function(connectorId, tool, input){ return call("connectors.call", { connectorId: text(connectorId), tool: text(tool), input: input || {} }); } }`;

function bridgeScript(members: string): string {
  return `(function(){
  var callType = ${jsonForScript(appBridgeCallType)};
  var resultType = ${jsonForScript(appBridgeResultType)};
  var host = window.parent;
  var waiting = Object.create(null);
  var counter = 0;
  function call(method, args){
    return new Promise(function(resolve, reject){
      counter += 1;
      var id = "call-" + counter;
      waiting[id] = { resolve: resolve, reject: reject };
      try {
        host.postMessage({ type: callType, id: id, method: method, args: args }, "*");
      } catch (error) {
        delete waiting[id];
        reject(error);
      }
    });
  }
  window.addEventListener("message", function(event){
    if (event.source !== host) return;
    var data = event.data;
    if (!data || typeof data !== "object" || data.type !== resultType || typeof data.id !== "string") return;
    if (!Object.prototype.hasOwnProperty.call(waiting, data.id)) return;
    var entry = waiting[data.id];
    delete waiting[data.id];
    if (data.ok === true) { entry.resolve(data.value); return; }
    var error = new Error(typeof data.error === "string" ? data.error : "failed");
    error.code = error.message;
    entry.reject(error);
  });
  function text(value){ return value === undefined || value === null ? value : String(value); }
  var polen = {
    ${members}
  };
  function freeze(value){
    Object.keys(value).forEach(function(key){ if (value[key] && typeof value[key] === "object") freeze(value[key]); });
    return Object.freeze(value);
  }
  Object.defineProperty(window, "polen", { value: freeze(polen), writable: false, configurable: false, enumerable: true });
})();`;
}

export function appBridgeScript(): string {
  return bridgeScript(appMembers);
}

export function artifactStorageBridgeScript(): string {
  return bridgeScript(storageMembers);
}
