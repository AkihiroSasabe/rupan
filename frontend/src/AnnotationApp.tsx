import { useEffect, useState } from "react";

import AnnotationPage from "./features/annotation/AnnotationPage";
import { useAnnotationSession } from "./components/useAnnotationSession";
import { apiUrl } from "./lib/api";

import "./App.css";

type HealthResponse = {
  status: string;
};

// アノテーション画面全体を表示するReactコンポーネント。
// JSX (JavaScriptでReactのUIを書くための構文) を return で返す。
// Reactがこの記述をもとに、index.html内の #root 要素へ実際のHTMLを生成する。
function AnnotationApp() {
  // return より前は、「バックエンド（サーバー）に接続できるか確認し、その結果を画面に表示する準備」

  // 画面に表示する値を保存する仕組み
  // const は、この変数名への再代入を禁止する宣言
  // useState は関数
  // backendStatus は現在の状態を表す変数
  //    最初の値は "checking..."（確認中）
  // setBackendStatus は backendStatus の値を更新するための関数
  const [backendStatus, setBackendStatus] = useState<string>("checking...");
  const [workspaceVersion, setWorkspaceVersion] = useState(0);
  const { withSession, accessNotice } = useAnnotationSession();

  // useEffect(() => {...}, [])
  //     第1引数：あとで実行してほしい関数
  //     第2引数：第1引数の関数を「いつ再実行するか」を決める依存配列。
  //         リストは、どの値が変わったら、この処理をもう一度動かすか を指定。
  //         空の配列 []：監視する値がない → 初回表示後だけ実行

  useEffect(() => {
    // useEffect は「画面が最初に表示されたあとで実行したい処理」を書く場所。
    async function checkBackend() {
      // ここではバックエンドへの接続確認を開始。
      // サーバーとの通信には少し時間がかかるため、async を付けている。
      try {
        // fetch はサーバーへリクエストを送る機能
        const response = await fetch(apiUrl("/api/v1/health"));

        if (!response.ok) {
          throw new Error(`HTTP error: ${response.status}`);
        }

        const data: HealthResponse = await response.json();

        setBackendStatus(
          data.status === "ok" ? "connected" : "unexpected response",
        );
      } catch (error) {
        console.error(error);
        setBackendStatus("disconnected");
      }
    }

    checkBackend();
  }, []);

  return (
    <div className="app">
      <header className="app-header">
        <div className="app-header-title">
          <img src="/rupan_favicon_gear.png" alt="" className="app-logo" />
          <h1>Rupan: Rusty Pose Annotation Tool</h1>
          <button
            type="button"
            className="clear-workspace-button"
            onClick={() => {
              if (
                window.confirm(
                  "Clear all images, CAD models, and annotations from this workspace? Unsaved work will be lost. Reload the page to restore the sample.",
                )
              ) {
                setWorkspaceVersion((version) => version + 1);
              }
            }}
          >
            Clear workspace
          </button>
        </div>
        <a
          href="/"
          target="_blank"
          rel="noopener noreferrer"
          className="guide-link"
          aria-label="Home (opens in a new tab)"
        >
          Home ↗
        </a>
      </header>

      <AnnotationPage
        key={workspaceVersion}
        withSession={withSession}
        startEmpty={workspaceVersion > 0}
      />

      <footer className="app-footer">
        <span>Backend: {backendStatus}</span>
        {accessNotice}
      </footer>
    </div>
  );
}

export default AnnotationApp;
