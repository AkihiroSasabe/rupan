# Rusty Pose Annotation Tool (Rupan)

画像内の物体の姿勢を3D-CADモデルでアノテーションするツールである。

## 画面構成

- `/`：紹介と使い方を表示する日本語の入口ページ。「作業画面を開く」から作業画面に進みます。
- `/annotate`：アノテーションの作業画面。`Home ↗` は入口ページを**新しいタブ**で開くため、元のタブの作業は残ります。`Clear workspace` は確認後、登録中の画像、CAD、アノテーションを画面から消去します。リロードするとサンプルが再表示されます。

入口の本文は `frontend/src/LandingPage.tsx`、見た目は `frontend/src/landing.css` で編集できます。使い方に記載するボタン名や欄の名前には、作業画面の英語表記を使います。`wrangler.jsonc` のSPA設定により、公開後も `/annotate` を直接開けます。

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

| 環境変数                      | 未設定時               | 用途                                                                                                                              |
| ----------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `HOST`                        | `127.0.0.1`            | 待受するIPアドレス。Cloud Runでは `0.0.0.0` を設定する                                                                            |
| `PORT`                        | `3000`                 | 待受ポート番号（1〜65535）。Cloud Runでは実行環境が渡す値を使用する                                                               |
| `ALLOWED_ORIGIN`              | CORSを追加しない       | 別のURLで公開するフロントエンドのオリジンを1つ許可する。（ブラウザに「このフロントエンドからAPIを呼び出してよい」と伝える設定。） |
| `TURNSTILE_SECRET_KEY`        | ローカルでは検証しない | TurnstileのSecret key。Cloud Runでは必須。Secret Managerから渡す                                                                  |
| `TURNSTILE_EXPECTED_HOSTNAME` | ローカルでは検証しない | 検証結果に要求するホスト名。Cloud Runでは必須。`https://` や末尾の `/` は付けない                                                 |
| `SESSION_SIGNING_KEY`         | ローカルでは検証しない | セッションの署名用秘密キー。暗号学的乱数32バイトを64桁の16進数にした値。Turnstileを使う場合は必須。Secret Managerから渡す         |

`127.0.0.1` は同じ実行環境からの接続専用です。`0.0.0.0` は、その実行環境のすべてのIPv4の入口で待ち受けます。`0.0.0.0` はブラウザに入力する接続先ではありません。

Cloud Run用の設定をローカルで試す例です。この確認にクラウドの契約は不要です。

```bash
HOST=0.0.0.0 PORT=8080 ALLOWED_ORIGIN=https://rupan.pages.dev cargo run -p pose_server
```

この例の `https://rupan.pages.dev` は仮の許可先です。実際の公開時には自分のフロントエンドのオリジンに置き換えます。末尾の `/`、パス、ワイルドカード、複数のURLは指定できません。不正な設定は起動時にエラーになります。

別のターミナルから `curl http://127.0.0.1:8080/api/v1/health` を実行し、`{"status":"ok"}` が返ることを確認できます。標準のViteの転送先は3000番です。画面から8080番に直接接続する場合は、次のAPI接続先と、その画面のURLに対応する `ALLOWED_ORIGIN` を設定してください。

CORSはブラウザに対する通信許可の設定です。認証やAPIへの直接アクセスの防止は行いません。公開時は、後述のTurnstile検証も有効にします。

## フロントエンドのAPI接続先

`VITE_API_BASE_URL` で、ヘルスチェック・セッション発行・PnPの接続先をまとめて変更できます。未設定または空欄なら `/api/v1/health`・`/api/v1/session`・`/api/v1/pnp` を使うため、ローカルでは従来の起動コマンドのまま動作します。サンプル画像・CADなどの読み込み先は変更しません。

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

   | 項目              | 値                    |
   | ----------------- | --------------------- |
   | Production branch | `main`                |
   | Root directory    | `frontend`            |
   | Build command     | `npm run build`       |
   | Deploy command    | `npx wrangler deploy` |

   WorkersではFramework presetやBuild output directoryの入力欄は使いません。出力先は `wrangler.jsonc` の `assets.directory` で指定します。`single-page-application` は、画面のURLを直接開いた場合にもReactの入口となる `index.html` を返す設定です。追加のWorkerスクリプトは不要です。

