# v3 の設計: 束 A 土台と DB

- 作成: 2027-01-01
- 対象: 要件 R-19・R-54・R-55・R-56・R-60([V3_REQUIREMENTS.md](../../V3_REQUIREMENTS.md))、企画書25・8・11([V3_PLAN.md](../../V3_PLAN.md))
- 束をまたぐ約束: [00-interfaces.md](00-interfaces.md)。食い違ったときは、00-interfaces.md を正本にする。

この文書は PS(プログラム設計)の成果物で、PG はこの順で PR を出す。テーブル名・列名は企画書25の「仮」をそのまま使う。
同じ日のうちに、00-interfaces.md の10章「束 A」の項目(1〜33)と11章のユーザーの決定に合わせて直した。どの項目をどこで扱ったかは、末尾の11章の表にまとめた。

## 1. 対象と受け入れ条件

| R | 内容 | 受け入れ条件(要約) |
|---|---|---|
| R-19 | テストワールド用の仕組みを外す | `ACCOUNTS_FROM`・`SHARED_EXPORT_DIR` がなくても動き、画面は変わらない。次の版への書き出しもなくなる(Q-02) |
| R-54 | 3つの DB を1つにする | 行の数と6列の値が変わらない。写すのは1度だけで、再起動しても二重にならない。元のファイルは別名で14日残す。書き込みはすべてディスクを待つ。控えと管理のコマンドも1つのファイルを見る。DB の扱いは 3.2 の「DB が使えないとき」の読み替えに従う |
| R-55 | ファイルを DB に移す | 通報・運営の操作の記録・利用の集計・お知らせ・決算・小さな値が DB で読める。移したファイルは別名で14日残す。プライバシーポリシーも直す(Q-12) |
| R-56 | 新しいテーブルとグラフの期間 | 目標の達成・シナリオの完了・街のニュース・街の推移・お金の動きの明細のテーブルに6列がある。アカウントを消すと行も消える。株価と収支のグラフで30日・90日・180日を選べる |
| R-60 | 自宅の環境を v3 に置き換える | v2 のデータの控えから戻せる。置き換えたあと、develop-v3 に取り込むたびに入れられる |

あわせて、決定済みの Q-06 により、通信量の計測(`traffic.jsonl`)を止めて消す(PR A1)。

## 2. 今のコードの構造(develop-v3 の f0d48ab で確かめた)

DB を開く仕組み
- `server/sqlite.ts`
  - `openDatabase(file, migrations, quick)` が1つのファイルを開く。`PRAGMA user_version` を手順の数として使い、足りない手順を順に当てる。
  - `quick=true` は WAL と `synchronous=NORMAL` で、ディスクを待たない。`false` は `journal_mode=DELETE` で、待つ。
  - ほかに、`AUDIT`(6列の定義)、`SYSTEM=0`・`OPERATOR=-1`、`upsert()`、`transaction()`(`BEGIN IMMEDIATE` で、入れ子にできない)、`lockFolder()` がある。
- 手順の配列は、ファイルごとに別々にある。
  - `accountStore.ts` の `MIGRATIONS`: 3手順。`ACCOUNT`・`META` を作る。
  - `chat.ts` の `MIGRATIONS`: `CHAT_MESSAGE` などを作る。
  - `history.ts` の `MIGRATIONS`: 3手順。`WORLD`・`RECORD_DAY`・`COMPANY_DAY`・`ROUTE`・`ROUTE_DAY`・`WEEKLY_RESULT`・`LEAVING_COMPANY` を作る。

それぞれのファイル
- `accounts.db`(`AccountStore`、`server/accountStore.ts`)
  - 書き込みはディスクを待つ。開けないとサーバーを止める(名前を取られないため)。
  - 次のアカウント番号は、`META` の `next_id` にある(138・184・206行)。`accounts.nextid`(`idFile`、111行)も書いているが、`META` のほうが正。
  - `accounts.json` から移したとき、元は `accounts.json.before-db` として残し、`KEEP_OLD_DAYS=14` で消す。`accounts.json` には置き書き(`NOTE`、43行)が残る。
- `chat.db`(`Chat`、`server/chat.ts`)
  - 書き込みは quick。開けなくてもゲームは動き、`alerts.notice` で知らせる。
  - `CHAT_DAYS` より古い発言を消す。
- `history.db`(`HistoryDb.open()`、`server/history.ts`)
  - 書き込みは quick。開けなければ `null` になり、記録を飛ばす。
  - 1日の締め(`onDayClosed(day, routes)`)に `COMPANY_DAY` などを1回のトランザクションで書く。
  - 期限は `HISTORY_DAYS=180`(プライバシーポリシーと連動)。
  - アカウントを消すと `LEAVING_COMPANY` に入れ、数日に分けて消す。

ファイルのままのもの(`server/index.ts` の起動の部分、`DATA = process.env.DATA_DIR`)
- 通報: `Reports`(`server/reports.ts`)が `reports.json` を丸ごと書き直す。最大500件で、対応済みにすると消える。
- 運営の操作の記録: `recordAdmin()`(`server/auditLog.ts`)が `admin.jsonl` に1行ずつ足す。5MB を超えると `.1` に回し、古い分を捨てる。
- 利用の集計: `Usage`(`server/usage.ts`)が `usage.json` に30秒ごと(`flush`)に書く。
  - `Day`: 日ごとの合計。数のほかに、入口ごとの数 `sources` と時間ごとの `hourVisits`・`hourPeak` を持つ。
  - `PlayerUse`: アカウントごとの記録。`lastAt`、`playSec`(秒)、`firstStopAt`、`signedAt`、`firstRouteAt` を持つ。
- お知らせ: `Announcements`(`server/announcements.ts`)が `announcements.json` に書く。最新30件。
  - `target`(live・next・both)、`readOnly`、`exportFile`(次の版へ写す)を持つ。
- 決算: `CompanyEconomy.reports`(`src/shared/sim/economy/economy.ts`)として `world.sav` の中に最新10期ある。
  - 株価 `stockHistory` は60日、1日ごとの収支 `history` は30日分ある。経営の画面(`src/client/ui/financePanel.ts`)はこれを描く。
  - 外への知らせ方として、`Simulation.onFiscalClose` がある(simulation.ts:617-620)。
- 小さな値
  - `usage-report-sent`(`server/usageReport.ts`): Discord に送った日。
  - `stream-seen`(`server/watchdog.ts`): ファイルのまま残す。
- 通信量: `index.ts` の640行あたりで `TrafficMeter`(`server/traffic.ts`)を2つ作り、1時間ごとに `traffic.jsonl` に足している。運営のコマンド `traffic` と、運営の画面のサーバーの欄(`server/adminUi/admin.js` の170・435行)がこれを使う。

テストワールド用の仕組み
- `index.ts`
  - 環境変数: `ACCOUNTS_FROM`(66行)、`SHARED_EXPORT_DIR`(68行)。
  - `ENV_NAME === 'next'` のときに使う物: `preview`(59行)、`editions(preview)`(60行、`releaseNews.ts:912`)、`/api/status` の `accountsFollowed`(868行)。
  - `Usage` と `EmailVault` は、`!ACCOUNTS_FROM` のときだけ有効。
  - `Announcements` は、`ACCOUNTS_FROM` があると読むだけになる。
- `src/client/main.ts:775`: 次の版の表示の分岐。
- `accounts.ts`
  - `followFrom`: 読むだけのモード。`accounts.public.json` を読み、会社名などを `profiles.json` に持つ。
  - `exportTo`: `accounts.public.json` を書き出す。
- `accountsExport.ts`: DB から `accounts.json` に書き戻す道具。DB より前の版に戻すときに使う。
- `server/adminUi/admin.js:351`: お知らせを出すときに `target: 'both'` を送っている。

控えと配置
- `scripts/backup.sh`
  - データの置き場の `*.db` は、サーバーのイメージの中で `VACUUM INTO` で写し、`integrity_check` で確かめる。残りのファイルはそのまま写す。
  - 除外の正規表現は30行。
