# v3 の設計: 束 B「なくすもの」(R-15〜R-18)

2027-01-01 作成。束をまたぐ約束 [00-interfaces.md](00-interfaces.md) の10章「束 B」に合わせて直した(同日)。名前と形が食い違うときは 00-interfaces.md を優先する。企画書 [V3_PLAN.md](../../V3_PLAN.md) の8、要件 [V3_REQUIREMENTS.md](../../V3_REQUIREMENTS.md) の R-15〜R-18 の設計。
画面の文は仮。実装の PR で [JAPANESE_RULES.md](../../JAPANESE_RULES.md) の手順で決める(試作は `projects/ui-mock/v3画面/A/` の「v3 への更新のお知らせ」)。

## 1. 範囲
なくすもの
- 数字だけの競合会社(マルチは20社、1人用は4社)と、その買収・手放し・子会社の利益(R-15)
- 独占権の競売と、今ある独占権(R-16)
- 有料のコンサル(R-17)。助言は無料にして残す
- 上の3つに払ったお金の返金と、その知らせ。マニュアル・ニュース・9言語の文からの説明の削除(R-18)

なくさないもの
- 実際に走る AI 会社、物件の売買(`listings.ts`)、通行料の協定、施設の広告(`AD_TYPES` の `rival` は「近くの他の施設」の倍率で、競合会社とは関係ない)

## 2. 今の作り
| もの | 置き場所 | セーブ |
|---|---|---|
| 競合会社 | `src/shared/sim/economy/rivals.ts`(`Rival`、`createRivals`・`stepRivals`・`acquireRival`・`divestRival`、`ACQUIRE_PREMIUM = 1.15`) | `SimState.rivals`、`SimState.rivalRng` |
| 子会社の利益 | `Company.endOfDay` が `earn('subsidiary', r.profit)` | `Company.today/total.subsidiary` |
| 子会社の評価 | `assetValue()` が `r.value * 0.7` を足す | なし(毎回計算) |
| 競売と独占権 | `auctions.ts`(`Auctions`、`blockingRight`)、`Simulation.auctionDay`、`server/commands/business.ts`(入札)、`place.ts`(建てるときの確認) | `SimState.auctions`(`lots`・`rights`。`rights[].paid` に落札額) |
| 落札の支払い | `settleDay` → `spend('acquire', amount)` | `total.acquire`(買収と同じ区分) |
| コンサル | `consult.ts`(助言 `consultTips`)、`consultTerms.ts`(`CONSULT = { fee: 1_000_000, days: 30 }`)、`Company.consult = { next }`、`server/commands/finance.ts` の `consult-on`・`consult-off` | `Company.consult`、`total.consult` |
| 通信 | `protocol.ts` の `rival-buy`・`rival-sell`・`consult-on`・`consult-off`・入札、毎秒の `rivals`・`auctions` | — |
| 画面 | `financePanel.ts`(買収の表)、`auctionPanel.ts`、`consultPanel.ts`、`main.ts`(ランキングに競合会社を混ぜる 630〜650行)、`mirror.ts`、`watch/main.ts`・`app/auth.ts`(空の `rivals`) | — |

競合会社が持つ施設(`owner: 'city'` かつ `ownerId` あり)は、今のコードでは新しく作られない(`spawnCityBusiness` の `_rivals` は使っていない)。古いセーブにだけ残っている可能性がある。

## 3. v3 への更新の処理(R-18 の共通部品)
新しいファイル `src/shared/sim/upgrade/v3Upgrade.ts` に置く。束 J(更新時の目標の達成済み)も同じ入口を使う。

