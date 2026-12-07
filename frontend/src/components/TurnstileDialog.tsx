import { useEffect, useRef } from "react";
import { loadTurnstile, type TurnstileApi } from "../lib/turnstile";
import "./turnstile.css";

export default function TurnstileDialog({
  onFinish,
  sitekey,
}: {
  sitekey: string;
  onFinish: (result: string | Error) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    let cancelled = false;
    let widget: string | undefined;
    let api: TurnstileApi | undefined;
    const fail = () => {
      if (!cancelled)
        onFinish(
          new Error(
            "Human verification failed or timed out. Please verify access again.",
          ),
        );
      return true;
    };
    // SDKの通知が来ない場合も、操作が待ち続けないようにする。
    const timeout = window.setTimeout(fail, 120_000);
    loadTurnstile()
      .then((loaded) => {
        if (cancelled) return;
        api = loaded;
        widget = api.render(container.current!, {
          sitekey,
          action: "session",
          theme: "light",
          callback: (token) => {
            if (!cancelled) onFinish(token);
          },
          "error-callback": fail,
          "expired-callback": fail,
          "timeout-callback": fail,
        });
      })
      .catch((error: unknown) => {
        if (!cancelled)
          onFinish(
            error instanceof Error
              ? error
              : new Error("Human verification failed."),
          );
      });
    return () => {
      cancelled = true;
      clearTimeout(timeout);
      if (widget !== undefined) api?.remove(widget);
      modal.close();
    };
  }, [onFinish, sitekey]);

  return (
    <dialog
      ref={dialog}
      className="turnstile-dialog"
      aria-labelledby="turnstile-title"
      aria-describedby="turnstile-description"
      onCancel={(event) => {
        event.preventDefault();
        onFinish(new Error("Human verification was cancelled."));
      }}
    >
      <h2 id="turnstile-title">Verify access to Rupan</h2>
      <p id="turnstile-description">
        Complete this check to use pose estimation for 120 minutes.
      </p>
      <div ref={container} />
      <button
        type="button"
        autoFocus
        onClick={() => onFinish(new Error("Human verification was cancelled."))}
      >
        Cancel
      </button>
    </dialog>
  );
}