- `scripts/home-deploy.sh`
  - 既定は `origin/develop-v2`、`HOME_DIR=~/projects/simulator-multi-rel`、`PROJECT=simulator-multi`、ポートは 8092。
  - データは compose のボリューム `v2-data`(実名は `simulator-multi_v2-data`)。

## 3. 変更の設計

### 3.0 土台の骨組み(PR A0)

ほかの束が最初から使う口だけを、DB より先に出す(PM 決定 2027-01-01)。これがないと、B1・E1・H3 などが A4 を待ち、A4 が H3 を待つ形で順番が回ってしまうため。A0 は前提なしで、v3 の PR のいちばん最初に出す。

- `src/shared/sim/events.ts`(新規): `SimBus`(`on`・`emit`)と、何もしない `NULL_BUS`。`Simulation` のコンストラクタの最初で `sim.bus` を作り、束ごとの `bus.on` の登録をまとめる関数 `registerBusHandlers(sim)` の場所を1か所作る。
- `src/shared/sim/records.ts`(新規): `RecordEvent` の型(`money`・`goal`・`scenario`・`townNews`)と、`sim.records`(`push(e)`・`drain()`・`enabled`)。`enabled` は既定で false。取り出さないまま 50,000 件を超えたら、ログに出して古い物から捨てる。
- サーバー(`server/index.ts`)は2秒ごと(仮)に `drain()` で取り出す。DB への書き込みがつながるまで(A4 まで)は、取り出した物を捨てるだけにする。
- 会社の明細の口: `Simulation` が会社を作るとき・読み込むときに `company.ledger` を付ける数行(`simulation.ts`)と、`Company.detail(entryKind, amount, opts?)` の口(`economy.ts`。`ledger` を呼ぶだけ)。束 E の E1 までは、`records` に積むだけで、分類の表(`CAT_CLASS`)とは結び付けない。分類の表は E1 で入る。
- 最後のログインの値の置き場: `server/usage.ts` に `usage.lastDay(id)`(`PlayerUse.lastAt` から日の番号を返す)。`sim.setLastLogin`・`isProtected` の本体と、会社がつないだとき・1日の締めの前の呼び出しは束 H の H3。起動したときに全アカウント分を入れる呼び出しは A4(PM 決定)。
- 1日の締めの枠: 00-interfaces.md 6章の15段を、`simulation.ts` の0時の締めに、段ごとの呼び出しの場所として並べる(中身は各束が自分の段に足す。今ある処理は今の段に移すだけで、順番も値も変えない)。`DayClose` の型(`{ day, routes, companies, towns, fiscal }`)を `records.ts` に置き、15番で `close` を作って任意のフック `onDayClose?(close)` を呼ぶ。今の `onDayClosed(day, routes)`・`onFiscalClose` はそのまま残し、切り替えと廃止は A4 で行う。
- 締めの11番の `dayMetrics`(PM 決定): 会社ごとの純資産などを1回だけ計算し、週間ランキング(12番)・決算(14番)・`DayClose.companies`(15番)に渡す処理を A0 で作る。今の3か所(`endOfDay` の `updateCreditAndStock`、政府の区分け、決算)の計算は、この値か前日の値を使う形に替える(00-interfaces.md 6章)。値は今と同じになることを PT-A-33 で確かめる。
- 締めの順番を確かめる PT(PT-A-33): 段ごとに印を記録する受け手を付け、1日の締めで1〜15番がこの順に1回ずつ呼ばれること、区切りと締めが同じ tick の会社でも区切りが先になることを確かめる。各束は自分の段に処理を足したら、この PT の期待値を変えずに通す。
- 起動の順番(records を有効 → 更新 → 保存 → `drain()`)の形は、束 B の B1 が A0 のあとに作る。DB 側の中身(`drain()` を DB に書く、起動したときの `setLastLogin`)は A4 で入れる(3.4)。
- 触るファイル: `src/shared/sim/events.ts`・`records.ts`(新規)、`simulation.ts`(`bus`・`records`・`ledger` の数行、締めの15段の枠、11番の `dayMetrics`、`DayClose`)、`economy.ts`(`ledger`・`detail` の口だけ)、`server/index.ts`(2秒ごとの `drain()`)、`server/usage.ts`(`lastDay`)、テスト。

### 3.1 R-19 テストワールドの仕組みを外す(PR A1)

`index.ts` と `accounts.ts`
- `index.ts` から `ACCOUNTS_FROM`・`SHARED_EXPORT_DIR` を消す。
- `Usage` と `EmailVault` は常に有効にする。ワールドは1つだけになるので、「公開中のワールドだけが記録する」という今の決まりは、そのまま守られる。
- `accounts.ts` から次の物を消す。
  - `followFrom`・`exportTo`
  - `overlay`(`profiles.json`)
  - `accounts.public.json` の読み書き
- 会社名・自己紹介・色・最後の場所は、今も `ACCOUNT` の列にあるので、消しても失う物はない。

お知らせ
- `announcements.ts` から次の物を消す。
  - `readOnly`・`exportFile`
  - `NoticeTarget`(`next`・`both`)と `shownIn`
- 古い記録の `target` は読み捨てる。A3 で DB に移すとき、`target === 'next'` の物は移さない。
- 運営のコマンド `announce` で出す先を指定する仕組みと、`admin.js:351` の `target: 'both'` もなくす。

`ENV_NAME` の `next` の分岐(項目31)
- 次の物を消す。
  - `preview` と `editions(preview)` の引数(`editions()` は常に公開済みの版だけを返す)
  - `/api/status` の `accountsFollowed`
  - `src/client/main.ts:775` の分岐
- `ENV_NAME` は `/api/status` の表示に使っているので、値としては残す。

書き戻しの道具(項目32、ユーザー決定)
- `accountsExport.ts` を消す。
- v3 から v2 に戻すときは、更新の直前に取った控え(企画書12)から戻す。v3 で増えたアカウントや記録は戻らない。
- `*.before-merge`(3.2)は、時間がたつと中身が古くなる。戻す元としては使えない。`OPERATIONS.md` にもそう書く。

通信量の計測
- 次の物を消す。
  - `TrafficMeter`・`server/traffic.ts`・`traffic.test.ts`
  - 運営のコマンド `traffic` と、1時間ごとのログ
  - 運営の画面のサーバーの欄の通信量(`admin.js` の `serverTraffic`、170・435行)
- 起動したとき、データの置き場に `traffic.jsonl` があれば消す。
- `OPERATIONS.md` の表と節を直す。

文書
- `auditLog.ts` は、ROUTINE の一覧から `traffic` を外す(項目20)。
- `docs/ENVIRONMENTS.md` の41行目(残っている仕組みの説明)を消す。
- 企画書25の「ファイルのまま残すもの」の `accounts.public.json`・`profiles.json` は、Q-02 の決定でなくなる。企画書の直しは10章に書いた。

### 3.2 R-54 DB を1つにする(PR A2)

ファイルと開き方
- 新しいファイルは `<data>/rivalines.db`(名前は仮)。
- 開くのは `server/db/open.ts`(新規)で、1度だけ開く。`AccountStore`・`Chat`・`HistoryDb` などには同じ `DatabaseSync` を渡す。
  - 今の各クラスは、ファイル名を受け取って自分で開いている。受け取る物を、開いた DB に変える。
- 開き方は `journal_mode=WAL`・`synchronous=FULL`・`busy_timeout=1000`・`secure_delete=ON`。
  - WAL のまま FULL にすると、コミットのたびにディスクに書き終わるまで待つ(企画書25の「すべて待つ」)。
  - `journal_mode=DELETE` より書き込みが少なく、読む側を止めない。
- `openDatabase()` の `quick` 引数はなくす。

1つの接続をみんなで使う決まり(項目22)
- 開くのも閉じるのも `open.ts` だけで、閉じるのはサーバーを止めるときの最後の1回。各クラスは `close()` で DB を閉じない(自分の準備した文だけを片づける)。
- `transaction()` は入れ子にしない。外のトランザクションの中から呼ばれたら(`db.isTransaction` が true)、`SAVEPOINT` に切り替える。PT-A-19 で確かめる。
- 古いファイルからの写しは、`lockFolder()` でデータの置き場を押さえたあとに行う。