3. 同じ **Settings → Build** の **Build variables and secrets** に、次の名前と値を追加して保存します。**Settings → Variables and Secrets** にある実行時変数とは別の設定です。

   | 名前                      | 値の例                                 |
   | ------------------------- | -------------------------------------- |
   | `VITE_API_BASE_URL`       | `https://あなたのバックエンド.run.app` |
   | `VITE_TURNSTILE_SITE_KEY` | Turnstileで発行した公開用のSitekey     |
   | `NODE_VERSION`            | `24`                                   |

   `NODE_VERSION` はビルドで使うNode.jsを、手元と同じ24系に揃える指定です。

4. `frontend/wrangler.jsonc` をGitにコミットし、GitHubの `main` にpushします。Git連携の自動ビルドが有効なら、Cloudflareがビルド・配置を実行します。配置成功後、管理画面に表示される `https://rupan.<自分のサブドメイン>.workers.dev` などの公開URLを開きます。

`dist` はCloudflare上でビルドするため、Gitにコミットする必要はありません。設定後に、すでに配布済みのJavaScriptの接続先が自動で変わるわけではないため、環境変数を変更した場合も再ビルド・再配置してください。[Workers Buildsの設定手順](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)

`VITE_API_BASE_URL` には実際のCloud RunのURLを指定し、`/api/v1` は付けません。末尾の `/` はあってもなくても同じ接続先になります。

画面の公開後は、バックエンドの `ALLOWED_ORIGIN` を実際のフロントエンドのオリジンに設定します。Cloud Runを認証必須で配置している場合、フロントエンドの公開だけではブラウザからAPIを利用できません。TurnstileとAPIの利用制限を追加してから、Cloud Runの一般公開設定を進めます。

Cloudflareは、管理画面で設定した値をビルド環境に渡します。手元の `frontend/.env.local` をCloudflareへ送ったり、Gitにコミットしたりする必要はありません。このファイルは手元での設定用で、現在はGitの管理対象外です。なお、手元では `npm run dev` と `npm run build` の両方で読み込まれます。

設定の見本である `frontend/.env.example` はGitで共有しますが、Viteが自動で読み込む設定ファイルではありません。

