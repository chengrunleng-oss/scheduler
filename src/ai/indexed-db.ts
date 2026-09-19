// AI 模块专用的极简 IndexedDB 键值封装。
// 与工作区句柄库（workspace-handle-store.ts）刻意分开：AI 配置与发送记录不进入工作区数据链路。
export interface AiKeyValueStore {
  read<T>(key: string): Promise<T | null>;
  write<T>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
}

export function createIndexedDbKeyValue(databaseName: string, storeName: string, version = 1): AiKeyValueStore {
  return {
    async read<T>(key: string): Promise<T | null> {
      const db = await openDatabase(databaseName, storeName, version);
      try {
        const transaction = db.transaction(storeName, "readonly");
        const record = await requestResult<{ key: string; value: T } | undefined>(transaction.objectStore(storeName).get(key));
        return record?.value ?? null;
      } finally {
        db.close();
      }
    },

    async write<T>(key: string, value: T): Promise<void> {
      const db = await openDatabase(databaseName, storeName, version);
      try {
        const transaction = db.transaction(storeName, "readwrite");
        transaction.objectStore(storeName).put({ key, value } satisfies { key: string; value: T });
        await transactionDone(transaction);
      } finally {
        db.close();
      }
    },

    async remove(key: string): Promise<void> {
      const db = await openDatabase(databaseName, storeName, version);
      try {
        const transaction = db.transaction(storeName, "readwrite");
        transaction.objectStore(storeName).delete(key);
        await transactionDone(transaction);
      } finally {
        db.close();
      }
    },
  };
}

function openDatabase(databaseName: string, storeName: string, version: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, version);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(storeName)) db.createObjectStore(storeName, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error(`AI 存储 ${databaseName} 被其它页面占用，请关闭其它页面后重试。`));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new Error("AI 存储写入已中止。"));
  });
}
