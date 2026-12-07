import { createHash } from 'node:crypto';
import net from 'node:net';
import { dataDir } from '../store.mjs';
import { makeLog } from '../diagnostics.mjs';
import { migrateCollectionSchedule, schedTick, scheduleView } from '../scheduler-run.mjs';

let timer;

// 不同 Codex 对话各自启动 MCP 进程。通过本机独占监听串行写入同一套档案。
// 进程结束时操作系统会释放监听，不需要删除过期锁文件。
export async function withDataWrite(operation, busy) {
  const hash = createHash('sha256').update(dataDir()).digest().readUInt16BE();
  const port = 40000 + (hash % 9000);
  const lock = net.createServer((socket) => socket.destroy());
  const acquired = await new Promise((resolve, reject) => {
    lock.once('error', (error) => error.code === 'EADDRINUSE' ? resolve(false) : reject(error));
    lock.listen({ host: '127.0.0.1', port, exclusive: true }, () => resolve(true));
  });
  if (!acquired) return busy;
  try {
    return await operation();
  } finally {
    await new Promise((resolve) => lock.close(resolve));
  }
}

export function startSchedule() {
  if (timer) return;
  const log = makeLog({});
  let migrated = false;
  async function tick() {
    if (migrated && !scheduleView().enabled) return;
    await withDataWrite(async () => {
      if (!migrated) {
        migrateCollectionSchedule(log);
        migrated = true;
      }
      if (scheduleView().enabled) await schedTick(log);
    });
  }
  timer = setInterval(() => {
    tick().catch(() => log.error('账号排期执行失败，请稍后重试'));
  }, 20000);
  timer.unref();
}
