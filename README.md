# Rusty Pose Annotation Tool (Rupan)

画像内の物体の姿勢を3D-CADモデルでアノテーションするツールである。

## ローカルでの起動とバックエンドの設定

リポジトリのルートでバックエンドを起動します。

```bash
cargo run -p pose_server
```

別のターミナルでフロントエンドを起動し、Viteが表示するURLをブラウザで開きます。

```bash
cd frontend
npm run dev
```

設定を省略すると、バックエンドは従来どおり `127.0.0.1:3000` で起動します。フロントエンドの `/api` リクエストは、Viteがバックエンドに転送します。

バックエンドには、起動するターミナルまたは実行環境で次の環境変数を設定できます。`.env` ファイルの自動読み込みは行いません。

| 環境変数         | 未設定時         | 用途                                                                                                                              |
| ---------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `HOST`           | `127.0.0.1`      | 待受するIPアドレス。Cloud Runでは `0.0.0.0` を設定する                                                                            |
| `PORT`           | `3000`           | 待受ポート番号（1〜65535）。Cloud Runでは実行環境が渡す値を使用する                                                               |
| `ALLOWED_ORIGIN` | CORSを追加しない | 別のURLで公開するフロントエンドのオリジンを1つ許可する。（ブラウザに「このフロントエンドからAPIを呼び出してよい」と伝える設定。） |

`127.0.0.1` は同じ実行環境からの接続専用です。`0.0.0.0` は、その実行環境のすべてのIPv4の入口で待ち受けます。`0.0.0.0` はブラウザに入力する接続先ではありません。

Cloud Run用の設定をローカルで試す例です。この確認にクラウドの契約は不要です。

```bash
HOST=0.0.0.0 PORT=8080 ALLOWED_ORIGIN=https://rupan.pages.dev cargo run -p pose_server
```

この例の `https://rupan.pages.dev` は仮の許可先です。実際の公開時には自分のフロントエンドのオリジンに置き換えます。末尾の `/`、パス、ワイルドカード、複数のURLは指定できません。不正な設定は起動時にエラーになります。

別のターミナルから `curl http://127.0.0.1:8080/api/v1/health` を実行し、`{"status":"ok"}` が返ることを確認できます。標準のViteの転送先は3000番です。画面から8080番に直接接続する場合は、次のAPI接続先と、その画面のURLに対応する `ALLOWED_ORIGIN` を設定してください。

CORSはブラウザに対する通信許可の設定です。認証やAPIへの直接アクセスの防止は行いません。この段階ではTurnstile、コンテナ作成、クラウドへの配置は実装していません。

## フロントエンドのAPI接続先

`VITE_API_BASE_URL` で、ヘルスチェックとPnPの接続先をまとめて変更できます。未設定または空欄なら `/api/v1/health` と `/api/v1/pnp` を使うため、ローカルでは従来の起動コマンドのまま動作します。サンプル画像・CADなどの読み込み先は変更しません。

ローカルで別ポートのバックエンドへの接続を確認する例です。まず、リポジトリのルートで起動します。

```bash
PORT=8080 ALLOWED_ORIGIN=http://localhost:5173 cargo run -p pose_server
```

`frontend/.env.example` を参考に `frontend/.env.local` を作成し、次を設定します。このローカル設定ファイルはGitの管理対象外です。

```dotenv
VITE_API_BASE_URL=http://127.0.0.1:8080
```

その後、`frontend` ディレクトリで `npm run dev` を実行し、`http://localhost:5173` を開きます。Viteが別のポートを使う場合や `127.0.0.1` で画面を開く場合は、そのオリジンとバックエンドの `ALLOWED_ORIGIN` を一致させてください。設定を変更した場合はViteを再起動します。通常の3000番への転送に戻す場合は `VITE_API_BASE_URL` を空欄に戻してください。

### Cloudflare Pagesでの環境変数の設定

Cloudflare Pagesで公開するときは、管理画面からビルド時の環境変数を設定します。

1. Cloudflareの管理画面で **Workers & Pages** を開き、対象のPagesプロジェクトを選びます。
2. **Settings → Environment variables** を開きます。画面によっては **Variables and Secrets** と表示されます。
3. 本番用の **Production** を選び、次の名前と値を追加して保存します。

   | 名前 | 値の例 |
   | --- | --- |
   | `VITE_API_BASE_URL` | `https://あなたのバックエンド.run.app` |

4. ビルド・デプロイを実行します。設定後に、すでに配布済みのJavaScriptの接続先が自動で変わるわけではないため、値を変更した場合も再ビルド・再配置してください。

値には実際のCloud RunのURLを指定し、`/api/v1` は付けません。末尾の `/` はあってもなくても同じ接続先になります。プレビュー環境でも利用する場合は、**Preview** 側にも接続先を設定します。[Cloudflare Pagesの環境変数の設定手順](https://developers.cloudflare.com/pages/configuration/build-configuration/#environment-variables)

Cloudflareは、管理画面で設定した値をビルド環境に渡します。手元の `frontend/.env.local` をCloudflareへ送ったり、Gitにコミットしたりする必要はありません。このファイルは手元での設定用で、現在はGitの管理対象外です。なお、手元では `npm run dev` と `npm run build` の両方で読み込まれます。

設定の見本である `frontend/.env.example` はGitで共有しますが、Viteが自動で読み込む設定ファイルではありません。

`VITE_` から始まる環境変数は、ビルド時にJavaScriptへ組み込まれ、ブラウザに配布されます。秘密キーは設定しないでください。本番の接続先を変更する場合は再ビルド・再配置が必要です。[Viteの環境変数の説明](https://vite.dev/guide/env-and-mode)

## Acknowledgments

本アプリの初期表示用画像・深度マップ・3Dモデルには、MVTec ITODDデータセットの一部を使用しています。  
提供元：MVTec Software GmbH。関連論文：Drost et al., “Introducing MVTec ITODD — A Dataset for 3D Object Recognition in Industry”, 2017。  
データのライセンス：CC BY-NC-SA 4.0。
