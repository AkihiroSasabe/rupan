# Rupan: Rusty Pose Annotation Tool

## Introduction

ブラウザで利用可能な6DoFの姿勢アノテーションツールです。
撮影したカラー画像と3D CADモデルの対応点を指定することで、カメラ座標系における対象物の6自由度の姿勢のアノテーションが可能です。
深度マップや点群があれば、3D viewerで点群による位置合わせも可能です。
ダウンロードや環境構築が不要なので、気軽に使うことができます。

## How to use

シーンの登録、2D-3Dの対応点の指定による姿勢アノテーション、姿勢の修正、アノテーション結果のエクスポート

### 1.Scene preparation

#### 1.1.カラー画像と深度マップまたは点群のロード

Image viewer の"Open"ボタンを押すと、ポップアップが現れる。
そこで"Select RGB images"のボタンを押して、アノテーションしたいカラー画像をロードする。（複数選択可能）
深度マップや点群も用いる場合は、"Select depth maps / point clouds"ボタンを押して、カラー画像と同じ枚数のファイルをロードする。（png, tiff, plyに対応）
カラー画像と対応する深度マップまたは点群は

深度マップや点群は、カラー画像のカメラ座標系と揃えておく必要がある。

#### 1.2.深度マップや点群のスケールを指定

画素値1が何mmに対応しているかを、"Depth / point cloud scale (mm/value)" に指定する。

#### 1.3.CADモデルのロード

"Select CAD models"ボタンを押すと、"Manage CAD models"のポップアップが現れる。
そこで"Select CAD models"ボタンを押して、CADモデルをロードする。
単位あたりの長さを mm / cm / m / Custom から指定する。

#### 1.4.カメラの内部パラメータの指定

ピクセル単位のカメラの焦点距離(fx, fy)と、
光学中心(cx, cy) を指定する。

### 2.Pose annotation with 2D-3D correspondences

#### 2.1.Image viewerでカラー画像上の2Dの点を選択する。

#### 2.2.CAD viewerでCADモデル上の3Dの点を選択する。

#### 2.3.2D-3D Correspondences の欄で、"Add Correspondence"ボタンを押して追加する。

#### 2.4.(1)-(3)を最低4回以上繰り返す。

#### 2.5."Solve PnP"ボタンを押すと姿勢が計算される。現在の姿勢は以下に反映される。

- Image viewer上で、カラー画像に推定姿勢でのCADが投影
- Point Cloud上で、点群上に推定姿勢でのCADが投影
- "Estimated Pose"に、並進位置やオイラー角(Extrinsic / Intrinsic)や回転行列が表示

### 3.Pose refinement

4種類の姿勢の修正方法がある。

#### 3.1.点群で奥行き方向へのズレの修正

PnPは姿勢の回転を合わせやすいが、奥行方向にズレやすい。
"Refine Translation with Depth"を押すと、レンダリングしたCADモデルが点群に一致するように、回転を保ったまま並進方向にオフセットされる。

#### 3.2.Point Cloud Viewer 上で手動修正

Point Cloud Viewer 上に投影されたCADモデルに付与されたGIZMOを使って姿勢の調整が可能する。
黄色いリングで面内回転、リングの中心点で面内並進移動できる。

#### 3.3.ICPで自動修正

初期姿勢が目標姿勢から離れていると、うまくいかないので注意。
Pose refinement with ICPの欄で、
"Run 1 iteration"ボタンで1回分のICPを実施する。
"Run up to 10 iterations"ボタンで、10回分のICPを実施する。

#### 3.4.数値で直接修正

"Estimated Pose"の欄で、姿勢の並進位置(TX, TY, TZ)と、オイラー角(RX, RY, RZ)で直接修正が可能。
オイラー角は、x->y->zの順の回転順序で、外因性と内因性の2つの指定方法が選択可能。

### 4.Annotation export

1インスタンス分の姿勢のアノテーションが終わったら、
"New Instance"ボタンを押すことで、同一画像の次のインスタンスのアノテーションを開始できる。
画像を変える場合は、Image viewerの上部のプルダウンで次の画像を選択する。

## Acknowledgments

本アプリの初期表示用画像・深度マップ・3Dモデルには、MVTec ITODDデータセットの一部を使用している。
提供元：MVTec Software GmbH。関連論文：Drost et al., “Introducing MVTec ITODD — A Dataset for 3D Object Recognition in Industry”, 2017。
データのライセンス：CC BY-NC-SA 4.0。
