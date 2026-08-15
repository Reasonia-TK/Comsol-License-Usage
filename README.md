# COMSOL License Usage

COMSOL の FlexNet/FNL ライセンス使用状況を `lmutil lmstat` で取得し、モニター表示とログ保存を行うアプリケーションです。Windows ネイティブアプリ(Electron、トレイ常駐)としても、Node.js CLI + ブラウザとしても動作します。

## できること

- `lmutil lmstat -a` の出力から Feature ごとの発行数・使用数・利用者を抽出
- **複数のライセンスサーバーを登録して同時に監視**(ヘッダーのセレクターで「すべてのサーバー」/個別を切替)
- 定期ポーリングして JSONL と CSV に追記(デスクトップアプリはトレイ常駐で常時ロギング)
- 現在値の表示: KPI カード(全体表示では合算)、Feature 別テーブル(ソート・使用率バー・スパークライン・サーバー名バッジ)、逼迫アラート
- 履歴の振り返り: 期間指定チャート(全体表示ではサーバー別の折れ線)、日/週/月集計、ユーザー別概算利用時間、CSV エクスポート
- サーバーの追加・削除や接続設定を GUI(設定モーダル)から変更・即時反映
- ランタイムの依存 npm パッケージなし(Electron は開発・配布用の devDependencies)

## デスクトップアプリ(推奨)

### 開発起動

```powershell
npm.cmd install        # electron / electron-builder (devDependencies) を取得
npm.cmd run app
```

### インストーラーの作成

```powershell
npm.cmd run dist
```

`dist/` に NSIS インストーラーと portable 版が生成されます。

### アプリの動作

- ウィンドウを閉じてもタスクトレイに常駐し、ロギングを継続します。終了はトレイメニューの「終了」から
- トレイメニュー: 開く / 今すぐ取得(全サーバー) / 終了
- 設定(⚙)モーダルからライセンスサーバーのリスト(名前・接続先 `27000@server`・サーバーごとの Feature フィルター)を追加・削除できます。`lmutil.exe` のパス(参照ダイアログ付き)、ポーリング間隔、ログフォルダ、Windows ログイン時の自動起動は全サーバー共通です。保存すると即時反映されます(ポート/ホストのみ再起動が必要)
- 設定とログは `%APPDATA%\comsol-license-usage\` 配下に保存されます(`config.json`、`data\logs\`)。アンインストールしてもログは残ります

## 画面

- **サーバーセレクター**(ヘッダー): 「すべてのサーバー」または個別サーバーを選択。現在/履歴の両タブに反映されます
- **現在タブ**: 最新のライセンス使用状況。全体表示では KPI が合算され、テーブル行にサーバー名バッジが付きます。「表示モジュール」で複数の Feature を選択すると、テーブルと右側の履歴グラフの表示対象を絞り込めます(未選択時は全 Feature / 総使用数、全体表示ではサーバーごとの折れ線)
- **履歴タブ**: 期間(今日/7日/30日/カスタム)を指定して、使用数の推移チャート、日/週/月ごとの集計テーブル、ユーザー別の概算利用時間ランキングを表示。「CSVエクスポート」で期間分を CSV ダウンロード
  - ユーザー別利用時間は「ポーリング間隔 × スナップショット出現回数」による概算です
  - 全体表示の集計はサーバーごとに集計してから合算します。サーバー間でポーリング時刻が揃わないため、ピークは「各サーバーのピークの和」(同時最大の上限近似)です

## CLI + ブラウザで使う(従来モード)

Node.js 20 以上が必要です。外部依存はないため `npm install` なしで動きます。

```powershell
$env:COMSOL_LICENSE = "27000@license-server"
$env:LMUTIL_PATH = "C:\Program Files\COMSOL\COMSOL62\Multiphysics\license\win64\lmutil.exe"
npm.cmd start
```

表示された URL、既定では `http://127.0.0.1:3100/` をブラウザで開きます。CLI モードでも GUI 設定は使えます(保存先は既定で `data/config.json`、`SETTINGS_PATH` で変更可)。

### 1回だけ取得する

```powershell
$env:COMSOL_LICENSE = "27000@license-server"
npm.cmd run collect
```

## 設定の優先順位

`config.json`(GUI で保存) > 環境変数 > `.env` > 既定値

## `Featureブロックが見つからない` と表示される場合

このエラーは、アプリが読んだ `lmstat` 出力の中に `Users of ... (Total of ... licenses issued; Total of ... licenses in use)` 形式の行がなかった場合に出ます。多くの場合、COMSOLのFeature名ではなく、`lmstat` の呼び出し方・ライセンスサーバー指定・接続エラーが原因です。