### 3.1 いつ、何回
- 呼ぶ場所は `server/index.ts` の `loadWorld`(セーブから `new Simulation(...)` を作る所)だけにする。`Simulation` のコンストラクタでは呼ばない。画面側(`app/auth.ts`・`watch/main.ts`)も restore で `Simulation` を作り、テストの多くは `upgrades` のない状態を渡すため。
- 済んだ印は、種類ごとに分ける: `SimState.upgrades: { v3Rivals?: number; v3Rights?: number; v3Consult?: number; v3Goals?: number; v3Stations?: number; v3Money?: number; v3Assets?: number }`(行った日の通し番号)。`v3Goals` は束 J、`v3Stations` は束 C(古い駅の置き換え。置き換える場所は `transitStore.restore` の側)、`v3Money`(更新日のまとめ払いと古さの倍率の基準の日)と `v3Assets`(建設費の二重計上の直しの差分)は束 E が立てる(E-staff-money.md の2章・3章・5章)。world.sav に入れる。印が1つだけだと、B1 だけ入った版で起動した時点で印が立ち、あとから入る B2〜B4 と束 J の達成済みが走らなくなる。
- 各段階は、自分の印がなければ行い、行ったら印を立てる。どの版のセーブから更新しても、残りの段階だけが1度ずつ行われる。B1 の段階では返金の段階がまだないので、印は1つも立たない。
- 新しいワールド(restore なし)は、すべての印(`v3Money`・`v3Assets` を含む)を立てるだけ。
- 起動の順番の形は、B1 が束 A の A0(`sim.records` の骨組み)のあとに作る(PM 決定)。DB に関わる中身(`drain()` を DB に書く、起動したときの `setLastLogin`)は束 A の A4 で入る。A4 より前は、`drain()` で取り出した物は捨てられる。順番は 00-interfaces.md の1.2 のとおり: 「`Simulation` を作る → `sim.records.enabled = true` → v3 への更新(この `applyV3Upgrade` と、束 J のまとめ達成)→ world.sav を1回保存 → `sim.records.drain()` で DB に書く → つなぎ(WebSocket)を受け付ける」。
- 返金と印は同じメモリ上の状態にある。保存の前に落ちたら、古いセーブからもう一度行うだけなので二重には払わない。返金の明細は `sim.records` にたまったまま保存の後で書かれるので、落ちても明細は二重にならない。

### 3.2 返金の中身
会社ごとに次を足し合わせる。オンラインかどうかは問わない。AI 会社も同じ扱い。

| 理由 | 額 | 元の値 |
|---|---|---|
| 買収した競合会社 | `acquirePrice(r)`(更新の時点の企業価値 × 1.15、千円単位で丸め) | `restore.rivals` の `acquired && acquiredBy === id`。`acquired` なのに `acquiredBy` がないもの(マルチになる前の古い形)は、誰にも払わず、件数をログに残す |
| 独占権 | `right.paid` の全額 | `restore.auctions.rights` の `owner === id` |
| コンサル | `CONSULT.fee`(100万円) | `Company.consult` がある会社 |

- 受付中の競売(`lots`)は取り消す。入札額はまだ払われていない(締め切りで払う)ので、返金は要らない。
- 知らせは、知らせる項目が1つでもある会社に作る。返金が0でも、束 C の古い駅の置き換えだけがあった会社や、束 J の達成済みだけがあった会社、束 E の研修・資産の項目だけがあった会社にも作る。項目が何もない会社には作らない。
- 削除済みの会社の分は払わない(会社がないため)。今のサーバーはすべて `multi: true` で、1人用のセーブはない。

### 3.3 お金の扱い
- 返金は `company.earn('refund', amount)` で入れる。`refund()` という別の関数は作らない。
- 分類 `refund` の印は 00-interfaces.md の2.2 のとおり、`CAT_CLASS` の `day`・`fiscal`・`asset` のどれも付けない。だから利益(`profitTotalOf`)、1日の売上、`history`、決算(法人税を含む)、資産のどれにも入らない。`CAT_CLASS` は束 E の E1 で入る。E1 より前の B の PR では、`refund` を `REVENUE_CATS` に入れないことで同じ結果にする。
- 今の経営の画面(`financePanel.ts:120-124` の売上と費用の表)は `REVENUE_CATS`・`COST_CATS` だけを並べるので、`refund` は出ない。束 D の R-21 までは、表の下に `total.refund` が0でないときだけ「返金(v3 への更新)」の1行を足す。R-21 の「お金」のタブでは、売上・費用とは別の「特別な入金」として出す(出し方は束 D)。区分の名前は `CAT_LABEL.refund`。
- 週間ランキングの純資産: 更新の前と後で、会社ごとに `netWorth(assetValue(...))` を測り、その差を `Weekly` の基準値(`base.nw`)に足す。これで、今週の伸びは返金と子会社の評価がなくなった分の影響を受けない。`Weekly` に `shiftBase(id, dNw)` を足す。
- 束 J の設計書にある `weekly.offset` は、この `Weekly.shiftBase(id, dNw)` のこと。束 J の報酬・寄付も同じ関数を使う。
- 株価と信用の計算は、次の1日の締めから新しい純資産で動く。子会社の評価(×0.7)が消えて、返金(×1.15)が入るので、純資産は増える方向にしか動かない。
- お金の動きの明細(R-56、束 A の `MONEY_ENTRY`)には、理由ごとに1件ずつ `company.detail('refund_rival' | 'refund_rights' | 'refund_consult', amount, { note })` で書く(00-interfaces.md の1.3・2.3)。`note` には競合会社の名前、または街と施設の種類を入れる。`detail` は `company.ledger` を通して `sim.records` に入れるだけで、DB への書き込みは束 A が持つ。`onMoneyDetail` は作らない。
- `sim.records.enabled` が false のとき(画面の中、観戦ページ、テスト)は明細は書かれない。返金そのものは同じように行われる。

