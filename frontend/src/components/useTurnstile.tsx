import { useCallback, useEffect, useRef, useState } from "react";
import TurnstileDialog from "./TurnstileDialog";

const sitekey = (import.meta.env.VITE_TURNSTILE_SITE_KEY ?? "").trim();

type PendingVerification = {
  resolve: (token: string) => void;
  reject: (error: Error) => void;
};

export function useTurnstile() {
  const pending = useRef<PendingVerification | null>(null);
  const [isOpen, setIsOpen] = useState(false);

  const finish = useCallback((result: string | Error) => {
    const current = pending.current;
    if (!current) return;
    pending.current = null;
    setIsOpen(false);
    if (result instanceof Error) current.reject(result);
    else current.resolve(result);
  }, []);

  useEffect(
    () => () => {
      pending.current?.reject(new Error("Human verification was cancelled."));
      pending.current = null;
    },
    [],
  );

  const verify = useCallback(async (): Promise<string | undefined> => {
    // キー未設定の開発サーバーだけは、従来のローカル操作をそのまま使える。
    if (!sitekey && import.meta.env.DEV) return undefined;
    if (!sitekey)
      throw new Error(
        "Human verification is not configured. Please contact the site owner.",
      );
    if (pending.current)
      throw new Error("Please complete the current human verification first.");
    return new Promise<string>((resolve, reject) => {
      pending.current = { resolve, reject };
      setIsOpen(true);
    });
  }, []);

  return {
    verify,
    dialog: isOpen ? (
      <TurnstileDialog sitekey={sitekey} onFinish={finish} />
    ) : null,
  };
}
