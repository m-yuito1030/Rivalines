# v3 の設計: 束 A 土台と DB

2027-01-01 作成。対象は要件 R-19・R-54・R-55・R-56・R-60([V3_REQUIREMENTS.md](../../V3_REQUIREMENTS.md))と企画書25・8・11([V3_PLAN.md](../../V3_PLAN.md))。
この文書は PS(プログラム設計)の成果物で、PG はこの順で PR を出す。テーブル名・列名は企画書25の「仮」をそのまま使う。

## 1. 対象と受け入れ条件

| R | 内容 | 受け入れ条件(要約) |
|---|---|---|
| R-19 | テストワールド用の仕組みを外す | `ACCOUNTS_FROM`・`SHARED_EXPORT_DIR` がなくても動き、画面は変わらない。次の版への書き出しもなくなる(Q-02) |
| R-54 | 3つの DB を1つにする | 行の数と6列の値が変わらない。写すのは1度だけで、再起動しても二重にならない。元のファイルは別名で14日残す。書き込みはすべてディスクを待つ。控えと管理のコマンドも1つのファイルを見る |
| R-55 | ファイルを DB に移す | 通報・運営の操作の記録・利用の集計・お知らせ・決算・小さな値が DB で読める。移したファイルは別名で14日残す。プライバシーポリシーも直す(Q-12) |
| R-56 | 新しいテーブルとグラフの期間 | 目標の達成・街のニュース・街の推移・お金の動きの明細のテーブルに6列がある。アカウントを消すと行も消える。株価と収支のグラフで30日・90日・180日を選べる |
| R-60 | 自宅の環境を v3 に置き換える | v2 のデータの控えから戻せる。置き換えたあと、develop-v3 に取り込むたびに入れられる |

あわせて、決定済みの Q-06 により、通信量の計測(`traffic.jsonl`)を止めて消す(この束の PR A1 で行う)。

## 2. 今のコードの構造(develop-v3 の f0d48ab で確かめた)

DB を開く仕組み
- `server/sqlite.ts`: `openDatabase(file, migrations, quick)` が1つのファイルを開き、`PRAGMA user_version` を手順の数として、足りない手順を順に当てる。`quick=true` は WAL と `synchronous=NORMAL`(ディスクを待たない)、`false` は `journal_mode=DELETE`(待つ)。`AUDIT`(6列の定義)、`SYSTEM=0`・`OPERATOR=-1`、`upsert()`、`transaction()`、`lockFolder()` もここにある。
- 手順の配列はファイルごとに別々にある: `accountStore.ts` の `MIGRATIONS`(3手順、`ACCOUNT`・`META`)、`chat.ts` の `MIGRATIONS`(`CHAT_MESSAGE` ほか)、`history.ts` の `MIGRATIONS`(3手順、`WORLD`・`RECORD_DAY`・`COMPANY_DAY`・`ROUTE`・`ROUTE_DAY`・`WEEKLY_RESULT`・`LEAVING_COMPANY`)。

それぞれのファイル
- `accounts.db`: `AccountStore`(`server/accountStore.ts`)。待つ書き込み。開けないとサーバーを止める(名前を取られないため)。次のアカウント番号は `accounts.nextid` というファイル(`idFile`)。`accounts.json` から移したときの元は `accounts.json.before-db` として残し、`KEEP_OLD_DAYS=14` で消す仕組みがすでにある。
- `chat.db`: `Chat`(`server/chat.ts`)。quick。開けなくてもゲームは動き、`alerts.notice` で知らせる。`CHAT_DAYS` で古い発言を消す。
- `history.db`: `HistoryDb.open()`(`server/history.ts`)。quick。開けなければ `null` で、記録を飛ばす。1日の締めに `COMPANY_DAY` ほかを1回のトランザクションで書く。`HISTORY_DAYS=180`(プライバシーポリシーと連動)。アカウントを消すと `LEAVING_COMPANY` に入れて、数日に分けて消す。

