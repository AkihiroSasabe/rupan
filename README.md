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

CORSはブラウザに対する通信許可の設定です。認証やAPIへの直接アクセスの防止は行いません。この段階ではTurnstile、クラウドへの配置は実装していません。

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

### Cloudflare Workers Static Assetsでの公開

フロントエンドは、Cloudflare Workers Static Assetsで配信します。`frontend/wrangler.jsonc` に、Viteが生成する `dist` を配信する設定を記載しています。Cloudflare側のWorker名は、このファイルの `name` と同じ `rupan` にします。別の名前で作成した場合は `name` を合わせてください。

1. Cloudflareの管理画面で **Workers & Pages** を開き、対象のWorkerを選びます。
2. **Settings → Build** でGitHubリポジトリを連携し、次の値を設定します。

   | 項目 | 値 |
   | --- | --- |
   | Production branch | `main` |
   | Root directory | `frontend` |
   | Build command | `npm run build` |
   | Deploy command | `npx wrangler deploy` |

   WorkersではFramework presetやBuild output directoryの入力欄は使いません。出力先は `wrangler.jsonc` の `assets.directory` で指定します。`single-page-application` は、画面のURLを直接開いた場合にもReactの入口となる `index.html` を返す設定です。追加のWorkerスクリプトは不要です。

3. 同じ **Settings → Build** の **Build variables and secrets** に、次の名前と値を追加して保存します。**Settings → Variables and Secrets** にある実行時変数とは別の設定です。

   | 名前 | 値の例 |
   | --- | --- |
   | `VITE_API_BASE_URL` | `https://あなたのバックエンド.run.app` |
   | `NODE_VERSION` | `24` |

   `NODE_VERSION` はビルドで使うNode.jsを、手元と同じ24系に揃える指定です。

4. `frontend/wrangler.jsonc` をGitにコミットし、GitHubの `main` にpushします。Git連携の自動ビルドが有効なら、Cloudflareがビルド・配置を実行します。配置成功後、管理画面に表示される `https://rupan.<自分のサブドメイン>.workers.dev` などの公開URLを開きます。

`dist` はCloudflare上でビルドするため、Gitにコミットする必要はありません。設定後に、すでに配布済みのJavaScriptの接続先が自動で変わるわけではないため、環境変数を変更した場合も再ビルド・再配置してください。[Workers Buildsの設定手順](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)

`VITE_API_BASE_URL` には実際のCloud RunのURLを指定し、`/api/v1` は付けません。末尾の `/` はあってもなくても同じ接続先になります。

画面の公開後は、バックエンドの `ALLOWED_ORIGIN` を実際のフロントエンドのオリジンに設定します。Cloud Runを認証必須で配置している場合、フロントエンドの公開だけではブラウザからAPIを利用できません。TurnstileとAPIの利用制限を追加してから、Cloud Runの一般公開設定を進めます。

Cloudflareは、管理画面で設定した値をビルド環境に渡します。手元の `frontend/.env.local` をCloudflareへ送ったり、Gitにコミットしたりする必要はありません。このファイルは手元での設定用で、現在はGitの管理対象外です。なお、手元では `npm run dev` と `npm run build` の両方で読み込まれます。

設定の見本である `frontend/.env.example` はGitで共有しますが、Viteが自動で読み込む設定ファイルではありません。

`VITE_` から始まる環境変数は、ビルド時にJavaScriptへ組み込まれ、ブラウザに配布されます。秘密キーは設定しないでください。本番の接続先を変更する場合は再ビルド・再配置が必要です。[Viteの環境変数の説明](https://vite.dev/guide/env-and-mode)

## バックエンドのコンテナ化

Dockerを使うと、Rustの実行ファイルとOpenCVのライブラリをまとめた「イメージ」を作成できます。そのイメージから起動した実行環境が「コンテナ」です。この手順は手元のDockerだけで実行でき、CloudflareやGoogle Cloudの契約は不要です。

Dockerを起動し、リポジトリのルートでイメージを作成します。Cloud Runに合わせてLinuxのAMD64向けにビルドします。

```bash
docker build --platform linux/amd64 -t rupan-api:local .
```

初回はRustのビルド環境とOpenCVの取得、依存ライブラリのコンパイルに時間がかかります。Dockerfileでは、リリース構成でバックエンド全体のテストを実行してからサーバーをビルドします。実行用イメージには、コンパイラーやソースコードを含めず、実行ファイルと必要なライブラリだけを配置します。`.dockerignore` により、フロントエンド、サンプルデータ、Gitの履歴、ローカルの環境変数ファイルなどはビルド対象に送りません。

イメージを作成したら、バックエンドを起動します。通常の `cargo run -p pose_server` は終了しておき、同じ3000番を同時に使わないようにしてください。

```bash
docker run --rm --name rupan-api \
  -p 127.0.0.1:3000:8080 \
  rupan-api:local
```

`-p 127.0.0.1:3000:8080` は、手元のPCの3000番への通信を、コンテナ内の8080番へ転送する指定です。コンテナ内では `HOST=0.0.0.0`、`PORT=8080` で待ち受け、手元のPC自身から接続できます。Cloud Runでは、実行環境から渡される `PORT` が使われます。コンテナ内のサーバーは管理者権限を持たないユーザーで動作します。

別のターミナルから応答を確認します。

```bash
curl http://127.0.0.1:3000/api/v1/health
```

`{"status":"ok"}` が返れば起動成功です。フロントエンドは `VITE_API_BASE_URL` を未設定または空欄にして、従来どおり `frontend` ディレクトリで `npm run dev` を実行します。Viteが3000番へ転送するため、同じ画面でPnPの動作を確認できます。

起動したターミナルで `Ctrl+C` を押すとコンテナを停止します。`--rm` により停止したコンテナは削除されますが、作成したイメージは残るので、同じ `docker run` コマンドで再起動できます。

別URLのフロントエンドから直接接続する際の `ALLOWED_ORIGIN` などは、`docker run` の `-e ALLOWED_ORIGIN=...` で渡せます。これらの実行時設定や秘密キーはDockerfileに書き込みません。

## Acknowledgments

本アプリの初期表示用画像・深度マップ・3Dモデルには、MVTec ITODDデータセットの一部を使用しています。  
提供元：MVTec Software GmbH。関連論文：Drost et al., “Introducing MVTec ITODD — A Dataset for 3D Object Recognition in Industry”, 2017。  
データのライセンス：CC BY-NC-SA 4.0。
