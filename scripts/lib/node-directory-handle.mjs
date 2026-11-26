import fs from 'node:fs/promises';
import path from 'node:path';
import { File } from 'node:buffer';

function nativeError(error) {
  if (error?.code === 'ENOENT') return new DOMException('The requested file does not exist.', 'NotFoundError');
  if (error?.code === 'EEXIST' || error?.code === 'ENOTDIR' || error?.code === 'EISDIR') return new DOMException('The requested entry has a different type.', 'TypeMismatchError');
  return error;
}

function entryPath(directory, name) {
  if (typeof name !== 'string' || !name || name === '.' || name === '..' || /[\\/\0]/.test(name)) throw new TypeError('A directory entry must be a single file name.');
  return path.join(directory, name);
}

/** Minimal native implementation of the browser directory API, shared by migration and integration tests. */
export async function createNodeDirectoryHandle(directoryPath, options = {}) {
  const root = path.resolve(directoryPath);
  const rootStat = await fs.lstat(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error('The workspace must be an ordinary directory.');
  const assertEntry = async (target, kind, create) => {
    try {
      const stat = await fs.lstat(target);
      if (stat.isSymbolicLink()) throw new Error(`Refusing to follow a symbolic link: ${target}`);
      if (kind === 'directory' ? !stat.isDirectory() : !stat.isFile()) throw new DOMException('Entry type mismatch.', 'TypeMismatchError');
    } catch (error) {
      if (error.code !== 'ENOENT' || !create) throw nativeError(error);
      if (kind === 'directory') await fs.mkdir(target);
      else await fs.writeFile(target, '', { flag: 'wx' }).catch((error) => { if (error.code !== 'EEXIST') throw error; });
    }
  };
  const fileHandle = (target) => ({
    kind: 'file', name: path.basename(target),
    async getFile() {
      try {
        await assertEntry(target, 'file', false);
        const stat = await fs.stat(target);
        return new File([await fs.readFile(target)], path.basename(target), { lastModified: stat.mtimeMs });
      } catch (error) { throw nativeError(error); }
    },
    async createWritable() {
      let payload = Buffer.alloc(0);
      let closed = false;
      return {
        async write(value) {
          if (closed) throw new Error('The stream is closed.');
          if (value?.type === 'write') value = value.data;
          payload = typeof value === 'string' ? Buffer.from(value) : value instanceof Blob ? Buffer.from(await value.arrayBuffer()) : Buffer.from(value);
        },
        async close() {
          if (closed) throw new Error('The stream is closed.');
          await options.beforeWrite?.(target, payload);
          await fs.writeFile(target, payload);
          closed = true;
        },
        async abort() { closed = true; },
      };
    },
  });
  const directoryHandle = (directory) => ({
    kind: 'directory', name: path.basename(directory),
    async queryPermission() { return 'granted'; },
    async requestPermission() { return 'granted'; },
    async getDirectoryHandle(name, { create = false } = {}) {
      const target = entryPath(directory, name);
      await assertEntry(target, 'directory', create);
      return directoryHandle(target);
    },
    async getFileHandle(name, { create = false } = {}) {
      const target = entryPath(directory, name);
      await assertEntry(target, 'file', create);
      return fileHandle(target);
    },
    async removeEntry(name, { recursive = false } = {}) {
      const target = entryPath(directory, name);
      try {
        const stat = await fs.lstat(target);
        if (stat.isSymbolicLink()) throw new Error(`Refusing to remove a symbolic link: ${target}`);
        if (stat.isDirectory()) {
          if (recursive) await fs.rm(target, { recursive: true });
          else await fs.rmdir(target);
        } else await fs.unlink(target);
      } catch (error) { throw nativeError(error); }
    },
    async *entries() {
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) throw new Error(`Refusing to follow a symbolic link: ${path.join(directory, entry.name)}`);
        yield [entry.name, entry.isDirectory() ? directoryHandle(path.join(directory, entry.name)) : fileHandle(path.join(directory, entry.name))];
      }
    },
    async isSameEntry(other) { return other === this; },
  });
  return directoryHandle(root);
}