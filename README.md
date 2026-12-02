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
| `TURNSTILE_SECRET_KEY` | ローカルでは検証しない | TurnstileのSecret key。Cloud Runでは必須。Secret Managerから渡す |
| `TURNSTILE_EXPECTED_HOSTNAME` | ローカルでは検証しない | 検証結果に要求するホスト名。Cloud Runでは必須。`https://` や末尾の `/` は付けない |

`127.0.0.1` は同じ実行環境からの接続専用です。`0.0.0.0` は、その実行環境のすべてのIPv4の入口で待ち受けます。`0.0.0.0` はブラウザに入力する接続先ではありません。

Cloud Run用の設定をローカルで試す例です。この確認にクラウドの契約は不要です。

```bash
HOST=0.0.0.0 PORT=8080 ALLOWED_ORIGIN=https://rupan.pages.dev cargo run -p pose_server
```

この例の `https://rupan.pages.dev` は仮の許可先です。実際の公開時には自分のフロントエンドのオリジンに置き換えます。末尾の `/`、パス、ワイルドカード、複数のURLは指定できません。不正な設定は起動時にエラーになります。

別のターミナルから `curl http://127.0.0.1:8080/api/v1/health` を実行し、`{"status":"ok"}` が返ることを確認できます。標準のViteの転送先は3000番です。画面から8080番に直接接続する場合は、次のAPI接続先と、その画面のURLに対応する `ALLOWED_ORIGIN` を設定してください。

CORSはブラウザに対する通信許可の設定です。認証やAPIへの直接アクセスの防止は行いません。公開時は、後述のTurnstile検証も有効にします。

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
   | `VITE_TURNSTILE_SITE_KEY` | Turnstileで発行した公開用のSitekey |
   | `NODE_VERSION` | `24` |

   `NODE_VERSION` はビルドで使うNode.jsを、手元と同じ24系に揃える指定です。

4. `frontend/wrangler.jsonc` をGitにコミットし、GitHubの `main` にpushします。Git連携の自動ビルドが有効なら、Cloudflareがビルド・配置を実行します。配置成功後、管理画面に表示される `https://rupan.<自分のサブドメイン>.workers.dev` などの公開URLを開きます。

`dist` はCloudflare上でビルドするため、Gitにコミットする必要はありません。設定後に、すでに配布済みのJavaScriptの接続先が自動で変わるわけではないため、環境変数を変更した場合も再ビルド・再配置してください。[Workers Buildsの設定手順](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)

`VITE_API_BASE_URL` には実際のCloud RunのURLを指定し、`/api/v1` は付けません。末尾の `/` はあってもなくても同じ接続先になります。

画面の公開後は、バックエンドの `ALLOWED_ORIGIN` を実際のフロントエンドのオリジンに設定します。Cloud Runを認証必須で配置している場合、フロントエンドの公開だけではブラウザからAPIを利用できません。TurnstileとAPIの利用制限を追加してから、Cloud Runの一般公開設定を進めます。

Cloudflareは、管理画面で設定した値をビルド環境に渡します。手元の `frontend/.env.local` をCloudflareへ送ったり、Gitにコミットしたりする必要はありません。このファイルは手元での設定用で、現在はGitの管理対象外です。なお、手元では `npm run dev` と `npm run build` の両方で読み込まれます。

設定の見本である `frontend/.env.example` はGitで共有しますが、Viteが自動で読み込む設定ファイルではありません。

