import { useEffect, useState } from "react";
import type { ChangeEvent } from "react";
// useState: 値を保存し、値が変わったら画面を更新する仕組み
// useEffect: 外部リソースの後始末などを、状態変化に合わせて実行する仕組み
// ChangeEvent: TypeScript 用の「ファイル入力欄の値が変わったイベント」という型情報

type ImageInfo = {
  width: number;
  height: number;
};


function ImageViewer() {
  // imageUrl: ブラウザが画像を表示するための一時 URL
  // fileName: 選択したファイル名
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [imageInfo, setImageInfo] = useState<ImageInfo | null>(null);

  // ファイル選択欄でユーザーが画像を選んだときに呼ばれるコールバック
  //     引数の event には「どの入力欄で、何が選ばれたか」が入る
  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event
      .target // 変更された <input> 要素
      .files // 選択ファイルのリスト
      ?. // ?. は、optional chaining。files が存在しない場合に例外を出さず undefined にする
      [0]; // 先頭の1ファイル

    // ファイルが取得できなければ何もしない。キャンセル操作などへの防御。
    if (!file) {
      return;
    }

    // ローカルで選んだファイルに対して、ブラウザ内だけで有効な一時 URL を作る。
    // 例えば "blob:http://localhost:5173/..." のような文字列 (Binary Large Object)
    const url = URL.createObjectURL(file);

    setImageUrl(url);
    setFileName(file.name);
    setImageInfo(null);
  }

  // 作成した一時 URL の後始末
  // imageUrl が URL-A から URL-B に切り替わるとき、URL-A を無効化する。新しい URL-B を削除するわけじゃない。
  useEffect(
    () => {
      return () => {
        if (imageUrl) {
          // revoke: 〔～を〕無効にする、〔～を〕取り消す
          URL.revokeObjectURL(imageUrl);
        }
      };
    }, 
    [imageUrl] // [imageUrl] は依存配列。imageUrl が変わったときだけ、この effect を更新する
  );

  // 画面構造 (JSX) を返す。JSX は HTML によく似た記法。
  return (
    <section className="viewer-panel">
      <div className="viewer-header">
        <h2>Image</h2>

        {imageInfo && (
          <span className="image-info">
            {imageInfo.height}
            {" × "}
            {imageInfo.width}
          </span>
        )}

        {fileName && <p className="image-file-name">{fileName}</p>}

        <label className="file-button">
          Open Image
          
          <input
            type="file"
            accept="image/*"
            onChange={handleFileChange}
          />
        </label>
      </div>

      <div className="viewer-content">
        {imageUrl ? (
          <img
            className="image-viewer-image"
            src={imageUrl}
            alt={fileName ?? "Selected image"}
            onLoad={(event) => {
              const image = event.currentTarget;

              setImageInfo({
                width: image.naturalWidth,
                height: image.naturalHeight,
              });
            }}
          />
        ) : (
          <p>No image selected</p>
        )}
      </div>
    </section>
  );
}

export default ImageViewer;