### 3.4 知らせ
- 使い分けは 00-interfaces.md の3章のとおり。v3 への更新のお知らせは、つないでいない会社にも残す必要があるので `Company.notices` に持つ。
- `Company.notices: CompanyNotice[]` を足す(会社のセーブに入る)。型の名前は、画面の短い通知(束 D の notify)と紛れないよう `CompanyNotice` にする。`CompanyNotice` は `kind: 'v3-upgrade' | 'event'` の合併型にする(PM 決定。00-interfaces.md 3章)。`'event'` は、つないでいない間の出来事を `{ id, kind: 'event', day, ev: CompanyEvent }` としてそのまま包む(束 I の PR 3 の振り分けが入れる。文は `frame.ev` と同じ `registerEventText` で出す)。`'v3-upgrade'` の形は `{ id, kind: 'v3-upgrade', day, refunds: { reason: 'rival' | 'right' | 'consult', name?: string, amount: number }[], goals?: number[], stations?: number, training?: number, assetFix?: { before: number; after: number } }`。`goals` は束 J がまとめて達成済みにした目標の番号の一覧(J-goals-balance.md の12章)、`stations` は束 C が置き換えた古い駅の数。`training` は束 E が受け継がなかった研修の段階(1〜5。段階0の会社には付けない)、`assetFix` は束 E の建設費の二重計上の直しで純資産が下がった会社の、更新の前と後の純資産(E-staff-money.md の2章・3章)。B1 で型にすべて用意し、B は `refunds` だけを埋める。束 J が達成済みにした目標の項目を、束 C が古い駅の置き換えの項目を、束 E が研修と資産の項目を、同じ知らせに足す。
- 束 J の設計書にある `v3Notice` は、この `Company.notices` の `kind: 'v3-upgrade'` の知らせのこと。
- `Company.notices` は、更新のお知らせのほか、つないでいない間に起きた出来事(事故・達成・公募の結果など)も入れる共通の置き場所になる。つないでいる会社への出来事は `frame.ev` で送り、`notices` とは二重に入れない(3章)。
- サーバーは、会社がログインしたときと、つながっている間に知らせが増えたときに、未読の知らせを新しいメッセージ `{ type: 'notices'; list: CompanyNotice[] }` で送る(`protocol.ts` に足す)。束 D の画面はこのメッセージで受け取る。
- 画面で閉じると `notice-ack` を送り、サーバーはその知らせを消す。知らせの画面は試作A の「v3 への更新のお知らせ」。画面は新しく作らず、束 D の shell の部品(`notify` の「閉じるまで残る」形、`shell/notice.ts`)で出す。
- ニュースの「自社」にも1件残す(返金の合計)。場所はない。文は「v3 への更新に伴う返金」のような言い方にし、競売・買収・競合会社・独占権・コンサルなどの機能の名前は出さない(過去の競売・買収の記事を消すユーザー決定と衝突しないように。5.1)。理由ごとの内訳は、お知らせ(`notices`)と明細にだけ出す。

### 3.5 なくすセーブの項目
- 更新のあとのセーブには `rivals`・`rivalRng`・`auctions` を書かない。読み込みでは、更新に使ったあと捨てる。
- `rivalRng` は競合会社のためだけの乱数の流れで、ほかの乱数(街・公共施設)とは別。消しても、ほかの動きは変わらない。
- 古いセーブの競合会社が持つ施設(`owner: 'city'` かつ `ownerId` あり)は、`ownerId` を外して物件(売りに出ている施設)にする。`listedDay` は更新の日にする。28日買い手がなければ今の決まりどおり取り壊される。自宅の v2 のワールドの控え(2026-12-31 18:53)では、施設165件のうち0件だった(競合会社20社、買収・独占権・入札・コンサルの契約もすべて0)。公開中のワールドの控えは、実装の PR で同じように数えて PR に書く。多ければ PM に相談する。