ファイルのままのもの(`server/index.ts` の起動の部分、`DATA = process.env.DATA_DIR`)
- 通報: `Reports`(`server/reports.ts`)が `reports.json` を丸ごと書き直す。最大500件、対応済みにすると消える。
- 運営の操作の記録: `recordAdmin()`(`server/auditLog.ts`)が `admin.jsonl` に1行ずつ足す。5MB を超えると `.1` に回して古い分を捨てる。
- 利用の集計: `Usage`(`server/usage.ts`)が `usage.json` に30秒ごと(`flush`)書く。日ごとの合計と、アカウントごとの記録。
- お知らせ: `Announcements`(`server/announcements.ts`)が `announcements.json` に書く。`target`(live・next・both)、`readOnly`、`exportFile`(次の版へ写す)を持つ。最新30件。
- 決算: `CompanyEconomy.reports`(`src/shared/sim/economy/economy.ts`)が `world.sav` の中に最新10期。株価 `stockHistory` は60日、1日ごとの収支 `history` は30日。経営の画面(`src/client/ui/financePanel.ts`)はこれを描く。
- 小さな値: `accounts.nextid`、`usage-report-sent`(`server/usageReport.ts`、Discord に送った日)、`stream-seen`(`server/watchdog.ts`。ファイルのまま残す)。
- 通信量: `TrafficMeter`(`server/traffic.ts`)を `index.ts` の640行あたりで2つ作り、1時間ごとに `traffic.jsonl` に足している。運営のコマンド `traffic` もある。

テストワールド用の仕組み
- `index.ts`: `ACCOUNTS_FROM`(66行)、`SHARED_EXPORT_DIR`(68行)、`ENV_NAME`。`Usage` は `!ACCOUNTS_FROM` のときだけ記録、`EmailVault` も同じ。`Announcements` は `ACCOUNTS_FROM` のとき読むだけ。
- `accounts.ts`: `followFrom`(読むだけのモード、`accounts.public.json` を読み、`profiles.json` に会社名などを持つ)と `exportTo`(`accounts.public.json` を書き出す)。
- `accountsExport.ts`: DB から `accounts.json` に書き戻す、DB より前の版に戻すための道具。

控えと配置
- `scripts/backup.sh`: データの置き場の `*.db` を、サーバーのイメージの中で `VACUUM INTO` で写し、`integrity_check` で確かめ、残りのファイルはそのまま写す。ファイルの数には依存していない。
- `scripts/home-deploy.sh`: 既定は `origin/develop-v2`、`HOME_DIR=~/projects/simulator-multi-rel`、`PROJECT=simulator-multi`、8092。データは compose のボリューム `v2-data`(実名 `simulator-multi_v2-data`)。

## 3. 変更の設計

### 3.1 R-19 テストワールドの仕組みを外す(PR A1)
- `index.ts` から `ACCOUNTS_FROM`・`SHARED_EXPORT_DIR` を消す。`Usage` と `EmailVault` は常に有効(公開中のワールドだけが記録する、という今の決まりは「ワールドは1つだけ」になるので自然に守られる)。
- `accounts.ts` から `followFrom`・`exportTo`・`overlay`(`profiles.json`)・`accounts.public.json` の読み書きを消す。会社名・自己紹介・色・最後の場所は、今も `ACCOUNT` の列にあるので失うものはない。
- `announcements.ts` から `readOnly`・`exportFile`・`NoticeTarget`(`next`・`both`)・`shownIn` を消す。古い記録の `target` は読み捨てる(`next` だけのお知らせは、公開中のワールドに出ないまま30件の上限で消えている前提。移すときに `target === 'next'` のものは移さない)。運営のコマンド `announce` の出す先の指定もなくす。
- `ENV_NAME` は `/api/status` の表示に使っているので値として残すが、`next` のときの分岐は消す。
- `accountsExport.ts` は消す(3.2 の「v2 に戻す」を参照)。
- 通信量の計測: `TrafficMeter`・`server/traffic.ts`・`traffic.test.ts`・運営のコマンド `traffic`・1時間ごとのログを消す。起動時にデータの置き場の `traffic.jsonl` があれば消す。`OPERATIONS.md` の表と節を直す。
- 企画書25の「ファイルのまま残すもの」にある `accounts.public.json`・`profiles.json` は、Q-02 の決定でなくなる。企画書の直しは末尾に書いた。
- `docs/ENVIRONMENTS.md` の41行目(残っている仕組みの説明)を消す。

### 3.2 R-54 DB を1つにする(PR A2)