手順(マイグレーション)を1本にする
- `rivalines.db` の手順の配列は、`server/db/schema.ts`(新規)に1本だけ置く。
  - 1番目の手順は、「v2 の3つのファイルの最後の形」を `CREATE TABLE` で並べたもの。今の各ファイルの最終形を写し、テーブル名・列・索引は変えない。
  - 2番目以降に、この束と、ほかの束で足すテーブルを並べる。
- 各ファイルにある今の `MIGRATIONS` は、古いファイルを最後の形に上げるためだけに残す。名前を `legacy` に変え、新しい手順は足さない。
- 決まりは今と同じ。出した手順は書き換えず、足すだけ。どのテーブルにも `AUDIT` の6列を付ける。
- 手順の番号は、develop-v3 に取り込む直前に、最新の develop-v3 に合わせて付け直す(項目8)。取り込むとすぐ自宅に入り、「済んだ手順」になるため。番号がぶつかったら、あとから取り込む PR の側で付け直す。
- `dbSchema.test.ts` は、`rivalines.db` の全テーブルに6列があることを調べる形に直す。

起動したときの判定(項目13)
- `rivalines.db` があれば、それを使う。
- `rivalines.db` がなく、次のどれかがあるときは、写さずに止める。
  - `accounts.json` の置き書き(今の `NOTE`。古い文面も置き書きとして認める)
  - `*.before-merge`
  - `world.sav`
  - 理由: 遊んだことのあるデータの置き場で、アカウントの元がなくなっているのに、空の DB で動き出さないようにするため。
  - 止めるときは、何がなかったかを、運営の分かる文でログに出す。
- そのほかで `rivalines.db` がないとき(新しいワールド、または古い3つのファイルがあるとき)は、作って次の写しに進む。
- `accounts.json` だけがある古いフォルダ(DB より前の版)は、今の `AccountStore` の移し(`accounts.json` → `ACCOUNT`)をそのまま使い、`rivalines.db` に直接入れる。

古い3つのファイルから写す(起動したときに1度だけ)
1. `lockFolder()` のあとで `rivalines.db` を開き、手順を当てる。
2. `META` に `MERGED_V2_DB` があれば、写しは済んでいる。値に写した元の情報(ファイル名とテーブルごとの行の数、写した時刻。JSON)が入っている(項目16)。
   - 元のファイルがまだ元の名前で残っていれば、前回は「コミットのあと、名前を変える前」に落ちている。
   - その場合、元の行の数が印の値と一致すれば、6番の名前を変える所から続ける。一致しなければ、写さずに止める。
3. `MERGED_V2_DB` がないときは、3つのファイルを1つずつ見る。
   - それぞれ、今の `openDatabase(file, legacy)` で開いて最後の形まで上げる。`PRAGMA wal_checkpoint(TRUNCATE)` で -wal を本体に入れて閉じる。
   - 開けないか、`integrity_check` が ok でないか、`user_version` が `legacy` の手順より新しいときの扱い(項目15・30)
     - `accounts.db`: 止める。
     - `chat.db`・`history.db`: ファイルを `.broken` という別名にして写さず、運営に知らせて続ける(PM の判断)。
4. `ATTACH DATABASE file AS old` を、トランザクションの前に行う(項目17)。
5. 1つのトランザクションの中で、次の3つを行う。
   - テーブルごとに `INSERT INTO main.T (列, …) SELECT 列, … FROM old.T` で写す。列の名前は、`*` を使わずに並べる(項目17)。`sqlite_sequence`(`CHAT_MESSAGE` の番号)も写す。
   - テーブルごとに、写した先の行の数を元と比べる。合わなければ例外を投げて ROLLBACK する(項目12)。
   - 合ったら、最後に `META.MERGED_V2_DB` を書く。そのあと COMMIT する。印は、行の数が合ったあとにしか書かれない。
6. COMMIT のあとで `DETACH` し、元のファイルを別名にする。名前は `accounts.db.before-merge` のようにする。-wal・-shm も同じにする。
7. `*.before-merge` と `.broken` は、14日たったら消す。消す仕組みは、`accountStore.ts` の `KEEP_OLD_DAYS` の掃除を `open.ts` に移して、共通にする。

ほかの扱い
- 印があるのに `accounts.db` という名前のファイルがあり、行の数が印と違うとき: 写さずに止める。控えから戻した場合などが考えられるので、運営が手で片づける。
- 6列の値: 今の3つのファイルの行は、v2 で6列が入っているので、そのまま写す。
- 次のアカウント番号: 今の `META` の `next_id` をそのまま使う(項目14)。`accounts.nextid` のファイルは、写しのあとに消すだけ。`AccountStore` の `idFile` もなくす。

DB が使えないとき(R-54 の読み替え。PM の判断)
- 止めるのは、アカウントを守れないときだけにする。次のときはサーバーを止める。今の `accounts.db` と同じで、アカウントのないまま動かすと名前を取られるため。
  - `rivalines.db` が開けない。
  - `rivalines.db` が壊れている。分かる文でエラーを出す。
  - アカウントの写しで行の数が合わない。
  - 上の「起動したときの判定」で止める場合。
- 古い `chat.db`・`history.db` が壊れていたときは、上の3番のとおり `.broken` にして続ける。
- 開いたあとのチャット・推移・記録の書き込みの失敗は、今と同じく記録して飛ばし、ゲームは止めない(`HistoryDb` の作り)。書き込みは各クラスの `try` の中で行う。
- ゲームの計算は `world.sav` だけで行い、DB を読まない。企画書25の「DB がなくても目標・返金・街の成長が今と同じに動く」は、DB の書き込みが毎回失敗する状態で確かめる(PT-A-20)。
- R-54 の受け入れ条件「DB がなくてもゲームが動く」は、この読み方に直す(10章)。

書き込みの回数(項目27)
- アカウントの保存(今の `save()`)と1日の締めは、今と同じく1回のトランザクションで書く。
- `sim.records` の出来事(3.4)は、2秒ごとにまとめて書く。
- 利用の集計は、今と同じ30秒ごと。変わった行だけを書く。
- チャットの発言は、今と同じく1件ずつ書く。発言の数は多くない。
- 「ディスクを待つのは1秒に1回まで」は、`sim.records` のまとめ書きだけを対象にする。2秒ごとなので満たす。PT-A-18 で、まとめ書きが2秒に1回より多くならないことを確かめる。

古い記録を消す
- テーブルごとの期限
  - `CHAT_MESSAGE`: 今の `CHAT_DAYS`
  - `COMPANY_DAY` ほかの推移: `HISTORY_DAYS=180`
  - `ADMIN_ACTION`・`PLAYER_REPORT`: 1年(ユーザー決定)
  - `USAGE_DAY`・`GOAL_ACHIEVEMENT`・`SCENARIO_COMPLETION`: 消さない
  - `ACCOUNT_USAGE`: アカウントがある間は残す(PM の判断)
  - `FINANCIAL_REPORT`: 消さない
  - `TOWN_NEWS`・`TOWN_DAY`・`MONEY_ENTRY`: 180日
  - `ANNOUNCEMENT`: 180日(3.3。表示は最新30件だけ)
- アカウントを消したときは、期限にかかわらず消す(3.4)。
- 掃除は、今の `history.sweep()` と `chat.purge()` を `open.ts` の1つの掃除にまとめる。今と同じく1日に1回、少しずつ消す。

控えと管理のコマンド(項目26)
- `scripts/backup.sh`
  - 30行の除外の正規表現に、`\.before-merge$` と `\.broken$` を足す。
  - 控えに `rivalines.db` が入っていないときは、失敗にする。今の「`world.sav` がなければ失敗」と同じ書き方にする。
  - `*.db` の写し方(`VACUUM INTO` と `integrity_check`)は変えない。
- `server/admin.ts` と `OPERATIONS.md`・`DEPLOY_VPS.md` のうち、`accounts.db`・`chat.db`・`history.db` を名指ししている所を、`rivalines.db` に直す。

### 3.3 R-55 ファイルから DB に移す(PR A3)

足すテーブル(`schema.ts` に手順1つ。どれも末尾に `AUDIT`)