## 4. コードの変更
| ファイル | 変更 |
|---|---|
| `economy/rivals.ts` | 削除。`acquirePrice` だけ `v3Upgrade.ts` に移す(返金の計算に使う) |
| `economy/auctions.ts`・`.test.ts` | 削除。`Right`・`Lot` の型だけ `v3Upgrade.ts` に残す(古いセーブを読むため) |
| `economy/consultTerms.ts` | `CONSULT` は返金額のためだけに `v3Upgrade.ts` へ移し、削除 |
| `economy/consult.ts` | `advice.ts` に名前を変える。`consultTips` → `adviceTips`。`rival` の助言と `rivals` の引数を外す。`ConsultInput` → `AdviceInput` |
| `economy/economy.ts` | `subsidiary`(売上)と `acquire`(費用)は分類に残す。`acquire` は物件の購入で使い続け(`server/commands/finance.ts:83`、`server/ai.ts:635`、`forSalePanel.ts:54`)、`subsidiary` は外すと `profitTotalOf` の累計と週間ランキング・`replicate.ts:505` が動くため。どちらも、これから値が増えないだけにする。`consult` は今も `COST_CATS` になく、決算の upkeep の行にだけ入っている(00-interfaces.md の2.1)。`CAT_LABEL` と決算の扱いは残す(過去の `total.consult` と決算を読めるように)。`endOfDay` と `assetValue` から `rivals` の引数と子会社の利益・評価を外す。`Company.consult` と契約の処理を外す。`notices` を足す(返金は `earn('refund', …)`) |
| `economy/weekly.ts` | `rivals` の引数を外す。`shiftBase` を足す |
| `economy/ranking.ts` | `CompanyRow.subsidiary` を外す |
| `sim/simulation.ts` | `rivals`・`rivalRng`・`auctions`・`auctionDay`・`stepRivals` を外す。会社を消すときの競合会社と独占権の後始末を外す。`applyV3Upgrade` は呼ばない(`server/index.ts` の `loadWorld` から呼ぶ。3.1) |
| `facility/cityBusiness.ts` | `_rivals` の引数を外す |
| `server/commands/finance.ts` | `consult-on`・`consult-off`・`rival-buy`・`rival-sell` を外す。古い画面から来たら、新しい文は作らず今の「不正な操作です」で断る |
| `server/commands/business.ts` | 入札を外す(同じく「不正な操作です」で断る) |
| `server/commands/place.ts` | `blockingRight` の確認を外す |
| `server/replicate.ts`・`economyApi.ts` | `rivals`・`auctions` を送らない。`acquirePrice` の再輸出を外す。`notices` を送る |
| `src/shared/protocol.ts` | 上の操作、入札、`rivals`・`auctions` を外す。`notices` と `notice-ack` を足す。PR に「通信を変えた」と書く。束 D の R-21 より先に取り込む |
| `src/client/ui/auctionPanel.ts`・`consultPanel.ts` | 削除。助言は `advicePanel.ts`(料金なし、契約のボタンなし)として、今のコンサルと同じ入口に置く。束 J が目標の画面の「おすすめ」のタブへ移す |
| `src/client/ui/financePanel.ts` | 買収の表を外す。R-21 までの返金の1行(3.3) |
| `src/client/ui/rankingPanel.ts` | 70行の「競合会社は経営画面(F)から買収できます…」の文を外す |
| `src/client/style.css` | 313〜337行の `#auction-modal`・`#consult-modal` を外す。束 D の持ち物なので、その行だけを消し、PR に書く |
| `docs/ARCHITECTURE.md` | 競合会社・競売・コンサルの説明を外す |
| `src/client/main.ts` | 競売・コンサルの窓とボタン、ランキングに競合会社を混ぜる処理を外す。呼び出しの数行だけ変え、PR に書く |
| `src/client/connection/mirror.ts`・`watch/main.ts`・`app/auth.ts` | `rivals`・`auctions` を外す |
| `index.html` | `auction-modal`・`consult-modal`・`consultBtn` を外す |
| `server/index.ts` | `loadWorld` で、00-interfaces.md の1.2 の順番(records を有効 → `applyV3Upgrade` で更新 → world.sav を保存 → `drain()` → つなぎを受け付ける)で動かす(3.1) |