ファイルと開き方
- 新しいファイルは `<data>/rivalines.db`(名前は仮)。`server/db.ts`(新規)が1度だけ開き、`AccountStore`・`Chat`・`HistoryDb` などに同じ `DatabaseSync` を渡す。今の各クラスはファイル名を受け取って自分で開いているので、受け取るものを DB に変える。
- 開き方は `journal_mode=WAL`・`synchronous=FULL`・`busy_timeout=1000`・`secure_delete=ON`。WAL で FULL にすると、毎回のコミットでディスクに書き終わるまで待つ(企画書25の「すべて待つ」)。`journal_mode=DELETE` より書き込みが少なく、読む側を止めない。
- `openDatabase()` の `quick` 引数はなくす。

手順(マイグレーション)を1本にする
- `rivalines.db` の手順の配列は `server/schema.ts`(新規)に1本だけ置く。1番目の手順は「v2 の3つのファイルの最後の形」を `CREATE TABLE` で並べたもの(今の各ファイルの最終形を写す。テーブル名・列・索引は変えない)。2番目以降に、この束と他の束で足すテーブルを並べる。
- 各ファイルにある今の `MIGRATIONS` は、古いファイルを最後の形に上げるためだけに残す(`legacy` と名前を変え、新しい手順は足さない)。
- 決まり(今と同じ): 出した手順は書き換えない、足すだけ。どのテーブルにも `AUDIT` の6列を付ける。`dbSchema.test.ts` を、`rivalines.db` の全テーブルに6列があることを調べる形に直す。

古い3つのファイルから写す(起動したときに1度だけ)
1. `rivalines.db` を開き、手順を当てる。
2. `META` に `MERGED_V2_DB`(値は写した時刻)があれば、何もしない。これが「1度だけ」の印。
3. ない場合、3つのファイルそれぞれについて、ある物だけ:
   - 今の `openDatabase(file, legacyMigrations)` で開いて最後の形まで上げ、`PRAGMA wal_checkpoint(TRUNCATE)` で -wal を本体に入れて閉じる。
   - `ATTACH DATABASE file AS old` し、テーブルごとに `INSERT INTO main.T SELECT * FROM old.T`(列の並びが同じことは1番目の手順で保証する)。`sqlite_sequence`(`CHAT_MESSAGE` の番号)も写す。
4. 3つ分の写しと `META.MERGED_V2_DB` の書き込みを、1つのトランザクションで行う。途中で落ちたら何も残らず、次の起動でやり直す。
5. 写したあと、テーブルごとに行の数を元と比べる。合わなければサーバーを止める(アカウントが欠けたまま動かさない。今の `accounts.json` からの移しと同じ考え)。
6. 合えば、元のファイルを `accounts.db.before-merge` のように別名にする(-wal・-shm も)。14日たったら消す。消す仕組みは `accountStore.ts` の `KEEP_OLD_DAYS` の掃除を `server/db.ts` に移して共通にする。
- 写したあと、元のファイルが残っていても(別名なので)二重には写らない。`MERGED_V2_DB` があるのに `accounts.db` という名前のファイルがあるときは、写さずに警告だけ出す(控えから戻した場合など。運営が手で片づける)。

DB が使えないとき
- `rivalines.db` が開けない、または写しで数が合わないときは、今の `accounts.db` と同じくサーバーを止める。アカウントのないまま動かすと、名前を取られるため。
- 開いたあとの、チャット・推移・記録の書き込みの失敗は、今と同じく記録して飛ばし、ゲームは止めない(`HistoryDb` の作り)。書き込みは各クラスの `try` の中で行う。
- 要件の「DB がなくてもゲームが動く」は、この2つで満たす: ゲームの計算は `world.sav` だけで行い、DB の書き込みの失敗ではゲームを止めない。開けないときにアカウントなしで動かすことはしない(今と同じ)。

書き込みの回数
- アカウントの保存(今の `save()`)と1日の締めは、今と同じく1回のトランザクション。
- 出来事ごとの書き込み(R-56 のお金の動きの明細、街のニュースなど)は、3.4 の方法でまとめて数秒ごとに書く。チャットの発言は今と同じく1件ずつ書く(発言の数は多くない)。ディスクを待つ回数は、1秒に1回を超えないことを PT で確かめる。