まず、出力抜粋つきで1回取得してください。

```powershell
$env:LOG_RAW = "1"
npm.cmd run collect
```

`LMUTIL_PATH` に `lmutil.exe` を指定している場合は、アプリは内部で次の形を実行します。

```powershell
& $env:LMUTIL_PATH lmstat -a -c $env:COMSOL_LICENSE
```

`LMUTIL_PATH` に `lmstat.exe` を直接指定している場合は、アプリは次の形を実行します。

```powershell
& $env:LMUTIL_PATH -a -c $env:COMSOL_LICENSE
```

手動で同じコマンドを実行し、`Users of COMSOL...` のような行が出るか確認してください。出ない場合は、`COMSOL_LICENSE` の `port@server`、ライセンスファイルパス、ファイアウォール、またはFlexNetサーバー側の状態を確認します。

## 主な環境変数(CLI モード)

設定ファイルに `servers` が無い場合のみ、以下の環境変数から単一サーバー構成として解釈します(複数サーバーは GUI または `config.json` の `servers` 配列で登録)。

| 変数 | 既定値 | 説明 |
| --- | --- | --- |
| `COMSOL_LICENSE` | 空 | `27000@server` などのライセンス指定。空の場合は `LM_LICENSE_FILE` または `lmutil` の既定値を使います。 |
| `LMUTIL_PATH` | `lmutil` | `lmutil.exe` のパス。 |
| `POLL_INTERVAL_SECONDS` | `60` | 定期取得の間隔。 |
| `LOG_DIR` | `data/logs` | JSONL/CSV ログの保存先。 |
| `FEATURE_FILTER` | 空 | Feature 名を絞る正規表現。例: `^(COMSOL|CADIMPORT|CFD)$` |
| `PORT` | `3100` | Web UI/API のポート。 |
| `HOST` | `127.0.0.1` | Web UI/API の待ち受けアドレス。 |
| `LOG_RAW` | `0` | `1` にすると `lmstat` の標準出力/標準エラーも JSONL に保存します。 |
| `SETTINGS_PATH` | `data/config.json` | GUI 設定の保存先(デスクトップアプリでは `%APPDATA%` 固定)。 |

## ログ形式

- `<ログフォルダ>/snapshots/YYYY-MM-DD.jsonl` — 1行1スナップショットの JSONL
- `<ログフォルダ>/usage.csv` — Feature 単位で追記する CSV

CLI モードの既定ログフォルダ `data/` は `.gitignore` 対象です。

## API

履歴系と取得系は `?server=<id|all>`(既定 `all`)でサーバーを絞り込めます。`serverId` を持たない旧形式のスナップショットは先頭サーバーのものとして扱われます。

| Method | Path | 説明 |
| --- | --- | --- |
| `GET` | `/api/status` | 実行状態とサーバーごとの現在値 (`servers[]`)、設定概要 |
| `GET` | `/api/current?server=` | 最新スナップショット(省略時は全サーバー分) |
| `GET` | `/api/history?limit=100&server=` | 直近ログ |
| `GET` | `/api/history/range?from=YYYY-MM-DD&to=YYYY-MM-DD&server=` | 期間内スナップショット |
| `GET` | `/api/history/aggregate?from=&to=&unit=day\|week\|month&server=` | 期間集計(all はサーバー別集計の合算) |
| `GET` | `/api/history/users?from=&to=&server=` | ユーザー別概算利用時間(all は Feature 名にサーバー名を接頭) |
| `GET` | `/api/history/export?from=&to=&server=` | 期間分の CSV ダウンロード |
| `GET` | `/api/config` | 保存済み設定と有効値 |
| `PUT` | `/api/config` | 設定の保存と即時反映(`servers` 配列を含む) |
| `POST` | `/api/collect?server=` | すぐに1回取得(省略時は全サーバー) |

## テスト

```powershell
npm.cmd test
```

## .env.example

```powershell
COMSOL_LICENSE=27000@license-server
LMUTIL_PATH=lmutil
POLL_INTERVAL_SECONDS=60
PORT=3100
HOST=127.0.0.1
LOG_DIR=data/logs
# 例: COMSOL系と主要モジュールだけに絞る場合
# FEATURE_FILTER=^(COMSOL|CADIMPORT|CFD)$
```

## ライセンス

このプロジェクトはMITライセンスで公開されています。詳細は[LICENSE](LICENSE)を参照してください。