`VITE_` から始まる環境変数は、ビルド時にJavaScriptへ組み込まれ、ブラウザに配布されます。秘密キーは設定しないでください。本番の接続先を変更する場合は再ビルド・再配置が必要です。[Viteの環境変数の説明](https://vite.dev/guide/env-and-mode)

## TurnstileとAPIの利用制限

公開画面でPnPを実行すると、Turnstileの確認ダイアログが開きます。Managedモードでは、必要に応じてチェックボックスが表示されます。画像・CADの閲覧や対応点の編集では確認を要求しません。PnPリクエストごとに新しいトークンを取得し、`X-Turnstile-Token` ヘッダーで送信します。

バックエンドはCloudflareのSiteverify APIでトークンを検証し、`success`、`hostname`、`action=pnp` が一致した場合だけ計算します。トークンの欠落・検証失敗・再利用は403、検証先の障害や5秒の通信タイムアウトは503で拒否します。検証先のURLはサーバー内で固定しており、クライアントから変更できません。[Turnstileのサーバー側検証](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)

| 制限対象 | 上限 |
| --- | --- |
| PnPへの呼び出し | 1プロセス全体で最大5件の連続呼び出し。その後は2秒ごとに1件分を回復（持続的には毎分30件相当） |
| ヘルスチェック | 最大10件の連続呼び出し。その後は0.5秒ごとに1件分を回復 |
| PnPの同時処理 | 検証待ちを含め2件。切断後も計算が続く場合は終了まで枠を保持 |
| PnPリクエスト本文 | 64 KiB |
| 1回の対応点数 | 最大256組 |

頻度・同時処理の超過は429と `Retry-After: 2` を返します。本文超過は413、対応点数超過や不正なカメラ値は400です。頻度の上限には失敗したリクエストも含み、Siteverifyを呼ぶ前に判定します。IPアドレスを申告するヘッダーを信用せず、全利用者を合計した上限を使います。ヘルスチェックにTurnstileトークンは不要です。

頻度制限とトークンの再利用検出はプロセス内のメモリに保存するため、再起動時にリセットされ、複数のインスタンスやリビジョン間では共有しません。Cloud Runの最大インスタンス数1と併用しますが、これらはアプリの処理量の制限であり、DDoSの完全な防止や料金の上限保証ではありません。

### ローカル開発

`cargo run -p pose_server` と `npm run dev` は、Turnstileのキーを設定しなければ従来どおり動作します。ローカルでキーを設定する場合は、バックエンドのSecret keyとホスト名を両方設定してください。

本番ビルドでは `VITE_TURNSTILE_SITE_KEY` が空欄の場合、PnPを送信せず設定不足のメッセージを表示します。Cloud Runでは自動設定される `K_SERVICE` を検出し、Secret key・ホスト名・`ALLOWED_ORIGIN` が不足している場合は起動を拒否します。テスト用のSecret keyもCloud Runでは拒否します。キーやトークンの値をログへ出力しません。

### 公開用のキーを設定する手順

以下は現在の構成（Google Cloudプロジェクト `rupan-515612`、東京リージョン、フロントエンド `https://rupan.sasabe.workers.dev`）での手順です。Cloud Runの一般公開は、これらの設定と検証の後に行います。

1. CloudflareのTurnstileウィジェットで、Hostnameを `rupan.sasabe.workers.dev`、モードをManagedにします。Pre-clearanceは不要です。
2. Workerの **Settings → Build → Build variables and secrets** に、`VITE_TURNSTILE_SITE_KEY` として発行されたSitekeyを保存します。Secret keyはここへ設定しません。変更をGitHubへpushし、フロントエンドを再ビルド・再配置します。
3. Secret Managerに秘密キーの保存先を作成します。初回だけ実行します。

   ```bash
   gcloud secrets create rupan-turnstile-secret \
     --project=rupan-515612 \
     --replication-policy=automatic
   ```

4. Google Cloudの管理画面で **Secret Manager → rupan-turnstile-secret → New version** を開き、発行されたSecret keyを値として保存します。初回のバージョン番号は `1` です。Git、チャット、フロントエンド、Dockerfileへ秘密キーを書きません。
5. Cloud Runの実行用サービスアカウントに、この秘密キーを読む権限だけを与えます。

   ```bash
   gcloud secrets add-iam-policy-binding rupan-turnstile-secret \
     --project=rupan-515612 \
     --member=serviceAccount:rupan-runtime@rupan-515612.iam.gserviceaccount.com \
     --role=roles/secretmanager.secretAccessor
   ```

6. 新しいバックエンドのイメージをビルド・アップロードします。既存のイメージを再配置するだけでは今回のコードは反映されません。

   ```bash
   docker build --platform linux/amd64 \
     -t asia-northeast1-docker.pkg.dev/rupan-515612/rupan/pose-server:v0.2.0 .
   docker push \
     asia-northeast1-docker.pkg.dev/rupan-515612/rupan/pose-server:v0.2.0
   ```

7. 新しいイメージ・環境変数・秘密キーをまとめて設定します。現在の認証必須のサービスに対して実行し、この段階では一般公開しません。秘密キーのバージョン番号が `1` 以外なら置き換えてください。

   ```bash
   gcloud run services update rupan-api \
     --project=rupan-515612 \
     --region=asia-northeast1 \
     --image=asia-northeast1-docker.pkg.dev/rupan-515612/rupan/pose-server:v0.2.0 \
     --update-env-vars=ALLOWED_ORIGIN=https://rupan.sasabe.workers.dev,TURNSTILE_EXPECTED_HOSTNAME=rupan.sasabe.workers.dev \
     --update-secrets=TURNSTILE_SECRET_KEY=rupan-turnstile-secret:1
   ```

   秘密キーを環境変数へ渡す方法は、[Cloud RunのSecret Manager連携](https://docs.cloud.google.com/run/docs/configuring/services/secrets)を参照してください。新しいイメージではキーの設定が必須なので、イメージだけを先に更新すると起動に失敗します。

8. `gcloud run services proxy rupan-api --project=rupan-515612 --region=asia-northeast1 --port=8081` を起動し、別のターミナルで以下を確認します。

   ```bash
   curl -i -H 'Origin: https://rupan.sasabe.workers.dev' \
     http://localhost:8081/api/v1/health
   curl -i -X POST -H 'Origin: https://rupan.sasabe.workers.dev' \
     -H 'Content-Type: application/json' --data '{}' \
     http://localhost:8081/api/v1/pnp
   ```

   ヘルスチェックは200と `{"status":"ok"}`、トークンなしのPnPは403になることを確認します。どちらも `Access-Control-Allow-Origin: https://rupan.sasabe.workers.dev` を返します。公開画面のヘルスチェックは、Cloud Runの一般公開設定を行うまでは引き続き `disconnected` です。一般公開後は、実際のTurnstileでPnPが成功することと、キャンセルした場合に計算を送信しないことも確認します。

### Cloud Runを一般公開する

上の認証付きプロキシ経由で、ヘルスチェックが200、トークンなしのPnPが403になることを確認し、フロントエンドもSitekeyを設定して再配置したら、一般公開設定を行います。イメージや環境変数の更新だけでは、Cloud Runの認証必須設定は解除されません。

```bash
gcloud run services update rupan-api \
  --project=rupan-515612 \
  --region=asia-northeast1 \
  --no-invoker-iam-check
```

これはCloud Runの入口で要求していたGoogle Cloud IAMの認証を解除する設定です。Axumで実装したTurnstile検証とAPI利用制限は引き続き有効です。[Cloud Runの一般公開設定](https://docs.cloud.google.com/run/docs/authenticating/public)

設定後に `https://rupan.sasabe.workers.dev/` を再読み込みし、`Backend: connected` になることを確認します。ヘルスチェックにTurnstileは不要なので、この表示だけではTurnstileの動作確認にはなりません。対応点を選んで **Solve PnP** を押し、Turnstileの確認後に姿勢推定が成功することも確認してください。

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