古い記録を消す
- テーブルごとの期限: `CHAT_MESSAGE` は今の `CHAT_DAYS`、`COMPANY_DAY` ほか推移は `HISTORY_DAYS=180`、`ADMIN_ACTION` は1年、`USAGE_DAY` と `GOAL_ACHIEVEMENT` は消さない、そのほかの新しいテーブルは180日。掃除は今の `history.sweep()` と `chat.purge()` を、`server/db.ts` の1つの掃除にまとめ、今と同じく1日に1回、少しずつ消す。

控えと管理のコマンド
- `scripts/backup.sh` はファイルの数に依存していないので、処理は変えない。説明の文を直し、`*.before-merge` は写さない(14日で消える古い物を控えに入れない)。
- `server/admin.ts` と `OPERATIONS.md`・`DEPLOY_VPS.md` のうち、`accounts.db`・`chat.db`・`history.db` を名指ししている所を `rivalines.db` に直す。
- `accountsExport.ts` は消す。v3 から v2 に戻すときは、更新の直前に取った控え(企画書12)から戻す。v3 で増えたアカウントや記録は戻らない。下の「確かめる点」の A-1。

### 3.3 R-55 ファイルから DB に移す(PR A3)

足すテーブル(`schema.ts` の手順2。どれも末尾に `AUDIT`)

| テーブル | 主な列 | 元 | 書くとき |
|---|---|---|---|
| `PLAYER_REPORT` | `REPORT_ID`(主キー)・`REPORTER_ID`・`REPORTER_NAME`・`TARGET_ID`・`TARGET_NAME`・`REASON_TEXT`・`REPORTED_AT`・`HANDLED_AT`・`HANDLED_BY` | `reports.json` | 通報が来たとき、対応したとき |
| `ADMIN_ACTION` | `ACTION_ID`(主キー)・`ACTED_AT`・`ACCESS_VIA`・`SOURCE_IP`・`ACTION_NAME`・`TARGET_TEXT`・`NOTE_TEXT`・`RESULT` | `admin.jsonl`・`.1` | 操作のたび |
| `USAGE_DAY` | `USAGE_DATE`(主キー)と、今の `Day` の項目を1列ずつ | `usage.json` の `days` | 今と同じ30秒ごと |
| `ACCOUNT_USAGE` | `ACCOUNT_ID`(主キー)・`LAST_CONNECTED_AT`・`PLAY_MS`・`FIRST_STOP_AT` など今の `PlayerUse` の項目 | `usage.json` の `players` | 今と同じ30秒ごと |
| `ANNOUNCEMENT` | `ANNOUNCEMENT_ID`(主キー)・`POSTED_AT`・`TITLE_TEXT`・`BODY_TEXT`・`TITLE_EN`・`BODY_EN`・`FORCE_FLAG` | `announcements.json` | 書いたとき、消したとき |
| `FINANCIAL_REPORT` | `WORLD_ID`・`COMPANY_ID`・`FISCAL_PERIOD`(主キー3つ)と、今の `FiscalReport` の項目 | `world.sav` の `reports` | 決算のたび |

- 小さな値は今ある `META` に入れる: `NEXT_ACCOUNT_ID`(`accounts.nextid`)、`USAGE_REPORT_SENT_DAY`(`usage-report-sent`)。
- 列の名前はアッパースネークケースで、実装のときに今のファイルの項目と1対1に決める(`usage.ts` の `Day` と `PlayerUse`、`economy.ts` の `FiscalReport` の項目をそのまま列にする)。
- 6列がなかった行の値(企画書25の決まり): 作成者・更新者は分かればそのアカウント(通報は通報した人、利用の集計はそのアカウント)、分からなければ `SYSTEM`。運営の操作の記録は `OPERATOR`。作成時刻は元の日時(`at`)、なければ写した時刻。更新回数0、削除フラグ0。
- 写し方は 3.2 と同じく、起動のときに1度だけ。印は `META` の `MOVED_FILES_V3`。写したファイルは `reports.json.moved` のように別名にして14日で消す。決算は `world.sav` から写すのではなく、`FINANCIAL_REPORT` に行がない会社だけ、起動したときの `reports` の10期分を入れる。