## 5. 文
- 9言語(`src/shared/i18n/*/panels.ts`・`server.ts`)から、使わなくなったキーを消す。`server/i18n.test.ts` が、どの言語にも同じキーがあることを確かめる。
- マニュアル(`public/manual.html`・`manual.en.html`。競合会社・独占権・コンサル・買収・子会社に触れる行は約24行。410行の「ランキングや競売を有利に」と518行の独占権の確認を含む)から説明を外す。`server/manual.test.ts` に「なくした機能の言葉が出ない」を足す。
- 入口のページ `public/ja.html` の67行「ランキング・競売・提携・チャット」から競売を外す(ほかの言語の入口も同じ行を直す)。
- 入口の紹介文(`portal/portal.js` の `feat3` の「競合会社を買収」)と、ボタンの説明(`ja/ui.ts` の `ui.cash.title`・`ui.finBtn.title` の「買収」)も直す。9言語とも。
- 利用規約(`public/terms.html:29`、`terms.en.html:30`)の「競り」の記述は直す(2027-01-01 ユーザー決定)。禁止事項の例から「競り」を外し、改定日を更新する。改定は運営のお知らせで告知する。

### 5.1 過去のニュースとリリースノートから消す(2027-01-01 ユーザー決定)
競売や買収(競合会社・独占権・コンサルを含む)に触れた過去の記事とリリースノートは、これからの記事に出さないだけでなく、過去の分からも消す。

| 消す対象 | 保存先 | 調べた結果(develop-v3、2027-01-01) | 方法 |
|---|---|---|---|
| 街のニュース | world.sav の `news`(`TownNews`)。束 A の後は DB の `TOWN_NEWS` | 記事の種類は `plan`・`start`・`done`・`pop` だけで、競売・買収の記事はない | 消すものはない。今後もこの種類を足さないことを、テストで確かめる |
| Rivalines のニュース(リリースノート) | `src/shared/releaseNews.ts`(9言語の本文) | 競売・買収・コンサルに触れた項目は見つからなかった | 実装の PR で9言語の本文をもう一度検索する。見つかれば、項目ごと消すか、その文だけを外す。`releaseNews` の id は欠番にし、詰めない(読んだ印がずれないように) |
| 運営のお知らせ | `announcements.json`(R-55 で DB に移る) | 中身は公開サーバーと自宅のデータにあり、リポジトリにはない | v3 への更新のとき、本文を検索して該当する記事を消す。DB に移った後なら `DELETE_FLAG = 1` にする。消した件数と題名を、運営の操作の記録に残す。先に件数を公開サーバーの控えで数え、PM に見せてから消す |
| CHANGELOG.md(該当5行)と GitHub の Releases | リポジトリと GitHub | プレイヤーがゲームの中で見るものではない、開発の記録 | 残す(00-interfaces.md の10章 B の8。プレイヤーが読む面ではないため) |
- `docs/JAPANESE_GLOSSARY.md` の競売・独占権・コンサルの項目に「v3 で廃止」と書く。
- 新しい文は、返金の知らせと `CAT_LABEL.refund` だけ。断るときは今の「不正な操作です」を使う。新しい文は JAPANESE_RULES の手順で決め、確認の記録を `docs/japanese-review/` に残す。

## 6. 性能
- 毎日の `stepRivals`(20社)と `auctionDay` がなくなる。毎 tick の処理は増えない。
- 更新の処理は1度だけで、会社の数と施設の数に比例する。毎秒の通信から `rivals`(20社分の株価60日分)と `auctions` が消えて、通信は減る。前後の数字を PR に書く(R-58)。

