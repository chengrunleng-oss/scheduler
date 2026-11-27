import { LocalDirectoryBackend, type WorkspaceReadProgress } from "./local-directory-backend.js";
import type { WorkspaceLoadResult } from "./workspace-backend.js";

// Allow a large workspace to keep loading while native reads are making progress.
// A stale handle still exits after 30 seconds without progress, with its pending paths.
export async function loadDirectoryWorkspace(
  backend: LocalDirectoryBackend,
  onProgress?: (message: string) => void,
): Promise<WorkspaceLoadResult> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = true;
  try {
    return await new Promise<WorkspaceLoadResult>((resolve, reject) => {
      const report = (progress: WorkspaceReadProgress) => {
        if (!active) return;
        clearTimeout(timer);
        const paths = progress.pendingPaths.join("、") || "目录内容";
        const count = progress.totalTasks ? `（${progress.completedTasks}/${progress.totalTasks}）` : "";
        onProgress?.(`正在读取${count}：${progress.pendingPaths[0] ?? "目录内容"}`);
        timer = setTimeout(() => {
          active = false;
          const error = new Error(`读取本地工作区超时，30 秒内没有读取进展。停在：${paths}。请重新选择原目录后重试。`);
          controller.abort(error);
          reject(error);
        }, 30_000);
      };
      backend.loadWorkspace({ signal: controller.signal, onProgress: report }).then(resolve, reject);
    });
  } finally {
    active = false;
    clearTimeout(timer);
    controller.abort();
  }
}