動きの変わる所
- 通報: 対応済みにしても消さず、`HANDLED_AT`・`HANDLED_BY` を入れる。運営の一覧は未対応だけを出す(今と同じ見え方)。500件の上限はなくし、期限で消す(180日・仮。末尾の A-2)。アカウントを消したときの「その人への通報を消す」は今と同じ(`DELETE`)。
- 運営の操作の記録: 5MB で回すのをやめ、1年で消す。パスワードと鍵は今までどおり書かない。DB に書けないときは、今と同じくサーバーのログ(`console.log`)には残る。
- お知らせ: 最新30件の上限は表示だけにし、DB からは消さない(期限180日)。ファイルの `mtime` を見て読み直す仕組みはなくし、DB を1度読んで覚える。次の版への写しは作らない(Q-02)。
- 決算: `world.sav` の10期分はそのまま(ゲームの計算と DB がないときの表示に使う)。経営の画面の決算の表は、DB があれば `FINANCIAL_REPORT` から出し、10期より古い期も見られる。

プライバシーポリシー(Q-12)
- `public/privacy.html`・`privacy.en.html` の、運営の操作の記録の保管(大きさで捨てる → 1年で消す)と、お知らせ・通報の保管の書き方を直す。`server/legal.test.ts` の確かめも合わせる。
- 文は [JAPANESE_RULES.md](../../JAPANESE_RULES.md) の手順で書き、記録を `docs/japanese-review/` に残す。

### 3.4 R-56 新しいテーブルとグラフの期間(PR A4)

足すテーブル(`schema.ts` の手順3。どれも `WORLD_ID` と末尾に `AUDIT`)

| テーブル | 主な列 | 使う束 | 消す |
|---|---|---|---|
| `GOAL_ACHIEVEMENT` | `WORLD_ID`・`COMPANY_ID`・`GOAL_ID`(主キー3つ)・`ACHIEVED_AT`・`GAME_DAY` | J(目標) | 消さない。アカウントを消したら消す |
| `TOWN_NEWS` | `NEWS_ID`(主キー)・`WORLD_ID`・`GAME_TICK`・`TOWN_ID`・`TILE_X`・`TILE_Y`・`NEWS_KIND`・`NEWS_TEXT` | H(街) | 180日 |
| `TOWN_DAY` | `WORLD_ID`・`TOWN_ID`・`GAME_DAY`(主キー3つ)・`POPULATION`・`TOWN_TIER` | H(街) | 180日 |
| `MONEY_ENTRY` | `ENTRY_ID`(主キー)・`WORLD_ID`・`COMPANY_ID`・`GAME_TICK`・`ENTRY_KIND`・`AMOUNT`・`COUNTERPART_ID`・`NOTE_TEXT` | E(お金)・B(返金)・I(踏切の事故) | 180日。アカウントを消したら消す |

- `NEWS_TEXT` は、記事の種類と引数(JSON)を入れる。画面の文は9言語で、表示のときに作る(今の `TownNews` と同じ考え)。
- `MONEY_ENTRY` の `ENTRY_KIND` は文字の決まった値(`property_buy`・`property_sell`・`hire`・`training`・`crossing_accident`・`refund` など)。10分ごとの運行費・給料は1件ずつ書かず、1日の締めで `daily_running` のような合計の行を1件ずつ書く(企画書25)。

ゲームから記録を渡す仕組み(他の束が使う)
- `src/shared/sim/records.ts`(新規): `RecordEvent` の型(`goal`・`townNews`・`townDay`・`money` の4種)と、`Simulation` が持つ小さな列 `sim.records.push(e)`。ゲームの計算は DB を知らない。
- サーバーは2秒ごと(仮)に `sim.records.drain()` で取り出し、1回のトランザクションで書く(`server/records.ts`、新規)。1日の締めの書き込みは、今の `HistoryDb` の締めと同じトランザクションに入れる。
- 誰も取り出さないとき(1人で遊ぶ画面の中のゲームなど)に増え続けないよう、列は1,000件(仮)で古い物から捨てる。列は `world.sav` に保存しない。サーバーが落ちたら、最後の数秒の明細は消える(ゲームの状態は `world.sav` にあるので、計算は変わらない)。
- 他の束は `sim.records.push()` を呼ぶ1行を足すだけにする。テーブルへの書き方はこの束が持つ。