## 7. テスト(PT)
`src/shared/sim/upgrade/v3Upgrade.test.ts` を作る。古いセーブは、v2 の形の `SimState` をテストの中で組み立てる。
1. 競合会社を2社買った会社に、更新の時点の企業価値 × 1.15 が払われる。買っていない会社には払われない。
2. 独占権を2つ持つ会社に、`paid` の合計が払われる。受付中の競売は消え、誰にも払われない。
3. コンサルと契約中の会社に100万円が払われ、契約はなくなる。
4. 印のあるセーブを読むと、何も払われない。更新したあと保存して読み直しても、二重に払われない。
5. 途中の段階のセーブ(例: `v3Rivals` だけ立っている)から更新すると、残りの段階(独占権・コンサル)だけが1度ずつ払われ、競合会社の分は払われない。
6. 返金で、`profitTotalOf` と決算の法人税が変わらない。週間ランキングの今週の伸び(純資産・旅客・利益の3つ)と、`standings`・`winners` の順位が、更新の前と後で同じ。
7. 更新の後の1日の締めで、`subsidiary` に値が入らず、`assetValue` に子会社の評価が入らない。
8. 削除された会社の分は払われない(`acquiredBy`・`right.owner` が今いない会社を指すとき)。
9. `loadWorld` が 1.2 の順番(records を有効にする → 更新 → 保存 → `drain()` → つなぎを受け付ける)で動く。保存の前に落ちたとして古いセーブから読み直しても、返金と明細(`refund_rival`・`refund_rights`・`refund_consult`)が二重にならない。明細は返金1件につき1件で、`note` に名前が入る。
9b. 返金が0で、束 C の古い駅の置き換え(または束 J の達成済み、束 E の研修・資産の項目)だけがある会社にも、`v3-upgrade` の知らせが1件できる。項目のない会社にはできない。
10. 知らせる項目がある会社にだけ知らせができる。`notice-ack` で消え、保存して読み直しても戻らない。
11. 競合会社が持っていた施設が物件になる。プレイヤーの施設、路線、街は変わらない(数と中身を比べる)。
12. `acquired` なのに `acquiredBy` がない競合会社は、誰にも払われず、ほかの返金は変わらない。
13. どの街にも、ほかの会社の独占権に関係なく施設を建てられる(`place.ts` のテスト)。
14. 古い画面から `rival-buy`・`consult-on`・入札が来ても、「不正な操作です」で断るだけで落ちない。
15. `adviceTips` が `rival` を出さず、ほかの助言は今と同じ(`consult.test.ts` を `advice.test.ts` に移す)。
16. 9言語のキーがそろっている。マニュアルになくした機能の言葉がない。
17. 街のニュースの種類に、競売・買収の記事がない。`releaseNews.ts` の9言語の本文に、なくした機能の言葉がない。
18. 運営のお知らせの削除は、該当する記事だけに `DELETE_FLAG` が立ち、ほかの記事は残る(R-55 の後)。

## 8. 結合で確かめること(IT)
- 公開中のワールドの控えを v3 で読み込み、会社ごとの返金額の一覧を出し、手で計算した額と合う(束 L の R-57)。
- 知らせがログインのときに出て、閉じたら次から出ない。スマホでも閉じられる。
- 束 J の目標の達成済みが同じ知らせに入る(束 J の IT)。

## 9. PR の分け方と順番
1. B1: 束 A の A0 のあと。`v3Upgrade.ts`(段階ごとの印の仕組み)、`loadWorld` からの呼び出しと、起動の順番の形(records を有効 → 更新 → 保存 → `drain()`)、`Company.notices`(返金は `earn('refund', …)`)、`Weekly.shiftBase`、知らせの通信。この時点では返金する段階がなく、印は立たない(土台だけ)
2. B2(R-15): 競合会社と買収をなくし、B1 に返金を足す。明細は A0 の `Company.detail` で書く(B3・B4 も同じ)。ニュースの「自社」の返金の合計(3.4)は、段階の `run` には書かず、`applyV3Upgrade` の共通の後処理(段階のあと、知らせを作るループの中で `refunds` を会社ごとに合計する所)で `sim.companyNews` に1件入れる(B3・B4 の返金も同じ1件に合わさる)
3. B3(R-16): 競売と独占権をなくし、返金を足す
4. B4(R-17): コンサルをなくし、助言を `advicePanel.ts` に。返金を足す
5. B5(R-18 の文): 9言語・マニュアル・用語集

- B2〜B4 は `protocol.ts`・`economy.ts`・`simulation.ts`・`main.ts` を順に触るので、同時に作らず順に出す。B1 の後なら、B5 は並行できる。
- 束 D の R-21(経営の画面)は B4 の後に始める。
- `economy.ts` は A0(`detail` の口)→ B2〜B4 → E1 の順に触る(00-interfaces.md 5.3)。束 E は B4 の後に `economy.ts` を触り始める。B は `CAT_CLASS` の表を触らない(`refund` は E1 が入れる)。
- 各 PR に古いセーブを読むテストを付ける(R-57)。

## 10. 決めておくこと・危ないこと
- 競合会社が持つ施設を物件にすると、28日で取り壊されるものが出るかもしれない。数を数えてから決める(3.5)。
- 子会社の利益が毎日入っていた会社は、1日の収入が下がる。企画書8のとおりで、返金で埋め合わせる。知らせの文に「毎日の子会社の利益はなくなります」と書く。
- 古い画面がつながったままのとき、なくした操作は断るだけにする。版の確かめ(29、束 K)で読み込み直しになるので、長くは残らない。