| テーブル | 主な列 | 元 | 書くとき |
|---|---|---|---|
| `PLAYER_REPORT` | `REPORT_ID`(主キー)・`REPORTER_ID`・`REPORTER_NAME`・`TARGET_ID`・`TARGET_NAME`・`REASON_TEXT`・`REPORTED_AT`・`HANDLED_AT`・`HANDLED_BY`・`HANDLED_HOW`(`dismiss`・`ban`) | `reports.json` | 通報が来たとき、対応したとき |
| `ADMIN_ACTION` | `ACTION_ID`(主キー)・`ACTED_AT`・`ACCESS_VIA`・`SOURCE_IP`・`ACTION_NAME`・`TARGET_TEXT`・`NOTE_TEXT`・`RESULT` | `admin.jsonl`・`.1` | 操作のたび |
| `USAGE_DAY` | `USAGE_DATE`(主キー)と、今の `Day` の数の項目を1列ずつ。`PLAY_SEC` は今の `playSec` のまま秒。`sources`・`hourVisits`・`hourPeak` は JSON の列 `SOURCES_JSON`・`HOUR_VISITS_JSON`・`HOUR_PEAK_JSON` | `usage.json` の `days` | 30秒ごと。変わった日だけ |
| `ACCOUNT_USAGE` | `ACCOUNT_ID`(主キー)・`LAST_CONNECTED_AT`・`PLAY_SEC`(秒)・`FIRST_STOP_AT`・`SIGNED_UP_AT`・`FIRST_ROUTE_AT` | `usage.json` の `players` | 30秒ごと。変わった行だけ |
| `ANNOUNCEMENT` | `ANNOUNCEMENT_ID`(主キー)・`POSTED_AT`・`TITLE_TEXT`・`BODY_TEXT`・`TITLE_EN`・`BODY_EN`・`FORCE_FLAG` | `announcements.json` | 書いたとき、消したとき |
| `FINANCIAL_REPORT` | `WORLD_ID`・`COMPANY_ID`・`FISCAL_PERIOD`(主キー3つ)と、今の `FiscalReport` の項目 | `world.sav` の `reports`、その後は `DayClose.fiscal` | 決算のある日の締め |

テーブルの決め方
- `usage.ts` の `Day` の時間ごとの値(24個の配列)と入口ごとの数(入口の数が決まっていない)は、子のテーブルにすると行が増えるだけで、集計にも使わない。そのため JSON の列にする(項目18)。
- 小さな値は、今ある `META` に入れる。`usage-report-sent` は `USAGE_REPORT_SENT_DAY` にする。`accounts.nextid` は 3.2 のとおり、`META.next_id` がすでに正なので移さない。
- 列の名前はアッパースネークケースにする。実装のときに、今のファイルの項目と1対1で決める。
- 本社のアイコン(プロフィールの絵)の列 `ACCOUNT.ICON` は、束 D が `schema.ts` に手順を足して作る(7章)。今のファイルにはない値なので、A3 で移す物はない。

6列がなかった行の値(企画書25の決まり。項目25)
- 作成者・更新者: 分かればそのアカウントにする(通報は通報した人、利用の集計はそのアカウント)。分からなければ `SYSTEM` にする。運営の操作の記録は `OPERATOR` にする。
- 作成時刻・更新時刻: どちらも元の日時(`at` など)にする。元に日時がなければ、写した時刻にする。
- 更新回数は0。削除フラグは0で、消した印が元にあれば1にする。

写し方
- 3.2 と同じく、起動したときに1度だけ写す。済んだ印は `META` の `MOVED_FILES_V3` で、写した元の行の数を値に持つ。
- 写したファイルは、`reports.json.moved` のように別名にし、14日で消す。
- 決算は `world.sav` から1度だけ写す。`FINANCIAL_REPORT` に行がない会社だけ、起動したときの `reports` の10期分を入れる。

決算の書き方(項目3)
- `economy.ts` は触らない。`onFiscalClose` は、00-interfaces.md 1.4 で廃止になる。
- 決算は、`onDayClosed(close: DayClose)` の `close.fiscal`(その日に決算があった会社の一覧)で受け取る。`COMPANY_DAY` と同じトランザクションで書く。

経営の画面で古い決算を見る(項目19)
- 通信を足す。
  - 画面からの問い合わせ: `{ type: 'fiscalHistory'; req: number; before: number }`。`before` は期の番号で、これより古い期を返す。
  - 答え: 今の通信の答えと同じ `{ type: 'res'; req: number; res: CmdResult }` で返す(束 J の `goals-of` と同じ形)。行は `res.data` に `{ rows: FiscalReport[] }` として入れる。自社の分だけ、1回に10期まで返す。
  - 問い合わせの回数の上限と、上限を超えたときの答えは、3.4 の「グラフの期間」と同じにする。数えるのは `fiscalHistory` だけで、`companyHistory` とは別に数える。
- `world.sav` の10期分は、そのまま残す。ゲームの計算と、DB がないときの表示に使う。
- 経営の画面の決算の表は、まず `world.sav` の10期を出す。「前の期」を押すと、DB から10期ずつ出す。古い期を見られる範囲は、DB にある分すべて(`FINANCIAL_REPORT` は消さない)。
- 「前の期」を押したあと10秒は、このボタンを押せなくする。

通報の動き(項目24、ユーザー決定)
- 対応済みにしても行は消さず、`HANDLED_AT`・`HANDLED_BY`・`HANDLED_HOW` を入れる。
  - 運営の一覧は、未対応だけを出す。今と同じ見え方になる。
  - 利用を止めた(`ban`)ときも、その人への未対応の通報を「対応済み」にする。
- 500件の上限はなくし、1年で消す。
- 退会した人の扱い
  - 退会した人が書いた通報は、`REPORTER_NAME` を空にする。名前を残さない。
  - 退会した人への通報は、今と同じく消す(今のアカウントの削除の処理)。

運営の操作の記録
- 5MB で回すのをやめ、1年で消す。
- パスワードと鍵は、今までどおり書かない。
- DB に書けないときも、今と同じくサーバーのログ(`console.log`)には残る。

お知らせ
- 最新30件の上限は表示だけにし、DB からは消さない(期限は180日)。
- ファイルの `mtime` を見て読み直す仕組みはなくし、DB を1度読んで覚える。
- 次の版への写しは作らない(Q-02)。

プライバシーポリシー(Q-12、ユーザー決定)
- `public/privacy.html`・`privacy.en.html` に次のことを書く。
  - 運営の操作の記録と通報は、1年で消す。
  - 利用の記録(アカウントごと)は、アカウントがある間は残す。
  - 退会すると、通報に残っていた名前も消える。
- `server/legal.test.ts` の確かめも合わせる。
- 文は [JAPANESE_RULES.md](../../JAPANESE_RULES.md) の手順で書き、記録を `docs/japanese-review/` に残す。

### 3.4 R-56 新しいテーブル・記録を渡す仕組み・グラフの期間(PR A4)

足すテーブル(`schema.ts` に手順1つ。どれも `WORLD_ID` と、末尾に `AUDIT`)

| テーブル | 主な列 | 渡し方 | 使う束 | 消す |
|---|---|---|---|---|
| `GOAL_ACHIEVEMENT` | `WORLD_ID`・`COMPANY_ID`・`GOAL_ID`(主キー3つ)・`ACHIEVED_AT`・`GAME_DAY` | `records` の `goal` | J | 消さない。アカウントを消したら消す |
| `SCENARIO_COMPLETION` | `WORLD_ID`・`COMPANY_ID`・`SCENARIO_ID`(主キー3つ)・`COMPLETED_AT`・`GAME_DAY` | `records` の `scenario` | J | 同上 |
| `TOWN_NEWS` | `NEWS_ID`(主キー)・`WORLD_ID`・`GAME_TICK`・`TOWN_ID`・`TILE_X`・`TILE_Y`・`NEWS_KIND`・`NEWS_ARGS` | `records` の `townNews` | H | 180日 |
| `TOWN_DAY` | `WORLD_ID`・`TOWN_ID`・`GAME_DAY`(主キー3つ)・`POPULATION`・`TOWN_TIER` | `DayClose.towns` | H | 180日 |
| `MONEY_ENTRY` | `ENTRY_ID`(主キー)・`WORLD_ID`・`COMPANY_ID`・`GAME_TICK`・`ENTRY_KIND`・`AMOUNT`・`COUNTERPART_ID`・`NOTE_TEXT` | `records` の `money` | B・D・E・F・G・H・I・J | 180日。アカウントを消したら消す |