アカウントを消したとき
- `HistoryDb.forget()` の「数日に分けて消す」に、`GOAL_ACHIEVEMENT`・`MONEY_ENTRY`・`FINANCIAL_REPORT`・`ACCOUNT_USAGE` を足す。`PLAYER_REPORT` と `ADMIN_ACTION` は運営の記録なので、今の通報と同じく「その人への通報」だけ消し、操作の記録は期限まで残す(今の `admin.jsonl` と同じ)。

グラフの期間(株価と1日ごとの収支)
- 通信を足す: `ClientMsg` に `{ type: 'companyHistory'; req: number; days: 30 | 90 | 180 }`、`ServerMsg` に `{ type: 'companyHistory'; req: number; rows: { day: number; stock: number; revenue: number; cost: number }[] }`。自社の分だけを返す。1回の答えは180行まで(数 KB)。
- サーバーは `COMPANY_DAY` から `WORLD_ID` と `COMPANY_ID` で引く。主キーが `(WORLD_ID, COMPANY_ID, GAME_DAY)` なので索引は足さない。
- 画面(`financePanel.ts`)は期間の切り替えを出し、押したときだけ問い合わせる。答えが来るまでと、DB がない・答えがないときは、今の `stockHistory`(60日)・`history`(30日)で描く。
- `protocol.ts` は束 D が持つので、この束は型を2行足すだけにし、PR に「通信を変えた」と書く。経営の画面の作り直し(束 D の R-21)より前に出すときは、今の `financePanel.ts` に期間の切り替えを付け、R-21 でそのまま移してもらう。

### 3.5 R-60 自宅の環境を v3 に置き換える(PR A5)
- 置き換えは、PG で v3 が最初に動くようになってから行う(R-60)。それまでは今の自宅は v2 のまま。
- compose のデータのボリュームは、v3 では `v3-data` にする(`docker-compose.yml` の `v2-data` を `v3-data` に)。v2 のボリューム `simulator-multi_v2-data` には手を付けず、それを v2 の控えとして残す。
- `scripts/home-deploy.sh` を直す:
  - 既定の枝を `origin/develop-v3` にする。
  - `v3-data` がまだないときだけ、`v2-data` の中身を `v3-data` に写す(`docker run --rm -v ...:/from -v ...:/to alpine cp -a`)。写す前にサーバーを止め、写したあと起動する。v3 のサーバーは、写した3つのファイルを 3.2 の手順で1つにまとめる。
  - 写す前に、今までどおり `backup.sh` の控えも取る。
- v2 に戻すとき: v2 のタグを取り出し、`v2-data` を使う compose で起動する。v3 で増えた分は戻らない。手順を `docs/ENVIRONMENTS.md` に書く。
- 配信は公開サーバーを映しているので、自宅の置き換えの影響はない。
- 置き換えたあとは、develop-v3 に取り込むたびに、許可なしで `home-deploy.sh` を走らせてよい(Q-03 の決定)。

## 4. 毎 tick の処理と負荷
- 毎 tick の処理は増やさない。増えるのは `sim.records.push()`(出来事が起きたときだけ、配列に1つ足す)だけ。
- DB の書き込みは、2秒ごとのまとめ書き、30秒ごとの利用の集計、1日の締め、アカウントの保存、チャット、運営の操作だけ。どれも tick の外(タイマー)で行う。
- `synchronous=FULL` でディスクを待つ回数が増える。PT で、2秒ごとのまとめ書きを含めて1秒に1回を超えないことと、1日の締めのトランザクションの時間を、変更の前後で測って PR に書く(`server/loadtest.ts` を使う)。
- 通信は `companyHistory` の問い合わせが増えるだけ(押したときだけ)。毎 tick の差分には何も足さない。
- 通信量の計測をなくすので、送るたびの計測の処理が減る。

## 5. 9言語の文
- この束で画面に出る新しい文は、グラフの期間の切り替え(「30日」「90日」「180日」と見出し)と、DB をまとめたときの運営向けの警告(日本語のみ、サーバーのログ)。
- 画面の文は [I18N.md](../../I18N.md) のとおり9言語に入れる。日本語は JAPANESE_RULES の手順で決める。
- テストワールドの記述を外すので、マニュアル・9言語の文に `next` のお知らせの説明があれば外す(`i18n.test.ts` で残りがないことを確かめる)。

## 6. テストの項目

