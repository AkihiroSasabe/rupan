// 未設定なら、開いているページと同じ接続先の /api を使う。
// ローカル開発ではViteがその通信をバックエンドへ転送する。
const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? "")
  .trim()
  .replace(/\/+$/, "");

export function apiUrl(path: string): string {
  return `${apiBaseUrl}${path}`;
}

// HTTPステータスを保持し、セッション切れと計算エラーを区別する。
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}