テーブルの決め方
- シナリオの完了は、目標とは別のテーブル `SCENARIO_COMPLETION` に書く(項目5)。目標とシナリオは番号の系列が別で、同じ表に種類の列を足すと、主キーの意味が分かりにくくなるため。
- `NEWS_ARGS` には、記事の引数を JSON で入れる。画面の文は9言語あるので、表示するときに作る(今の `TownNews` と同じ考え)。
- `MONEY_ENTRY.ENTRY_KIND` の値は、00-interfaces.md 2.3 の表をそのまま使う(項目4)。この文書には一覧を持たない。
  - 種類を足すときは、2.3 の表を先に直す。
  - `COUNTERPART_ID`・`NOTE_TEXT` は、`Company.detail(entryKind, amount, opts)` の `opts.counterpartId`・`opts.note` から入る。
  - 1日の締めで合計を書く種類(`daily_*`・`reserve_in`)も、`Company.detail` から `records` に入る。

ゲームから記録を渡す仕組み(00-interfaces.md 1.2。項目1・3)
- 骨組み(`records.ts`・`sim.records`・2秒ごとの `drain()`)は A0 で作る(3.0)。A4 は、取り出した物を DB に書く所をつなぐ。骨組みの中身は次のとおり。
- 新しいファイル `src/shared/sim/records.ts` に、次の物を置く。
  - `RecordEvent` の型。種類は `money`・`goal`・`scenario`・`townNews` の4つ。
  - `Simulation` が持つ列 `sim.records`。`push(e)`・`drain()`・`enabled` を持つ。
- `enabled` は既定で false。false のとき、`push` は何もしない。
  - 画面の中のシミュレーション、観戦ページ、テストは false のまま。
  - サーバーだけが true にする。
- サーバーは2秒ごと(仮)に、`drain()` で全部取り出す。A0 では捨てるだけ。A4 で、取り出した物を `server/db/records.ts`(新規)が1回のトランザクションで書くようにつなぐ。
- 取り出さないまま 50,000 件を超えたときだけ、ログに出して古い物から捨てる。壊れたときの守りで、ふだんは起きない。
- 列は `world.sav` に保存しない。サーバーが落ちると、最後の2秒の明細は消える。ゲームの状態は `world.sav` にあるので、計算は変わらない。
- 会社の明細の口(00-interfaces.md 1.3)は、`Simulation` が会社を作るとき・読み込むときに `company.ledger` を付ける。この口を付ける数行と `Company.detail` の口は、A0 で作る(3.0)。E1 までは `records` に積むだけで、分類の表(`CAT_CLASS`)は E1 で入る。

1日の締め(00-interfaces.md 1.4・6章。項目3・6・7)
- `DayClose` の型と、締めの15番で `close` を作る所は A0 で作る(3.0)。A4 で、`Simulation.onDayClosed(day, routes)` を `onDayClosed(close: DayClose)` に広げ、`onFiscalClose` は廃止する。
  - `DayClose` の形は `{ day, routes, companies, towns, fiscal }`。
  - `close` を作るのは、6章の15番。
- `HistoryDb` の締めでは、次の物を1回のトランザクションで書く。
  - `RECORD_DAY`・`COMPANY_DAY`・`ROUTE`・`ROUTE_DAY`・`WEEKLY_RESULT`(今と同じ)
  - `TOWN_DAY`(`close.towns`)
  - `FINANCIAL_REPORT`(`close.fiscal`)
- `COMPANY_DAY` の現金と純資産には、`close.companies` の値(6章の11番で1回だけ計算した値)を使う。今のように `HistoryDb` の中で計算し直さない。画面・ランキング・DB の値が食い違わないようにするため。
- 直す所
  - `server/history.ts` と `history.test.ts`
  - `onFiscalClose` を使っている所: `src/client/main.ts:613`、`economy.test.ts:327`
  - `DayClose` を作る部分は `simulation.ts`(6章の15番)

起動の順番(00-interfaces.md 1.2。項目2)
- この順番の形は束 B の B1 が A0 のあとに作る(PM 決定)。A4 は、その中身のうち DB に関わるもの(5番の `drain()` を DB に書く、起動したときの `setLastLogin`)を入れる。順番は次のとおり。
  1. `Simulation` を作る(`world.sav` を読む)。
  2. `sim.records.enabled = true` にする。
  3. v3 への更新を行う。束 B の `applyV3Upgrade` と、束 J のまとめての達成。返金と報酬の明細が `records` に入る。
  4. `world.sav` を1回保存する。
  5. `records.drain()` で DB に書く。
  6. つなぎを受け付ける。
- 返金の明細を落とさず、二重にもしないための順番。
  - 3の更新は、`world.sav` の印で1度だけ行う。
  - 4で保存したあとに落ちても、次の起動では3が行われない。そのため明細は書かれないが、返金は二重にならない。明細が書かれなかった分は、更新のお知らせ(束 B の `notices`)には残る。

`sim.bus` の登録の場所(項目10)
- A0 で、`Simulation` のコンストラクタに `sim.bus` を作る。作るのはコンストラクタの最初。
- 束ごとの `bus.on` の登録をまとめる関数 `registerBusHandlers(sim)` の場所を、コンストラクタの中に1か所作る。
- 各束は、その中に自分の登録の行を足す。`src/shared/sim/events.ts`(`SimBus`・`NULL_BUS`)の本体は、A0 で作る。

最後のログイン(00-interfaces.md 8章。項目11)
- サーバーは、会社がつないだとき、または1日の締めの前に、`sim.setLastLogin(id, day)` を呼ぶ。この呼び出しは束 H の H3 が入れる(PM 決定)。
- `day` は、`server/usage.ts` の `PlayerUse.lastAt`(現実の時刻)から、日の番号を求めて渡す。
- 起動したときにも、`Usage` の全アカウントの `lastAt` から1回渡す。`world.sav` にない会社のためである。この起動したときの呼び出しは A4 が入れる。
- `sim.setLastLogin`・`isProtected` の本体は束 H(H3)が作る。この束が用意するのは、`usage.ts` から値を取る口 `usage.lastDay(id)` だけで、A0 で作る。

アカウントを消したとき
- `HistoryDb.forget()` の「数日に分けて消す」に、次の物を足す。
  - `GOAL_ACHIEVEMENT`・`SCENARIO_COMPLETION`
  - `MONEY_ENTRY`
  - `FINANCIAL_REPORT`
  - `ACCOUNT_USAGE`
- `PLAYER_REPORT` は 3.3 のとおり。その人への通報は消し、その人が書いた通報は名前を消す。
- `ADMIN_ACTION` は運営の記録なので、期限まで残す。今の `admin.jsonl` と同じ扱い。
- 名所の名札の `ownerName` を空にする(00-interfaces.md 4.1)。実際に直すのは束 J で、この束はアカウントの削除を知らせる所(今の `index.ts` の削除の処理)に1行足す。

グラフの期間(株価と1日ごとの収支。項目28)
- 通信を足す。型は `src/shared/protocol/history.ts`(新規)に置き、`protocol.ts` には束 A の区切りの中で1行ずつ足す(00-interfaces.md 7章)。
  - 画面からの問い合わせ: `{ type: 'companyHistory'; req: number; days: 30 | 90 | 180 }`。
  - 答え: 今の通信の答えと同じ `{ type: 'res'; req: number; res: CmdResult }` で返す(束 J の `goals-of` と同じ形)。行は `res.data` に `{ rows: { day: number; stock: number; revenue: number; cost: number }[] }` として入れる。