PT(単体テスト)
| ID | 内容 |
|---|---|
| PT-A-01 | `ACCOUNTS_FROM`・`SHARED_EXPORT_DIR` を設定しなくても `Accounts`・`Announcements`・`Usage` が今と同じに動く(登録・ログイン・お知らせ・利用の集計) |
| PT-A-02 | 起動時に `traffic.jsonl` があれば消え、`traffic` のコマンドがない |
| PT-A-03 | v2 の3つのファイル(テスト用に今の手順で作った物。-wal が残った状態を含む)から `rivalines.db` に写し、テーブルごとの行の数と6列の値が元と同じ |
| PT-A-04 | 写したあと再起動しても二重に写らない(`META.MERGED_V2_DB`)。写しの途中で例外が起きると何も残らず、次の起動でやり直せる |
| PT-A-05 | 元のファイルが `.before-merge` になり、14日より古い物は消え、新しい物は残る |
| PT-A-06 | 写したあと行の数が合わないときは、サーバーが起動しない(例外) |
| PT-A-07 | `rivalines.db` の全テーブルに6列がある(`dbSchema.test.ts` を直した物) |
| PT-A-08 | 出した手順を書き換えていない(手順の文の控えと比べる、今の仕組みと同じ) |
| PT-A-09 | チャット・推移の書き込みが失敗しても例外がゲームに出ない |
| PT-A-10 | `reports.json`・`admin.jsonl`(`.1` を含む)・`usage.json`・`announcements.json`・`accounts.nextid`・`usage-report-sent` を写し、内容が DB で同じに読める。6列の値が決まりどおり |
| PT-A-11 | 通報を対応済みにすると `HANDLED_AT` が入り、一覧から消え、行は残る |
| PT-A-12 | 運営の操作の記録が1年より古い物から消える。パスワード・鍵が書かれない(今のテストを写す) |
| PT-A-13 | お知らせの `target === 'next'` の物は移らない |
| PT-A-14 | 決算を締めると `FINANCIAL_REPORT` に1行増え、11期目より古い期も読める |
| PT-A-15 | `sim.records` に入れた4種の出来事が、まとめ書きで各テーブルに入る。1,000件を超えると古い物から捨てる |
| PT-A-16 | アカウントを消すと、`GOAL_ACHIEVEMENT`・`MONEY_ENTRY`・`FINANCIAL_REPORT`・`ACCOUNT_USAGE` の行も消える |
| PT-A-17 | `companyHistory` が 30・90・180 日で正しい行数を返し、他社の行を返さない。DB がないときは空の答えになり、画面は `stockHistory` で描く |
| PT-A-18 | まとめ書きのディスク待ちが1秒に1回を超えない(書き込みの回数を数える) |

IT(結合テスト)
| ID | 内容 |
|---|---|
| IT-A-01 | v2 の自宅のデータの控え(`simulator-multi_v2-data` の写し)で v3 のサーバーを起動し、アカウントでログインでき、チャットの履歴・会社の推移・通報・お知らせ・利用の集計が今と同じに見える |
| IT-A-02 | 同じ控えで2回続けて起動し、行の数が変わらない |
| IT-A-03 | `scripts/backup.sh` が `rivalines.db` を写し、`integrity_check` が ok、`*.before-merge` が入っていない。その控えから起動できる |
| IT-A-04 | `home-deploy.sh` で v3 を入れると `v3-data` が作られ、`v2-data` は変わらない。v2 のタグと `v2-data` で戻すと、v2 が元のデータで動く |
| IT-A-05 | 経営の画面で株価のグラフの期間を切り替えられ、180日分が出る(早送りで200日進めたワールド) |
| IT-A-06 | 運営の画面(`server/adminUi`)と運営のコマンドが、通報・お知らせ・記録・利用の集計を今と同じに出す |

## 7. PG の PR の分け方