`VITE_` から始まる環境変数は、ビルド時にJavaScriptへ組み込まれ、ブラウザに配布されます。秘密キーは設定しないでください。本番の接続先を変更する場合は再ビルド・再配置が必要です。[Viteの環境変数の説明](https://vite.dev/guide/env-and-mode)

## TurnstileとAPIの利用制限

入口ページでは確認を行わず、作業画面 `/annotate` を開いた直後にTurnstileの確認を開始します。Managedモードでは、必要に応じてチェックボックスが表示されます。成功後は**発行から120分間**、PnPを繰り返しても再確認しません。計算のたびに有効期限が延長される仕組みではありません。

1. フロントエンドはTurnstileのトークンを `POST /api/v1/session` の `X-Turnstile-Token` ヘッダーで送ります。
2. バックエンドはCloudflareのSiteverifyで `success`・`hostname`・`action=session` を検証し、署名付きセッション（JWT）と期限を返します。トークンの欠落・検証失敗・再利用は403、検証先の障害や5秒の通信タイムアウトは503です。検証先のURLはサーバー内で固定しています。[Turnstileのサーバー側検証](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
3. PnPには `Authorization: Bearer <セッション>` を付けます。バックエンドは毎回、署名・期限・用途を検証します。この段階でSiteverifyへの通信は行いません。セッションの欠落・改ざん・期限切れは401で、計算を実行しません。

セッションは同じタブの `sessionStorage` に保存し、再読み込みでも引き継ぎます（ストレージを使用できない場合はメモリ内のみ）。これは確認結果の保存であり、編集中のアノテーションを再読み込み後に復元する機能ではありません。新しいタブでは原則として別の確認を行います。署名キーを維持すればCloud Runの再起動後もセッションは有効です。キーを変更すると既存のセッションは無効になります。

120分経過しただけでは編集を中断せず、次のPnP実行時に再確認します。確認をキャンセル・失敗しても、対応点や推定結果は消しません。`Verify access` からやり直せます。サーバーから401が返った場合も再確認後に一度だけ再試行し、429や計算エラーでは確認を要求しません。

| 制限対象                   | 上限                                                                                         |
| -------------------------- | -------------------------------------------------------------------------------------------- |
| PnPへの呼び出し            | 1プロセス全体で最大5件の連続呼び出し。その後は2秒ごとに1件分を回復（持続的には毎分30件相当） |
| セッション発行への呼び出し | PnPとは別枠で最大5件の連続呼び出し。その後は2秒ごとに1件分を回復                             |
| ヘルスチェック             | 最大10件の連続呼び出し。その後は0.5秒ごとに1件分を回復                                       |
| PnPの同時処理              | 2件。切断後も計算が続く場合は終了まで枠を保持                                                |
| Turnstileの同時検証        | PnPとは別枠で2件                                                                             |
| PnPリクエスト本文          | 64 KiB                                                                                       |
| 1回の対応点数              | 最大256組                                                                                    |

頻度・同時処理の超過は429と `Retry-After: 2` を返します。本文超過は413、対応点数超過や不正なカメラ値は400です。頻度の上限には失敗したリクエストも含み、Siteverifyや計算を呼ぶ前に判定します。IPアドレスを申告するヘッダーを信用せず、全利用者を合計した上限を使います。ヘルスチェックにセッションは不要です。

頻度制限とTurnstileトークンの再利用検出はプロセス内のメモリに保存するため、再起動時にリセットされ、複数のインスタンスやリビジョン間では共有しません。Cloud Runの最大インスタンス数1と併用しますが、これらはアプリの処理量の制限であり、DDoSの完全な防止や料金の上限保証ではありません。

### ローカル開発

`cargo run -p pose_server` と `npm run dev` は、Turnstileのキーを設定しなければ従来どおり動作します。ローカルで確認を有効にする場合は、バックエンドの `TURNSTILE_SECRET_KEY`・`TURNSTILE_EXPECTED_HOSTNAME`・`SESSION_SIGNING_KEY` をすべて設定し、フロントエンドにも対応するSitekeyを設定してください。

本番ビルドでは `VITE_TURNSTILE_SITE_KEY` が空欄の場合、PnPを送信せず設定不足のメッセージを表示します。Cloud Runでは自動設定される `K_SERVICE` を検出し、Secret key・ホスト名・署名キー・`ALLOWED_ORIGIN` が不足している場合は起動を拒否します。テスト用のSecret keyもCloud Runでは拒否します。キーやトークンの値をログへ出力しません。

### 公開用のキーとセッション方式への更新

以下は現在の構成（Google Cloudプロジェクト `rupan-515612`、東京リージョン、フロントエンド `https://rupan.sasabe.workers.dev`）での手順です。**すでにTurnstileを設定している場合は、既存のSitekey・Secret keyをそのまま使い、手順3から進めます。** 今回追加した署名キーはバックエンド専用で、`VITE_` 変数には設定しません。

1. CloudflareのTurnstileウィジェットで、Hostnameを `rupan.sasabe.workers.dev`、モードをManagedにします。Pre-clearanceは不要です。
2. Workerの **Settings → Build → Build variables and secrets** に、`VITE_TURNSTILE_SITE_KEY` としてSitekeyを保存します。TurnstileのSecret keyは、Google CloudのSecret Managerの `rupan-turnstile-secret` に保存し、実行用サービスアカウントへ `roles/secretmanager.secretAccessor` を付与します。すでに設定済みなら変更不要です。

   ```bash
   # (1) Google CloudのSecret Managerに `rupan-turnstile-secret` を作成するコマンド (初回のみ。設定済みの場合はスキップ)
   gcloud secrets create rupan-turnstile-secret \
     --project=rupan-515612 \
     --replication-policy=automatic

   # (2) Google Cloudの管理画面で、そのシークレットの New version からTurnstileのSecret keyを保存
   # (3) rupan-runtime に、このシークレットを読み取る権限を付与
   ```

3. セッション署名キーをローカルで生成し、そのままGoogle CloudのSecret Managerへ保存します。初回だけ実行します。キー本体を画面やファイルに出力しません。ブラウザに渡すのは、そのキーを使ってバックエンドが作ったセッショントークン。

   ```bash
   python3 -c 'import secrets, sys; sys.stdout.write(secrets.token_hex(32))' | \
     gcloud secrets create rupan-session-signing-key \
       --project=rupan-515612 \
       --replication-policy=automatic \
       --data-file=-
   ```

   作成後は同じキーを再利用します。デプロイごとに作り直さないでください。Secret Managerに手入力する場合も、64桁の16進数だけを保存し、末尾の改行や空白を含めません。Git、チャット、フロントエンド、Dockerfileへ秘密キーを書きません。

4. 実行用サービスアカウントに、新しいキーを読む権限を与えます。

   ```bash
   gcloud secrets add-iam-policy-binding rupan-session-signing-key \
     --project=rupan-515612 \
     --member=serviceAccount:rupan-runtime@rupan-515612.iam.gserviceaccount.com \
     --role=roles/secretmanager.secretAccessor
   ```

5. 新しいイメージをビルド・アップロードします。

   ```bash
   docker build --platform linux/amd64 \
     -t asia-northeast1-docker.pkg.dev/rupan-515612/rupan/pose-server:v0.3.0 .
   docker push \
     asia-northeast1-docker.pkg.dev/rupan-515612/rupan/pose-server:v0.3.0
   ```

6. イメージと署名キーをまとめて設定します。両方のSecret Managerのバージョン番号が `1` 以外なら置き換えます。今回のイメージだけを先に更新すると、署名キー不足で起動に失敗します。既存の一般公開設定はそのまま維持されます。

   ```bash
   gcloud run services update rupan-api \
     --project=rupan-515612 \
     --region=asia-northeast1 \
     --image=asia-northeast1-docker.pkg.dev/rupan-515612/rupan/pose-server:v0.3.0 \
     --update-env-vars=ALLOWED_ORIGIN=https://rupan.sasabe.workers.dev,TURNSTILE_EXPECTED_HOSTNAME=rupan.sasabe.workers.dev \
     --update-secrets=TURNSTILE_SECRET_KEY=rupan-turnstile-secret:1,SESSION_SIGNING_KEY=rupan-session-signing-key:1
   ```

   [Cloud RunのSecret Manager連携](https://docs.cloud.google.com/run/docs/configuring/services/secrets)

7. 必要なら `gcloud run services proxy rupan-api --project=rupan-515612 --region=asia-northeast1 --port=8081` を起動し、別のターミナルから確認します。

   ```bash
   curl -i -H 'Origin: https://rupan.sasabe.workers.dev' \
     http://localhost:8081/api/v1/health
   curl -i -X POST -H 'Origin: https://rupan.sasabe.workers.dev' \
     -H 'Content-Type: application/json' --data '{}' \
     http://localhost:8081/api/v1/pnp
   curl -i -X POST -H 'Origin: https://rupan.sasabe.workers.dev' \
     http://localhost:8081/api/v1/session
   ```

   順に200（`{"status":"ok"}`）、401（セッションなしのPnP）、403（Turnstileトークンなしの発行）になります。いずれも許可したオリジンのCORSヘッダーを返します。

8. 変更をGitHubへpushし、Cloudflareでフロントエンドを再ビルド・再配置します。新しいフロントエンド用の環境変数はありません。入口から作業画面を開き、最初の確認後にPnPを繰り返しても確認が出ないことと、`Home ↗` が別タブを開くことを確認します。

APIの認証方式が変わるため、バックエンドとフロントエンドを続けて更新してください。更新の間は旧画面からのPnPが失敗する場合があります。開いている作業画面は、未保存の内容をエクスポートしてから再読み込みします。

### Cloud Runを一般公開する

上の認証付きプロキシ経由で、ヘルスチェックが200、セッションなしのPnPが401になることを確認し、フロントエンドもSitekeyを設定して再配置したら、一般公開設定を行います。イメージや環境変数の更新だけでは、Cloud Runの認証必須設定は解除されません。

```bash
gcloud run services update rupan-api \
  --project=rupan-515612 \
  --region=asia-northeast1 \
  --no-invoker-iam-check
```

これはCloud Runの入口で要求していたGoogle Cloud IAMの認証を解除する設定です。Axumで実装したTurnstile検証とAPI利用制限は引き続き有効です。[Cloud Runの一般公開設定](https://docs.cloud.google.com/run/docs/authenticating/public)

設定後に `https://rupan.sasabe.workers.dev/annotate` を開き、`Backend: connected` になることを確認します。ヘルスチェックにTurnstileは不要なので、この表示だけでは確認の動作検証にはなりません。画面を開いた直後のTurnstileを完了し、対応点を選んで **Solve PnP** を繰り返し実行できることも確認してください。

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

### ICPによる姿勢の微調整

PnPや手動調整でCADを観測に近づけた後、`ICP`で姿勢を微調整できます。計算はブラウザ内のRust製WebAssemblyで実行し、深度や点群をCloud Runへ送信しません。

- `Visible CAD surface and depth map`：現在の姿勢で画像に見えるCAD表面を描画し、有効な深度を画像上の近傍で探します。深度が欠損した画素は対応点に使いません。点群を読み込んだ場合は、画像へ投影した深度を使用します。
- `Full CAD surface and point cloud`：PLYまたはPCDの元の3D点群と、CAD全表面から面積に応じて選んだ点を使います。CAD付近の観測点からCAD表面の最近傍を探すため、観測されていないCAD面を無理に対応させません。観測に含まれない裏面の形状は推定できません。近くの背景や別の物体は結果に影響することがあります。
- `Point-to-point`は対応点同士の距離を使います。`Point-to-plane`は面に垂直な方向の距離を使います。投影型では観測深度の近傍から法線を作るため、深度が疎だと実行できない場合があります。全周囲モードではCAD表面の法線を使います。
- `Max distance`は対応点として許容する3D距離です。`Search radius`は投影型で探す画像上の範囲です。両方式で大きな外れ値の重みを抑えます。初期姿勢や距離が不適切だと、誤った面に合うことがあります。
- `Run 1 iteration`で1回、`Run up to 10 iterations`で最大10回計算します。`Previous` / `Next`で途中姿勢を確認し、`Apply`で採用します。`Discard`では元の姿勢に戻ります。適用後は通常の`Undo`で戻せます。対応数と距離のRMSEは、初期姿勢（Iteration 0）を含め、表示中の姿勢で対応点を探して求めます。再投影誤差と深度誤差も確認してください。

平面や対称な形状では、観測から一部の方向を決められないことがあります。画面に弱い拘束の警告が出た場合は、見た目と再投影誤差を特に確認してください。投影型は歪み係数がゼロのカメラを前提とします。現状、全周囲モードも点群の画像投影を通じて読み込みを共有するため、同じ制限があります。

Rust部分のソースは `frontend/wasm/icp/`、配布用Wasmは `frontend/src/features/annotation/icp.wasm` です。Rustコードを変更した場合は `rustup target add wasm32-unknown-unknown` を一度実行し、リポジトリ直下で `./frontend/wasm/build-icp.sh` を実行してWasmを更新します。通常のフロントエンドビルドは同梱のWasmを使うため、Rustのインストールは不要です。Rustのテストは `cargo test --manifest-path frontend/wasm/icp/Cargo.toml` で実行できます。