- `days` は、日の範囲(ゲームの日で、今日から何日前まで)とする。行の数ではない。その会社がつないでいなかった日は行がないので、行の数は `days` より少なくなることがある。
- 返すのは自社の分だけで、1回の答えは180行まで(数 KB)。
- 問い合わせの回数の上限
  - 問い合わせの種類ごとに、1つの接続につき10秒に1回にする。`companyHistory` と、古い決算の `fiscalHistory`(3.3)は別々に数える。
  - 上限を超えた問い合わせも捨てずに、空の答えと理由を返す。答えは `{ ok: false, msg: 'limit', data: { rows: [] } }` とする。画面は描いている内容をそのまま残す。
  - DB がないときや行がないときは、`{ ok: true, data: { rows: [] } }` を返す。
- サーバーは `COMPANY_DAY` から `WORLD_ID` と `COMPANY_ID` で引く。主キーが `(WORLD_ID, COMPANY_ID, GAME_DAY)` なので、索引は足さない。
- 画面(`financePanel.ts`)は期間の切り替えを出し、押したときだけ問い合わせる。
  - 押したあと10秒は、期間の切り替えを押せなくする。サーバーの上限と同じ長さにして、上限の答えが返らないようにする。
  - 答えが来るまでは、今の `stockHistory`(60日)・`history`(30日)で描く。
  - DB がない、または答えがないときも、同じく今の値で描く。
  - 束 D の R-21 が経営の画面を作り直すときは、この切り替えをそのまま移してもらう。

### 3.5 R-60 自宅の環境を v3 に置き換える(PR A5。項目29・33)
- 置き換えるのは、PG で v3 が最初に動くようになってから(R-60)。それまで、今の自宅は v2 のまま。
- compose のデータのボリュームは、v3 では `v3-data` にする。`docker-compose.yml` の `v2-data` を `v3-data` に変える。
- `scripts/home-deploy.sh` を直す。
  - 既定の枝を `origin/develop-v3` にする。
  - `v3-data` がまだないときだけ、次の順で行う。
    1. `dc build`
    2. 今の `backup.sh` の控えを取る
    3. `dc stop server`
    4. `v3-data` を作る。compose のラベル(`com.docker.compose.project`・`com.docker.compose.volume`)を付けて `docker volume create` で作り、compose が自分の物として扱うようにする。
    5. `v2-data` の中身を `v3-data` に写す(`docker run --rm -v …:/from:ro -v …:/to alpine cp -a /from/. /to/`)
    6. `dc up -d`
  - v3 のサーバーは、写した3つのファイルを 3.2 の手順で1つにまとめる。
  - `v3-data` がすでにあるときは、今と同じく build → 控え → up。
- v2 のボリューム `simulator-multi_v2-data` には手を付けない。これが v2 の控えになる。
- 自宅の古いボリューム(`v2-data`・`multi-data`・`next-data`・`multi-shared`)は、v3 を公開するまで残す(PM の判断)。消すときは、ユーザーの許可を取る(項目33)。
- v2 に戻す手順: v2 のタグを取り出し、`v2-data` を使う compose で起動する。v3 で増えた分は戻らない。この手順は `docs/ENVIRONMENTS.md` に書く。
- 公開サーバー(VPS)との違い
  - VPS は、ボリューム `rivalines-v2-data` の名前を変えずに、その中で3つのファイルを1つにまとめる。写して別のボリュームを作ることはしない。
  - 戻す元は、更新の直前の控え(企画書12)になる。
  - この違いを `DEPLOY_VPS.md` と `ENVIRONMENTS.md` に書く。VPS の作業は、v3 を公開するときに、ユーザーの許可を取ってから行う。
- 配信は公開サーバーを映しているので、自宅の置き換えの影響はない。
- 置き換えたあとは、develop-v3 に取り込むたびに、許可なしで `home-deploy.sh` を走らせてよい(Q-03 の決定)。

## 4. 毎 tick の処理と負荷
- 毎 tick の処理は増やさない。増えるのは `sim.records.push()` だけで、出来事が起きたときに配列に1つ足す。`enabled` が false なら何もしない。
- DB への書き込みは、すべて tick の外(タイマー)で行う。書くのは次の場面だけ。
  - 2秒ごとのまとめ書き
  - 30秒ごとの利用の集計(変わった行だけ)
  - 1日の締め
  - アカウントの保存
  - チャット
  - 運営の操作
- `synchronous=FULL` にすると、ディスクを待つ回数が増える。次の2つを、変更の前後で測って PR に書く(`server/loadtest.ts` を使う)。
  - まとめ書きの回数(PT-A-18)
  - 1日の締めのトランザクションにかかる時間
- 通信で増えるのは、`companyHistory`・`fiscalHistory` の問い合わせだけ。押したときだけ送り、上限は種類ごとに10秒に1回。毎 tick の差分には何も足さない。
- 通信量の計測をなくすので、送るたびの計測の処理は減る。

## 5. 9言語の文
- この束で画面に出る新しい文は、次の2つ。
  - グラフの期間の切り替え(「30日」「90日」「180日」と見出し)
  - 決算の表の「前の期」
- 運営向けの警告は、日本語だけでサーバーのログに出す。DB をまとめたとき、止めたとき、`.broken` にしたときの警告である。
- 画面の文は [I18N.md](../../I18N.md) のとおり9言語に入れる。日本語は JAPANESE_RULES の手順で決める。
- キーは、00-interfaces.md 7章のとおり、D1 で作る束 A の見出しの下に足す。
- テストワールドの記述を外すので、マニュアル・9言語の文に `next` のお知らせの説明があれば外す。`i18n.test.ts` で残りがないことを確かめる。

## 6. テストの項目

