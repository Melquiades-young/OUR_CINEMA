/**
 * 服务端轻量 TTL 缓存（按服务器实例内存）。
 * 用于把「同一次页面切换里重复发生的鉴权 / 资料查询」压成一次。
 *
 * 注意：只存放可重建的派生数据，不涉及写操作。
 */
type Entry<T> = { value: T; at: number };

const store = new Map<string, Entry<unknown>>();
const MAX_ENTRIES = 3000;

export function cacheGet<T>(key: string): T | undefined {
  const hit = store.get(key) as Entry<T> | undefined;

  if (!hit) return undefined;

  return hit.value;
}

export function cacheSet<T>(key: string, value: T): T {
  if (store.size > MAX_ENTRIES) {
    // 简单清理：先删掉最早写入的 1/4，避免无限增长
    const keys = Array.from(store.keys()).slice(0, Math.floor(MAX_ENTRIES / 4));
    keys.forEach((k) => store.delete(k));
  }

  store.set(key, { value, at: Date.now() });

  return value;
}

export function cacheDelete(key: string) {
  store.delete(key);
}

/** 读缓存，未命中则执行 loader 并写入（同 key 的并发调用会共用同一个 Promise） */
const inflight = new Map<string, Promise<unknown>>();

export async function cached<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>
): Promise<T> {
  const hit = store.get(key);

  if (hit && Date.now() - hit.at < ttlMs) {
    return hit.value as T;
  }

  const running = inflight.get(key) as Promise<T> | undefined;

  if (running) return running;

  const task = (async () => {
    try {
      const value = await loader();
      cacheSet(key, value);
      return value;
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, task);

  return task;
}

/** 按前缀清理（成员资料变更后使用） */
export function cacheDeleteByPrefix(prefix: string) {
  for (const key of Array.from(store.keys())) {
    if (key.startsWith(prefix)) {
      store.delete(key);
    }
  }
}
