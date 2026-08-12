import { useEffect, useState } from "react";
import "./App.css";

type HealthResponse = {
  status: string;
};


// App という画面部品（Reactコンポーネント）を作る関数
// JSX (JavaScriptでReactのUIを書くための構文) を return で返す。
// React がこの記述をもとに、index.html 内の #root 要素の中へ実際の HTML を生
function App() {
  // return より前は、「バックエンド（サーバー）に接続できるか確認し、その結果を画面に表示する準備」

  // 画面に表示する値を保存する仕組み
  // const は、この変数名への再代入を禁止する宣言
  // useState は関数
  // backendStatus は現在の状態を表す変数
  //    最初の値は "checking..."（確認中）
  // setBackendStatus は backendStatus の値を更新するための関数
  const [backendStatus, setBackendStatus] =
    useState<string>("checking...");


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
        const response = await fetch("/api/v1/health");

        if (!response.ok) {
          throw new Error(
            `HTTP error: ${response.status}`,
          );
        }

        const data: HealthResponse =
          await response.json();

        setBackendStatus(
          data.status === "ok"
            ? "connected"
            : "unexpected response",
        );
      } catch (error) {
        console.error(error);
        setBackendStatus("disconnected");
      }
    }

    checkBackend();
  }, []);

  // return (
  //   <main>
  //     <h1>Rupan: Rusty Pose Annotation Tool</h1>
  //     <p>
  //       Backend: {backendStatus}
  //     </p>
  //   </main>
  // )
  return (
    <div className="app">
      <header className="app-header">
        <h1>Rupan: Rusty Pose Annotation Tool</h1>
      </header>

      <main className="workspace">
        <section className="viewer-panel">
          <h2>Image</h2>

          <div className="viewer-content">
            IMAGE VIEWER
          </div>
        </section>

        <section className="viewer-panel">
          <h2>CAD</h2>

          <div className="viewer-content">
            CAD VIEWER
          </div>
        </section>
      </main>

      <footer className="app-footer">
        Backend: {backendStatus}
      </footer>
    </div>
  );
}

export default App