PT(単体テスト)
| ID | 内容 |
|---|---|
| PT-A-01 | `ACCOUNTS_FROM`・`SHARED_EXPORT_DIR` を設定しなくても、`Accounts`・`Announcements`・`Usage` が今と同じに動く(登録・ログイン・お知らせ・利用の集計)。`editions()` が公開済みの版だけを返す |
| PT-A-02 | 起動時に `traffic.jsonl` があれば消え、`traffic` のコマンドがない |
| PT-A-03 | v2 の3つのファイル(今の手順で作り、-wal が残った状態を含む)から `rivalines.db` に写し、テーブルごとの行の数と6列の値が元と同じ |
| PT-A-04 | 写したあと再起動しても、二重に写らない(`META.MERGED_V2_DB`) |
| PT-A-05 | 行の数が合わないと例外になり、ROLLBACK され、印が書かれない。次の起動でやり直せる |
| PT-A-06 | COMMIT のあと、名前を変える前に落ちた状態(印あり、元のファイルが元の名前)から起動すると、名前を変える所から続く。元の行の数が印と違えば止まる |
| PT-A-07 | 元のファイルが `.before-merge` になり、14日より古い物は消え、新しい物は残る。`.broken` も同じ |
| PT-A-08 | 古い段階の DB から写せる: `accounts.db` の段階1・2、`history.db` の段階1、`chat.db` の段階1 |
| PT-A-09 | `accounts.json` だけのフォルダ(DB より前の版)から、`rivalines.db` にアカウントが入る |
| PT-A-10 | `user_version` が新しすぎるファイル: `accounts.db` なら止まる。`chat.db`・`history.db` なら `.broken` になり、アカウントは写る |
| PT-A-11 | 壊れた `chat.db`・`history.db` は `.broken` になり、アカウントは写り、サーバーは動く。壊れた `accounts.db` なら止まる |
| PT-A-12 | 壊れた `rivalines.db` では、分かるエラーを出して止まる |
| PT-A-13 | `rivalines.db` がなく、置き書き(新旧の文面)・`*.before-merge`・`world.sav` のどれかがあると止まる |
| PT-A-14 | 次のアカウント番号が、`META.next_id` から引き継がれる。`accounts.nextid` は消える |
| PT-A-15 | `rivalines.db` の全テーブルに6列がある(`dbSchema.test.ts` を直した物)。出した手順を書き換えていない |
| PT-A-16 | チャット・推移・記録の書き込みが失敗しても、例外がゲームに出ない |
| PT-A-17 | `reports.json`・`admin.jsonl`(`.1` を含む)・`usage.json`・`announcements.json`・`usage-report-sent` を写し、内容が DB で同じに読める。6列の値が決まりどおり(更新時刻も元の日時、消した印は削除フラグ1) |
| PT-A-18 | 2秒ごとのまとめ書きのトランザクションが、2秒に1回より多くならない(書き込みの回数を数える)。利用の集計は、変わった行だけを書く |
| PT-A-19 | 1つの接続を共用しても、`transaction()` の中から `transaction()` を呼ぶと SAVEPOINT になり、外の ROLLBACK で全部戻る。各クラスの `close()` で DB が閉じない |
| PT-A-20 | DB の書き込みが毎回失敗する状態でも、目標・返金・街の成長が DB のあるときと同じに動く(企画書25の試験。`world.sav` の値で比べる) |
| PT-A-21 | 通報を対応済みにする、または利用を止めると、`HANDLED_*` が入り、一覧から消え、行は残る。1年より古い通報が消える。退会した人の通報は `REPORTER_NAME` が空になる |
| PT-A-22 | 運営の操作の記録が、1年より古い物から消える。パスワード・鍵が書かれない(今のテストを写す) |
| PT-A-23 | お知らせの `target === 'next'` の物は移らない |
| PT-A-24 | `USAGE_REPORT_SENT_DAY` がその日なら、再起動しても朝のまとめを送り直さない |
| PT-A-25 | 決算のある日の `DayClose.fiscal` で、`FINANCIAL_REPORT` に1行増える。`fiscalHistory` で11期目より古い期が読める。答えは `{ type: 'res', req, res }` の形で、10秒以内の2回目は `{ ok: false, msg: 'limit' }` と空の行が返る |
| PT-A-26 | `sim.records.enabled` が false なら、`push` しても何も残らない。true のとき、4種の出来事がまとめ書きで各テーブルに入る。50,000件を超えると古い物から捨て、ログが出る |
| PT-A-27 | `COMPANY_DAY` の現金と純資産が、`DayClose.companies` の値と同じ |
| PT-A-28 | 起動の順番: 更新で出た返金の明細が、つなぎを受け付ける前に DB に入る。保存のあとで落としても、次の起動で返金が二重にならない |
| PT-A-29 | アカウントを消すと、`GOAL_ACHIEVEMENT`・`SCENARIO_COMPLETION`・`MONEY_ENTRY`・`FINANCIAL_REPORT`・`ACCOUNT_USAGE` の行も消える |
| PT-A-30 | `companyHistory` が 30・90・180 日の範囲の行を返し、他社の行を返さない。答えは `{ type: 'res', req, res }` の形。同じ接続から10秒以内に2回目の `companyHistory` を送ると、捨てられずに `{ ok: false, msg: 'limit' }` と空の行が返る。その間も `fiscalHistory` は別に数えるので答えが返る。DB がないときは `{ ok: true }` と空の行が返る |
| PT-A-31 | `usage.lastDay(id)` が `lastAt` から日の番号を返す |
| PT-A-32 | A0: `NULL_BUS` を渡した部品が動く。`new SimBus()` で `on` した受け手に `emit` が届く。`records.enabled` が false のとき `push` は何もしない。50,000 件を超えると古い物から捨てる。`Company.detail` が `ledger` を通して `records` に `money` を積む。DB がないサーバーでは `drain()` で捨てるだけになる |
| PT-A-33 | A0: 1日の締めで、6章の1〜15番の段がこの順に1回ずつ呼ばれる。区切りと締めが同じ tick の会社(会社 ID が 125 の倍数、1人用の0)でも区切りが先。11番の `dayMetrics` が1回だけ計算され、週間ランキング・決算・`DayClose.companies` が同じ値を使う。15番で `DayClose` が1回作られる。枠を入れる前後で、今のセーブを同じ日数進めた結果が同じ |
| PT-A-32 | 経営の画面で、期間の切り替えを押したあと10秒は切り替えを押せず、「前の期」を押したあと10秒は「前の期」を押せない。上限の答えが来ても、描いているグラフと表は変わらない |

IT(結合テスト)
| ID | 内容 |
|---|---|
| IT-A-01 | v2 の自宅のデータの控え(`simulator-multi_v2-data` の写し)で v3 のサーバーを起動する。アカウントでログインでき、チャットの履歴・会社の推移・通報・お知らせ・利用の集計が今と同じに見える |
| IT-A-02 | 同じ控えで2回続けて起動し、行の数が変わらない |
| IT-A-03 | `scripts/backup.sh` が `rivalines.db` を写し、`integrity_check` が ok。`*.before-merge`・`.broken` が入っていない。`rivalines.db` がなければ失敗する。その控えから起動できる |
| IT-A-04 | `home-deploy.sh` で v3 を入れると、ラベル付きの `v3-data` が作られ、`v2-data` は変わらない。v2 のタグと `v2-data` で戻すと、v2 が元のデータで動く |
| IT-A-05 | 経営の画面で株価のグラフの期間を切り替えられ、180日分が出る(早送りで200日進めたワールド)。決算の「前の期」で11期目より前が出る |
| IT-A-06 | 運営の画面(`server/adminUi`)と運営のコマンドが、通報・お知らせ・記録・利用の集計を今と同じに出す。サーバーの欄に通信量が出ない |
| IT-A-07 | 公開サーバーの最新の控えでも IT-A-01 を行う(公開の条件の「v2 のワールドの控えを読み込み」と一緒に) |

## 7. PG の PR の分け方

| 順 | PR | 内容 | 主に触るファイル |
|---|---|---|---|
| 0 | A0 | 土台の骨組み(`sim.bus`・`events.ts`、`sim.records` の骨組み、`Company.ledger`・`detail` の口、`usage.lastDay`、1日の締めの15段の枠と `DayClose` の型、締めの順番の PT)。前提なし、最初に出す | `src/shared/sim/events.ts`・`records.ts`(新規)・`simulation.ts`・`economy.ts`(口だけ)・`server/index.ts`・`usage.ts` |
| 1 | A1 | R-19 と通信量の計測を外す | `server/index.ts`・`accounts.ts`・`announcements.ts`・`usage.ts`・`auditLog.ts`・`admin.ts`・`adminUi/admin.js`・`accountsExport.ts`(削除)・`traffic.ts`(削除)・`src/shared/releaseNews.ts`・`src/client/main.ts`(775行)・`docs/OPERATIONS.md`・`ENVIRONMENTS.md` |
| 2 | A2 | R-54 DB を1つにする | `server/sqlite.ts`・`db/open.ts`(新規)・`db/schema.ts`(新規)・`accountStore.ts`・`chat.ts`・`history.ts`・`index.ts`・`scripts/backup.sh`・`dbSchema.test.ts`・`docs/OPERATIONS.md`・`DEPLOY_VPS.md` |
| 3 | A3 | R-55 ファイルを DB に移す、プライバシーポリシー、古い決算の通信 | `server/reports.ts`・`auditLog.ts`・`usage.ts`・`usageReport.ts`・`announcements.ts`・`accounts.ts`・`db/schema.ts`・`public/privacy*.html`・`legal.test.ts`・`src/shared/protocol/history.ts`・`financePanel.ts` |
| 4 | A4 | R-56 新しいテーブル、DB への書き込み(`records`・`DayClose`)、起動の順番の中身、起動したときの全アカウント分の `setLastLogin`、グラフの期間。H3 と A2 のあと | `simulation.ts`(`DayClose`)・`server/db/records.ts`(新規)・`history.ts`・`history.test.ts`・`db/schema.ts`・`index.ts`・`protocol.ts`(1行ずつ)・`protocol/history.ts`・`financePanel.ts`・`src/client/main.ts`(613行)・`economy.test.ts`(327行) |
| 5 | A5 | R-60 自宅の置き換え | `scripts/home-deploy.sh`・`docker-compose.yml`(ボリューム名)・`docs/ENVIRONMENTS.md`・`DEPLOY_VPS.md` |

取り込む順番(00-interfaces.md 5.3。項目9)
- A0 は前提なしで、v3 のどの PR よりも先に出す。B1・E1・H3 などは A0 の口を使う。
- `server/index.ts` を触る PR は、A0 → A1 → B1 → K-1 → A2 → H3 → A4 の順に取り込む。
  - A2 は `index.ts` の DB を開く所を変えるので、ほかの束と重なる。A2 の前後に入る PR は、取り込む前に載せ替える。
  - A4 は、DB への書き込み・起動の順番の中身・起動したときの全アカウント分の `setLastLogin` を足すので、H3(`setLastLogin` の本体と、つないだとき・締めの前の呼び出し)と A2 のあとに出す。起動の順番の形は B1、`usage.lastDay` は A0 にある。
