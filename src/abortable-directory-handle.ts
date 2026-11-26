/** Cancel native reads without allowing their late results to continue a cancelled migration. */
export function abortableDirectoryHandle<T extends FileSystemDirectoryHandle>(directory: T, signal: AbortSignal): T {
  const originals = new WeakMap<object, object>();
  const wrapped = new WeakMap<object, object>();
  const check = () => signal.throwIfAborted();
  const unwrap = <V>(value: V): V => value && typeof value === "object" ? (originals.get(value) ?? value) as V : value;

  function read<V>(operation: () => Promise<V>): Promise<V> {
    check();
    return new Promise<V>((resolve, reject) => {
      const abort = () => { signal.removeEventListener("abort", abort); reject(signal.reason); };
      signal.addEventListener("abort", abort, { once: true });
      Promise.resolve().then(() => { check(); return operation(); }).then(
        (value) => { signal.removeEventListener("abort", abort); if (signal.aborted) reject(signal.reason); else resolve(value); },
        (error) => { signal.removeEventListener("abort", abort); reject(error); },
      );
    });
  }

  async function mutate<V>(operation: () => Promise<V>): Promise<V> {
    check();
    // Issued mutations must settle before releasing the directory lock.
    const value = await operation();
    check();
    return value;
  }

  function blob(value: Blob): Blob {
    const cached = wrapped.get(value);
    if (cached) return cached as Blob;
    const proxy = new Proxy(value, {
      get(target, property) {
        if (property === "text") return () => read(() => target.text());
        if (property === "arrayBuffer") return () => read(() => target.arrayBuffer());
        if (property === "slice") return (start?: number, end?: number, type?: string) => { check(); return blob(target.slice(start, end, type)); };
        if (property === "stream") return () => {
          check();
          const reader = target.stream().getReader();
          return new ReadableStream<Uint8Array>({
            async pull(controller) {
              try {
                const result = await read(() => reader.read());
                if (result.done) controller.close(); else controller.enqueue(result.value);
              } catch (error) {
                controller.error(error);
                void reader.cancel(error).catch(() => undefined);
              }
            },
            cancel: (reason) => reader.cancel(reason),
          });
        };
        const entry = Reflect.get(target, property, target);
        if (property === "bytes" && typeof entry === "function") return () => read(() => entry.call(target));
        return typeof entry === "function" ? entry.bind(target) : entry;
      },
    });
    originals.set(proxy, value);
    wrapped.set(value, proxy);
    return proxy;
  }

  function writable(value: FileSystemWritableFileStream): FileSystemWritableFileStream {
    return new Proxy(value, {
      get(target, property) {
        const entry = Reflect.get(target, property, target);
        if (typeof entry !== "function") return entry;
        if (property === "abort") return entry.bind(target);
        return (...args: unknown[]) => mutate(() => entry.apply(target, args.map((argument) => {
          if (argument && typeof argument === "object" && "type" in argument && argument.type === "write" && "data" in argument) return { ...argument, data: unwrap(argument.data) };
          return unwrap(argument);
        })));
      },
    });
  }

  function iterator(value: AsyncIterableIterator<unknown>, map: (entry: unknown) => unknown): AsyncIterableIterator<unknown> {
    return {
      async next() {
        const result = await read(() => value.next());
        return result.done ? result : { done: false, value: map(result.value) };
      },
      async return() { return value.return ? value.return() : { done: true, value: undefined }; },
      [Symbol.asyncIterator]() { return this; },
    };
  }

  function handle<H extends FileSystemHandle>(value: H): H {
    const cached = wrapped.get(value);
    if (cached) return cached as H;
    const proxy = new Proxy(value, {
      get(target, property) {
        const entry = Reflect.get(target, property, target);
        if (typeof entry !== "function") return entry;
        if (property === "getFileHandle" || property === "getDirectoryHandle") return async (name: string, options?: { create?: boolean }) => {
          // Existing entries can be read cancellably even when the caller allows creation.
          try { return handle(await read<FileSystemHandle>(() => entry.call(target, name))); }
          catch (error) {
            if (!options?.create || !(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
            return handle(await mutate<FileSystemHandle>(() => entry.call(target, name, options)));
          }
        };
        if (property === "getFile") return async () => blob(await read(() => entry.call(target)));
        if (property === "createWritable") return async (...args: unknown[]) => {
          check();
          const stream = await entry.apply(target, args) as FileSystemWritableFileStream;
          if (signal.aborted) { await stream.abort(signal.reason).catch(() => undefined); check(); }
          return writable(stream);
        };
        if (property === "removeEntry" || property === "requestPermission") return (...args: unknown[]) => mutate(() => entry.apply(target, args));
        if (property === "entries" || property === Symbol.asyncIterator) return (...args: unknown[]) => {
          check();
          return iterator(entry.apply(target, args), (item) => {
            const [name, child] = item as [string, FileSystemHandle];
            return [name, handle(child)];
          });
        };
        if (property === "values" || property === "keys") return (...args: unknown[]) => {
          check();
          return iterator(entry.apply(target, args), (item) => property === "values" ? handle(item as FileSystemHandle) : item);
        };
        return (...args: unknown[]) => read(() => entry.apply(target, args.map(unwrap)));
      },
    });
    originals.set(proxy, value);
    wrapped.set(value, proxy);
    return proxy;
  }

  return handle(directory);
}
