import type { PyodideAPI } from "pyodide";

type WorkerScope = {
  importScripts: (url: string) => void;
  loadPyodide: (options: { indexURL: string }) => Promise<PyodideAPI>;
  postMessage: (message: unknown) => void;
  onmessage: ((event: MessageEvent<{ code: string; files: { name: string; bytes: ArrayBuffer }[] }>) => void) | null;
};

export function pythonWorkerMain(indexUrl: string): void {
  const scope = self as unknown as WorkerScope;
  const blockedGlobals = [
    "fetch",
    "XMLHttpRequest",
    "WebSocket",
    "EventSource",
    "WebTransport",
    "importScripts",
    "indexedDB",
    "caches",
    "Worker",
    "SharedWorker",
    "BroadcastChannel",
  ];
  const prepare = [
    "import os, shutil",
    "import matplotlib.pyplot as plt",
    "plt.close('all')",
    "os.chdir('/')",
    "for folder in ('/data', '/output'):",
    "    shutil.rmtree(folder, ignore_errors=True)",
    "    os.makedirs(folder, exist_ok=True)",
    "    for name in os.listdir(folder):",
    "        path = os.path.join(folder, name)",
    "        shutil.rmtree(path) if os.path.isdir(path) else os.remove(path)",
    "os.chdir('/data')",
  ].join("\n");
  const collect = [
    "import base64, io, json, os",
    "import matplotlib.pyplot as plt",
    "images = []",
    "figures = plt.get_fignums()",
    "saved = [name for name in os.listdir('/output') if name.lower().endswith('.png')]",
    "if saved and len(saved) >= len(figures):",
    "    figures = []",
    "for number in figures[:8]:",
    "    buffer = io.BytesIO()",
    "    plt.figure(number).savefig(buffer, format='png', dpi=110, bbox_inches='tight')",
    "    images.append({'name': f'chart-{len(images) + 1}.png', 'mime': 'image/png', 'base64': base64.b64encode(buffer.getvalue()).decode()})",
    "plt.close('all')",
    "mimes = {'.csv': 'text/csv', '.txt': 'text/plain', '.json': 'application/json', '.png': 'image/png'}",
    "outputs = []",
    "for name in sorted(os.listdir('/output')):",
    "    path = os.path.join('/output', name)",
    "    if len(outputs) == 5 or not os.path.isfile(path) or os.path.getsize(path) > 5_000_000:",
    "        continue",
    "    with open(path, 'rb') as handle:",
    "        outputs.append({'name': name[:120], 'mime': mimes.get(os.path.splitext(name)[1].lower(), 'application/octet-stream'), 'base64': base64.b64encode(handle.read()).decode()})",
    "json.dumps({'images': images, 'outputs': outputs})",
  ].join("\n");

  const refuse = () => {
    throw new Error("This analysis has no network or storage access.");
  };

  const load = async (): Promise<PyodideAPI> => {
    scope.importScripts(`${indexUrl}pyodide.js`);
    const pyodide = await scope.loadPyodide({ indexURL: indexUrl });
    scope.postMessage({ type: "started" });
    await pyodide.loadPackage(["numpy", "pandas", "matplotlib"]);
    await pyodide.runPythonAsync("import matplotlib\nmatplotlib.use('Agg')\nimport numpy, pandas, matplotlib.pyplot");
    for (const name of blockedGlobals) {
      Object.defineProperty(scope, name, { value: refuse, writable: false, configurable: false });
    }
    return pyodide;
  };

  scope.postMessage({ type: "ready" });
  const loading = load();
  loading.catch(() => scope.postMessage({ type: "failed", reason: "runtime_unavailable" }));

  scope.onmessage = (event) => {
    void (async () => {
      let pyodide: PyodideAPI;
      try {
        pyodide = await loading;
      } catch {
        return;
      }
      try {
        const printed: string[] = [];
        pyodide.setStdout({ batched: (text: string) => printed.push(`${text}\n`) });
        pyodide.setStderr({ batched: (text: string) => printed.push(`${text}\n`) });
        pyodide.runPython(prepare);
        for (const file of event.data.files) pyodide.FS.writeFile(`/data/${file.name}`, new Uint8Array(file.bytes));
        let error: string | null = null;
        const namespace = pyodide.globals.get("dict")();
        try {
          await pyodide.runPythonAsync(event.data.code, { globals: namespace });
        } catch (thrown) {
          error = thrown instanceof Error ? thrown.message : String(thrown);
        } finally {
          namespace.destroy();
        }
        const collected = JSON.parse(String(pyodide.runPython(collect))) as { images: unknown[]; outputs: unknown[] };
        scope.postMessage({
          type: "result",
          stdout: printed.join("").slice(0, 200_000),
          error: error === null ? null : error.slice(-50_000),
          images: collected.images,
          outputs: collected.outputs,
        });
      } catch {
        scope.postMessage({ type: "failed", reason: "crashed" });
      }
    })();
  };
}
