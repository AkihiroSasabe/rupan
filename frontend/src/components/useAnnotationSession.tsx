import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiUrl } from "../lib/api";
import TurnstileDialog from "./TurnstileDialog";

const sitekey = (import.meta.env.VITE_TURNSTILE_SITE_KEY ?? "").trim();
const localDevelopment = !sitekey && import.meta.env.DEV;
// 接続先やSitekeyが変わった場合は、以前の環境のセッションを流用しない。
const storageKey = `rupan:session:v1:${apiUrl("/api/v1/session")}:${sitekey}`;

type AccessSession = { token: string; expires_at: number };
type PendingVerification = {
  promise: Promise<string>;
  resolve: (token: string) => void;
  reject: (error: Error) => void;
  exchanging: boolean;
  controller: AbortController;
};

function isSession(value: unknown): value is AccessSession {
  if (!value || typeof value !== "object") return false;
  const session = value as Partial<AccessSession>;
  return (
    typeof session.token === "string" &&
    session.token.length > 0 &&
    session.token.length <= 2048 &&
    typeof session.expires_at === "number" &&
    Number.isSafeInteger(session.expires_at)
  );
}

function isCurrent(session: AccessSession | null): session is AccessSession {
  // 通信中に期限切れになる直前なら、少し早めに再確認する。
  return session !== null && session.expires_at * 1000 > Date.now() + 2000;
}

function readSession(): AccessSession | null {
  try {
    const value: unknown = JSON.parse(
      sessionStorage.getItem(storageKey) ?? "null",
    );
    return isSession(value) && isCurrent(value) ? value : null;
  } catch {
    // ストレージを使用できないブラウザでは、ページを開いている間だけ保持する。
    return null;
  }
}

function saveSession(session: AccessSession | null) {
  try {
    if (session) sessionStorage.setItem(storageKey, JSON.stringify(session));
    else sessionStorage.removeItem(storageKey);
  } catch {
    // 保存できなくても、メモリ内のセッションで作業を続けられる。
  }
}

export function useAnnotationSession() {
  const [initialSession] = useState(readSession);
  const session = useRef<AccessSession | null>(initialSession);
  const pending = useRef<PendingVerification | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [phase, setPhase] = useState<"ready" | "verifying" | "unverified">(
    localDevelopment || initialSession ? "ready" : "unverified",
  );
  const [message, setMessage] = useState<string | null>(null);

  const verify = useCallback(async (): Promise<string | undefined> => {
    // キー未設定の開発サーバーだけは、従来のローカル操作をそのまま使える。
    if (localDevelopment) return undefined;
    if (isCurrent(session.current)) return session.current.token;
    // 起動時の確認や複数の計算が重なっても、同じ確認結果を待つ。
    if (pending.current) return pending.current.promise;
    session.current = null;
    saveSession(null);
    if (!sitekey) {
      const error = new Error(
        "Human verification is not configured. Please contact the site owner.",
      );
      setMessage(error.message);
      setPhase("unverified");
      throw error;
    }
    let resolve!: (token: string) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<string>((done, fail) => {
      resolve = done;
      reject = fail;
    });
    pending.current = {
      promise,
      resolve,
      reject,
      exchanging: false,
      controller: new AbortController(),
    };
    setMessage(null);
    setPhase("verifying");
    setIsOpen(true);
    return promise;
  }, []);

  const finish = useCallback(async (result: string | Error) => {
    const current = pending.current;
    if (!current || current.exchanging) return;
    current.exchanging = true;
    setIsOpen(false);
    try {
      if (result instanceof Error) throw result;
      const response = await fetch(apiUrl("/api/v1/session"), {
        method: "POST",
        headers: { "X-Turnstile-Token": result },
        signal: AbortSignal.any([
          current.controller.signal,
          AbortSignal.timeout(20_000),
        ]),
      });
      if (!response.ok) {
        let reason = `Access verification failed: ${response.status}. Please try again.`;
        try {
          const body = await response.json();
          if (typeof body.error === "string") reason = body.error;
        } catch {
          /* JSON以外のエラー応答ではステータスを表示する。 */
        }
        throw new Error(reason);
      }
      const value: unknown = await response.json();
      if (!isSession(value) || !isCurrent(value)) {
        throw new Error(
          "The access session could not be created. Please try again.",
        );
      }
      // 画面を閉じた後の応答や、以前の確認の応答は反映しない。
      if (pending.current !== current) return;
      session.current = value;
      saveSession(value);
      pending.current = null;
      setPhase("ready");
      setMessage(null);
      current.resolve(value.token);
    } catch (error) {
      if (pending.current !== current) return;
      pending.current = null;
      const failure =
        error instanceof Error
          ? error
          : new Error("Access verification failed.");
      setPhase("unverified");
      setMessage(failure.message);
      current.reject(failure);
    }
  }, []);

  useEffect(() => {
    // 作業画面を開いた直後に開始する。失敗しても編集画面は維持する。
    void verify().catch(() => {});
    return () => {
      const current = pending.current;
      pending.current = null;
      current?.controller.abort();
      current?.reject(new Error("Human verification was cancelled."));
    };
  }, [verify]);

  function invalidate(token: string) {
    // 古いリクエストの401で、別のリクエストが更新したセッションを消さない。
    if (session.current?.token !== token) return;
    session.current = null;
    saveSession(null);
    setPhase("unverified");
  }

  async function withSession<T>(
    request: (token?: string) => Promise<T>,
  ): Promise<T> {
    const token = await verify();
    try {
      return await request(token);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401 || !token)
        throw error;
      // サーバー側で失効した場合も再確認する。計算前の401だけを一度再試行する。
      invalidate(token);
      const replacement = await verify();
      try {
        return await request(replacement);
      } catch (retryError) {
        if (
          retryError instanceof ApiError &&
          retryError.status === 401 &&
          replacement
        ) {
          invalidate(replacement);
          setMessage(retryError.message);
        }
        throw retryError;
      }
    }
  }

  return {
    withSession,
    accessNotice: (
      <>
        {!localDevelopment && (
          <div className="access-status" role="status">
            <span>
              {phase === "ready"
                ? "Access verified."
                : phase === "verifying"
                  ? "Verifying access..."
                  : (message ?? "Verify access to use pose estimation.")}
            </span>
            {phase === "unverified" && (
              <button
                type="button"
                onClick={() => {
                  void verify().catch(() => {});
                }}
              >
                Verify access
              </button>
            )}
          </div>
        )}
        {isOpen && <TurnstileDialog sitekey={sitekey} onFinish={finish} />}
      </>
    ),
  };
}
