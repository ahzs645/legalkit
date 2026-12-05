export interface DocxEngineOptions {
  /** In bundled browsers, serve Docxodus's WASM directory at this same-origin URL. */
  wasmBasePath?: string;
}

export async function loadDocxEngine(options: DocxEngineOptions) {
  let wasmBasePath = options.wasmBasePath;
  if (typeof window !== "undefined" && wasmBasePath) {
    const current = new URL(window.location.href);
    const location = new URL(wasmBasePath, current);
    if (
      location.protocol !== current.protocol ||
      location.host !== current.host ||
      location.username ||
      location.password
    ) {
      throw new Error("The Word export engine must use a same-origin URL.");
    }
    wasmBasePath = location.href;
  }
  const engine = await import("docxodus/core");
  await engine.initialize(wasmBasePath);
  return engine;
}