- A3 は A2 のあと。A3 と A4 は並行して作れる。`schema.ts` の手順の番号は、取り込む直前に付け直す(3.2)。
- A5 は、PG で最初に動く物ができたとき(A2 を含む)に出す。

ほかの束と重なるファイル
| ファイル | 重なる束 | 扱い |
|---|---|---|
| `server/index.ts` | B・K・H | 上の順番 |
| `src/shared/sim/simulation.ts` | ほとんどの束 | A0 は `records`・`bus`・`ledger` の場所と締めの15段の枠・`DayClose` の型を作り、A4 は `onDayClosed(close)` への切り替えだけ。各束は6章の自分の番に呼び出しを足す |
| `src/shared/protocol.ts` | D(持ち主)と全束 | 型は `protocol/history.ts` に書き、`protocol.ts` には束 A の区切りに1行ずつ足す。PR に「通信を変えた」と書く |
| `financePanel.ts` | D(R-21 で作り直す) | 期間の切り替えと「前の期」だけを足す。R-21 にそのまま移してもらう。束 D の D4 より後に取り込むときは、下の「D4 との順番」のとおり |
| `server/db/schema.ts` の `ACCOUNT` | D(D5) | 本社のアイコンの列 `ACCOUNT.ICON` は、束 D が `schema.ts` に手順を足して作る。束 A は作らず、移す値もない |
| `src/client/main.ts` | D | 613行(`onFiscalClose`)と775行(`next` の分岐)だけ |
| `server/db/schema.ts` | 全束(持ち主は A) | 手順は足すだけ。番号は取り込む直前に付け直す |

D4 との順番
- 束 D の D4 より後に取り込むときは、A3・A4(グラフの期間の切り替えと「前の期」)は、経営のお金のタブ(`ui/mgmt/`)に足す。D4 で経営の画面は `ui/mgmt/` に移るので、`financePanel.ts` には足さない。
- D4 より前に取り込むときは、`financePanel.ts` に足し、D4 で移してもらう。

- `economy.ts` は触らない。決算は `DayClose.fiscal` で受ける(項目3)。
- ほかの束への約束
  - ほかの束は、記録を `sim.records.push()`、明細を `Company.detail()`、1日の数字を `DayClose` で渡すだけにする。
  - テーブルを足したいときは、束 A の `schema.ts` に手順を足す PR を出す。手順は足すだけで、書き換えない。

## 8. リスク
- ファイルが壊れたときの影響
  - 1つのファイルにまとめると、壊れたときにアカウントとチャット・推移が一度に使えなくなる。
  - 毎日の控え(`backup.sh`、`integrity_check` 付き)を今までどおり取り、IT-A-03 で控えからの起動を確かめる。
- ディスクを待つ時間
  - `synchronous=FULL` で、推移と記録の書き込みもディスクを待つようになる。遅いディスクでは、1日の締めが長くなる恐れがある。
  - 4の測定で前後を比べる。長くなりすぎるときは、まとめ書きの間隔を延ばして待つ回数を減らす。
- 一度しか試せない写し
  - 古いファイルの写しは、公開中のワールドで1度しか起きない。IT-A-07 で、公開サーバーの最新の控えでも確かめる。
- 起動の順番に関わる束が多い
  - 起動の順番(3.4)には、束 B(`applyV3Upgrade`)と束 J(まとめての達成)が関わる。
  - 起動の順番は束 B の B1 が A0 のあとに作り、`applyV3Upgrade` の入口を持つ。束 J はその入口に足すだけにする。A4 はその中身のうち DB に関わるものを入れる。

## 9. ユーザーに確かめる点
- 新しく確かめる点はない。
  - 書き戻しの道具をなくすこと、通報を1年で消すことは、ユーザーが決めた。
  - DB を開けないときの扱い、`ACCOUNT_USAGE` の期限、退会した人の通報の名前、古いボリュームを残す期間は、PM が決めた。

## 10. 要件・企画書の直しが要る所(この PR では直さない)
- 企画書25
  - 「ファイルのまま残すもの」の `accounts.public.json`・`profiles.json` と、「お知らせ」の「次の版のワールドへは、ファイルに書き出して渡す」は、Q-02 の決定でなくなる。
  - 「ファイルのまま残すもの」の `traffic.jsonl` は、Q-06 の決定で「v3 で止めて消す」になった。
  - 小さな値の `accounts.nextid`(V3_PLAN.md:536・563)は、今すでに `META.next_id` にある。「ファイルを消すだけ」と直す。
  - 運営の操作の記録・通報は1年で消す(ユーザー決定)。`ACCOUNT_USAGE` は、アカウントがある間は残す。
- R-54 の受け入れ条件
  - 「DB がなくてもゲームが動く」は、3.2 の「DB が使えないとき」の読み方に直す。
  - アカウントを守れないときは止める。古いチャット・推移が壊れていれば `.broken` にして続ける。開いたあとの書き込みの失敗ではゲームを止めない。
- R-55 の触るファイルの `accountsExport.ts` は、A1 で消すので外す。
- 企画書25の足すテーブルに、`SCENARIO_COMPLETION` を足す。

## 11. 00-interfaces.md の10章「束 A」の項目の扱い

| 項目 | 扱った所 |
|---|---|
| 1 `records` の容量 | 3.0(A0)、3.4 ゲームから記録を渡す仕組み |
| 2 起動の順番 | 3.4 起動の順番(作るのは束 B の B1) |
| 3 種類4つ、`DayClose`、economy.ts を触らない | 3.4、3.3 決算の書き方、7章 |
| 4 明細の種類 | 3.4 テーブルの決め方(2.3 を正本に) |
| 5 シナリオの完了 | 3.4 `SCENARIO_COMPLETION` |
| 6 純資産を11番の値で | 3.4 1日の締め |
| 7 `onFiscalClose` の廃止 | 3.4 1日の締め、7章 A4 |
| 8 手順の番号 | 3.2 手順を1本にする |
| 9 `index.ts` の順番 | 7章 取り込む順番 |
| 10 `sim.bus` の登録の場所 | 3.0(A0)、3.4 `sim.bus` の登録の場所 |
| 11 最後のログインの口 | 3.0(A0)、3.4 最後のログイン |
| 12 行数の照合と ROLLBACK | 3.2 写す、5番 |
| 13 DB がないときに止める条件 | 3.2 起動したときの判定 |
| 14 `META.next_id` | 3.2 ほかの扱い、10章 |
| 15 壊れた古いファイルは `.broken` | 3.2 写す、3番。DB が使えないとき |
| 16 名前を変える前に落ちたとき | 3.2 写す、2番 |
| 17 ATTACH・DETACH・列名 | 3.2 写す、4〜6番 |
| 18 `Day` の配列、`PLAY_SEC` | 3.3 テーブル |
| 19 古い決算の通信 | 3.3 経営の画面で古い決算を見る |
| 20 A1 の触るファイル | 3.1、7章 |
| 21 DB がなくても動く PT | PT-A-20 |
| 22 1つの接続 | 3.2 1つの接続をみんなで使う決まり、PT-A-19 |
| 23 消す期限 | 3.2 古い記録を消す |
| 24 通報 | 3.3 通報の動き、プライバシーポリシー |
| 25 6列の埋め方 | 3.3 6列がなかった行の値 |
| 26 `backup.sh` | 3.2 控えと管理のコマンド |
| 27 ディスク待ちの対象 | 3.2 書き込みの回数 |
| 28 `companyHistory` の意味と上限 | 3.4 グラフの期間 |
| 29 A5 の順番・ラベル・VPS | 3.5 |
| 30 PT・IT の追加 | PT-A-06・08〜14・24 |
| 31 `next` の分岐 | 3.1 |
| 32 書き戻しの道具 | 3.1 |
| 33 古いボリューム | 3.5 |
