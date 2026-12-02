// Viteの環境変数の型を拡張する。TypeScriptが自動で読み込み、型チェックや入力補完に使う。
// 実際の値を設定する処理ではなく、ブラウザで実行されるコードにも残らない。
interface ImportMetaEnv {
  // 読み取り専用の文字列。? は未設定でもよいことを表す。
  readonly VITE_API_BASE_URL?: string;
  // ブラウザで使う公開用のSitekey。Secret keyはここへ追加しない。
  readonly VITE_TURNSTILE_SITE_KEY?: string;
}