| 順 | PR | 内容 | 主に触るファイル | 他の束と重なる所 |
|---|---|---|---|---|
| 1 | A1 | R-19 と通信量の計測を外す | `server/index.ts`・`accounts.ts`・`announcements.ts`・`usage.ts`・`accountsExport.ts`(削除)・`traffic.ts`(削除)・`admin.ts`・`docs/OPERATIONS.md`・`ENVIRONMENTS.md` | `server/index.ts` は束 K の R-53 があとで触る(A1 を先に出す) |
| 2 | A2 | R-54 DB を1つにする | `server/sqlite.ts`・`db.ts`(新規)・`schema.ts`(新規)・`accountStore.ts`・`chat.ts`・`history.ts`・`index.ts`・`scripts/backup.sh`・`dbSchema.test.ts`・`docs/OPERATIONS.md`・`DEPLOY_VPS.md` | なし(`server/` の DB はこの束だけが触る) |
| 3 | A3 | R-55 ファイルを DB に移す、プライバシーポリシー | `server/reports.ts`・`auditLog.ts`・`usage.ts`・`usageReport.ts`・`announcements.ts`・`accounts.ts`・`schema.ts`・`public/privacy*.html`・`legal.test.ts` | `economy.ts` の決算に書く1行(束 E・B も触る。1行だけ足すと PR に書く) |
| 4 | A4 | R-56 新しいテーブル、記録を渡す仕組み、グラフの期間 | `src/shared/sim/records.ts`(新規)・`simulation.ts`(列を持つ数行)・`server/records.ts`(新規)・`history.ts`・`schema.ts`・`protocol.ts`(型2つ)・`financePanel.ts` | `protocol.ts`(束 D が持つ)、`simulation.ts`(多くの束)、`financePanel.ts`(束 D の R-21 が作り直す)。どれも数行だけ |
| 5 | A5 | R-60 自宅の置き換え | `scripts/home-deploy.sh`・`docker-compose.yml`(ボリューム名)・`docs/ENVIRONMENTS.md` | `docker-compose.yml` は束 M(配信)は別ファイル(`stream/compose.yml`)なので重ならない |

- A1 と A2 は並行して作れるが、`server/index.ts` が重なるので A1 を先に取り込む。A3 は A2 のあと、A4 は A2 のあと(A3 と並行できる。`schema.ts` の手順の番号だけ、先に取り込んだ方に合わせる)。A5 は、PG で最初に動く物ができたとき(A2 を含む)に出す。
- 他の束への約束: 他の束は記録を `sim.records.push()` で渡すだけにし、テーブルを足したいときは束 A の `schema.ts` に手順を足す PR を出す(足すだけ、書き換えない)。

## 8. リスク
- 1つのファイルにまとめると、ファイルが壊れたときにアカウントとチャット・推移が一度に使えなくなる。毎日の控え(`backup.sh`、`integrity_check` 付き)を今までどおり取り、IT-A-03 で控えからの起動を確かめる。
- `synchronous=FULL` で、チャットと推移の書き込みも待つようになる。遅い SD カードや VPS のディスクで締めが長くなる恐れがある。PT-A-18 と 4 の測定で前後を比べ、長くなりすぎる場合は、まとめ書きの間隔を延ばす(待つ回数を減らす)。
- 古いファイルの写しは公開中のワールドで1度しか起きない。IT-A-01 を、公開サーバーの最新の控えでも行う(公開の条件の「v2 のワールドの控えを読み込み」と一緒に)。

## 9. ユーザーに確かめる点
- A-1 `accountsExport.ts`(DB からファイルに書き戻して、前の版に戻す道具)をなくし、v3 から v2 に戻すときは更新の直前の控えから戻す形でよいか。推奨: なくす。v3 の DB を v2 の3つのファイルに分け直す道具は作らない(戻すのは公開の直後の失敗のときだけで、控えから戻せば足りる)。
- A-2 通報の保管の期限。今は最大500件で古い物から捨てている。推奨: 対応済みの物を含めて180日で消す(推移と同じ)。プライバシーポリシーにも書く。

## 10. 要件・企画書の直しが要る所(この PR では直さない)
- 企画書25の「ファイルのまま残すもの」の `accounts.public.json`・`profiles.json` と、「お知らせ」の「次の版のワールドへは、ファイルに書き出して渡す」は、Q-02 の決定でなくなる。企画書を直す PR で消す。
- 企画書25の「ファイルのまま残すもの」の `traffic.jsonl` は、Q-06 の決定で「v3 で止めて消す」になった。
- R-54 の受け入れ条件「DB がなくてもゲームが動く」は、5の「開けないときはサーバーを止める(アカウントのため)」と合わない。3.2 の「DB が使えないとき」の読み方(開いたあとの書き込みの失敗でゲームを止めない)に直す。
- R-55 の触るファイルの `accountsExport.ts` は、A1 で消すので外す。
