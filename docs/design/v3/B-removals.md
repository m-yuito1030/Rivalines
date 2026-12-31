# v3 の設計: 束 B「なくすもの」(R-15〜R-18)

2027-01-01 作成。企画書 [V3_PLAN.md](../../V3_PLAN.md) の8、要件 [V3_REQUIREMENTS.md](../../V3_REQUIREMENTS.md) の R-15〜R-18 の設計。
画面の文は仮。実装の PR で [JAPANESE_RULES.md](../../JAPANESE_RULES.md) の手順で決める(試作は `projects/ui-mock/v3画面/A/` の「v3 への更新のお知らせ」)。

## 1. 範囲
なくすもの
- 数字だけの競合会社(マルチは20社、1人用は4社)と、その買収・手放し・子会社の利益(R-15)
- 独占権の競売と、今ある独占権(R-16)
- 有料のコンサル(R-17)。助言は無料にして残す
- 上の3つに払ったお金の返金と、その知らせ。マニュアル・ニュース・9言語の文からの説明の削除(R-18)

なくさないもの
- 実際に走る AI 会社、物件の売買(`listings.ts`)、通行料の協定、施設の広告(`AD_TYPES` の `rival` は「近くの他の施設」の倍率で、競合会社とは関係ない)
- 過去のリリースノート(`releaseNews.ts`)と、過去のニュースの記事。履歴なので消さない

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
- 古いセーブを読み込んだあと、最初の tick より前に `applyV3Upgrade(sim, restore)` を1度呼ぶ。`Simulation` のコンストラクタの restore の最後。
- 済んだ印は `SimState.upgrades: { v3?: number }`(行った日の通し番号)として world.sav に入れる。印があれば何もしない。
- 返金と印は同じメモリ上の状態にあり、同じセーブで書かれる。保存の前に落ちたら、古いセーブからもう一度行うだけなので、二重には払わない。
- 新しいワールド(restore なし)は、印を立てるだけ。

### 3.2 返金の中身
会社ごとに次を足し合わせる。オンラインかどうかは問わない。AI 会社も同じ扱い。

| 理由 | 額 | 元の値 |
|---|---|---|
| 買収した競合会社 | `acquirePrice(r)`(更新の時点の企業価値 × 1.15、千円単位で丸め) | `restore.rivals` の `acquired && acquiredBy === id`。1人用は `acquiredBy` がないので自社 |
| 独占権 | `right.paid` の全額 | `restore.auctions.rights` の `owner === id` |
| コンサル | `CONSULT.fee`(100万円) | `Company.consult` がある会社 |

- 受付中の競売(`lots`)は取り消す。入札額はまだ払われていない(締め切りで払う)ので、返金は要らない。
- 返金額が0の会社には、知らせを作らない。
- 削除済みの会社の分は払わない(会社がないため)。

### 3.3 お金の扱い
- `Company` に `refund(amount)` を足す。`cash` を増やし、`total.refund` と `today.refund` に記録する。
- `refund` は `REVENUE_CATS` に入れない。だから利益(`profitTotalOf`)、1日の売上、決算の法人税、週間ランキングの利益には入らない。
- 経営の「お金」のタブには「返金(v3 への更新)」の1行として出す(束 D の R-21 が出し方を決める。区分の名前は `CAT_LABEL.refund`)。
- 週間ランキングの純資産: 更新の前と後で、会社ごとに `netWorth(assetValue(...))` を測り、その差を `Weekly` の基準値(`base.nw`)に足す。これで、今週の伸びは返金と子会社の評価がなくなった分の影響を受けない。`Weekly` に `shiftBase(id, dNw)` を足す。
- 株価と信用の計算は、次の1日の締めから新しい純資産で動く。子会社の評価(×0.7)が消えて、返金(×1.15)が入るので、純資産は増える方向にしか動かない。
- お金の動きの明細(R-56、束 A)には、理由ごとに1行ずつ書く。束 A が先に入っていなければ、`sim.onMoneyDetail?.()` のフックだけ用意しておき、後から束 A がつなぐ。

### 3.4 知らせ
- `Company.notices: Notice[]` を足す(会社のセーブに入る)。形は `{ id, kind: 'v3-upgrade', day, refunds: { reason: 'rival' | 'right' | 'consult', name?: string, amount: number }[] }`。束 J が `goals` の項目を同じ知らせに足す。
- サーバーは、会社がログインしたときと、つながっている間に知らせが増えたときに、未読の知らせを送る(`protocol.ts` に `notices` を足す)。
- 画面で閉じると `notice-ack` を送り、サーバーはその知らせを消す。知らせの画面は試作A の「v3 への更新のお知らせ」。画面の組み込みは束 D と相談して、この束では最小の窓(`src/client/ui/noticeModal.ts`)を作る。
- ニュースの「自社」にも1件残す(返金の合計)。場所はない。

### 3.5 なくすセーブの項目
- 更新のあとのセーブには `rivals`・`rivalRng`・`auctions` を書かない。読み込みでは、更新に使ったあと捨てる。
- `rivalRng` は競合会社のためだけの乱数の流れで、ほかの乱数(街・公共施設)とは別。消しても、ほかの動きは変わらない。
- 古いセーブの競合会社が持つ施設(`owner: 'city'` かつ `ownerId` あり)は、`ownerId` を外して物件(売りに出ている施設)にする。`listedDay` は更新の日にする。28日買い手がなければ今の決まりどおり取り壊される。今のワールドで何件あるかは、実装の PR で公開中のワールドの控えを数えて PR に書く。多ければ PM に相談する。

## 4. コードの変更
| ファイル | 変更 |
|---|---|
| `economy/rivals.ts` | 削除。`acquirePrice` だけ `v3Upgrade.ts` に移す(返金の計算に使う) |
| `economy/auctions.ts`・`.test.ts` | 削除。`Right`・`Lot` の型だけ `v3Upgrade.ts` に残す(古いセーブを読むため) |
| `economy/consultTerms.ts` | `CONSULT` は返金額のためだけに `v3Upgrade.ts` へ移し、削除 |
| `economy/consult.ts` | `advice.ts` に名前を変える。`consultTips` → `adviceTips`。`rival` の助言と `rivals` の引数を外す。`ConsultInput` → `AdviceInput` |
| `economy/economy.ts` | `subsidiary`・`acquire`・`consult` を `REVENUE_CATS`・`COST_CATS` から外す。ただし `CAT_LABEL` と古い `total` の値は残す(過去の決算を読めるように)。`endOfDay` と `assetValue` から `rivals` の引数を外す。`consult` の項目と契約の処理を外す。`refund()`・`notices` を足す |
| `economy/weekly.ts` | `rivals` の引数を外す。`shiftBase` を足す |
| `economy/ranking.ts` | `CompanyRow.subsidiary` を外す |
| `sim/simulation.ts` | `rivals`・`rivalRng`・`auctions`・`auctionDay`・`stepRivals` を外す。会社を消すときの競合会社と独占権の後始末を外す。restore の最後で `applyV3Upgrade` を呼ぶ |
| `facility/cityBusiness.ts` | `_rivals` の引数を外す |
| `server/commands/finance.ts` | `consult-on`・`consult-off`・`rival-buy`・`rival-sell` を外す。古い画面から来たら「この機能は終了しました」で断る |
| `server/commands/business.ts` | 入札を外す(同じく断る) |
| `server/commands/place.ts` | `blockingRight` の確認を外す |
| `server/replicate.ts`・`economyApi.ts` | `rivals`・`auctions` を送らない。`acquirePrice` の再輸出を外す。`notices` を送る |
| `src/shared/protocol.ts` | 上の操作、入札、`rivals`・`auctions` を外す。`notices` と `notice-ack` を足す。PR に「通信を変えた」と書く。束 D の R-21 より先に取り込む |
| `src/client/ui/auctionPanel.ts`・`consultPanel.ts` | 削除。助言は `advicePanel.ts`(料金なし、契約のボタンなし)として、今のコンサルと同じ入口に置く。束 J が目標の画面の「おすすめ」のタブへ移す |
| `src/client/ui/financePanel.ts` | 買収の表を外す |
| `src/client/main.ts` | 競売・コンサルの窓とボタン、ランキングに競合会社を混ぜる処理を外す。呼び出しの数行だけ変え、PR に書く |
| `src/client/connection/mirror.ts`・`watch/main.ts`・`app/auth.ts` | `rivals`・`auctions` を外す |
| `index.html` | `auction-modal`・`consult-modal`・`consultBtn` を外す |

## 5. 文
- 9言語(`src/shared/i18n/*/panels.ts`・`server.ts`)から、使わなくなったキーを消す。`server/i18n.test.ts` が、どの言語にも同じキーがあることを確かめる。
- マニュアル(`public/manual.html`・`manual.en.html`。競合会社・独占権・コンサル・買収・子会社に触れる行は約24行)から説明を外す。`server/manual.test.ts` に「なくした機能の言葉が出ない」を足す。
- `docs/JAPANESE_GLOSSARY.md` の競売・独占権・コンサルの項目に「v3 で廃止」と書く。
- 新しい文は、返金の知らせ、断るときの文(「この機能は終了しました」)、`CAT_LABEL.refund`。どれも JAPANESE_RULES の手順で決め、確認の記録を `docs/japanese-review/` に残す。

## 6. 性能
- 毎日の `stepRivals`(20社)と `auctionDay` がなくなる。毎 tick の処理は増えない。
- 更新の処理は1度だけで、会社の数と施設の数に比例する。毎秒の通信から `rivals`(20社分の株価60日分)と `auctions` が消えて、通信は減る。前後の数字を PR に書く(R-58)。

## 7. テスト(PT)
`src/shared/sim/upgrade/v3Upgrade.test.ts` を作る。古いセーブは、v2 の形の `SimState` をテストの中で組み立てる。
1. 競合会社を2社買った会社に、更新の時点の企業価値 × 1.15 が払われる。買っていない会社には払われない。
2. 独占権を2つ持つ会社に、`paid` の合計が払われる。受付中の競売は消え、誰にも払われない。
3. コンサルと契約中の会社に100万円が払われ、契約はなくなる。
4. 印のあるセーブを読むと、何も払われない。更新したあと保存して読み直しても、二重に払われない。
5. 返金で、`profitTotalOf` と決算の法人税が変わらない。週間ランキングの今週の純資産の伸びが、更新の前と同じ。
6. 返金のある会社にだけ知らせができる。`notice-ack` で消え、保存して読み直しても戻らない。
7. 競合会社が持っていた施設が物件になる。プレイヤーの施設、路線、街は変わらない(数と中身を比べる)。
8. 1人用(`multi` でない)のセーブでも、自社に返金される。
9. どの街にも、ほかの会社の独占権に関係なく施設を建てられる(`place.ts` のテスト)。
10. 古い画面から `rival-buy`・`consult-on`・入札が来ても、断るだけで落ちない。
11. `adviceTips` が `rival` を出さず、ほかの助言は今と同じ(`consult.test.ts` を `advice.test.ts` に移す)。
12. 9言語のキーがそろっている。マニュアルになくした機能の言葉がない。

## 8. 結合で確かめること(IT)
- 公開中のワールドの控えを v3 で読み込み、会社ごとの返金額の一覧を出し、手で計算した額と合う(束 L の R-57)。
- 知らせがログインのときに出て、閉じたら次から出ない。スマホでも閉じられる。
- 束 J の目標の達成済みが同じ知らせに入る(束 J の IT)。

## 9. PR の分け方と順番
1. B1: `v3Upgrade.ts`、`Company.refund`・`notices`、`Weekly.shiftBase`、知らせの通信と最小の窓。この時点では返金するものがない(土台だけ)
2. B2(R-15): 競合会社と買収をなくし、B1 に返金を足す
3. B3(R-16): 競売と独占権をなくし、返金を足す
4. B4(R-17): コンサルをなくし、助言を `advicePanel.ts` に。返金を足す
5. B5(R-18 の文): 9言語・マニュアル・用語集

- B2〜B4 は `protocol.ts`・`economy.ts`・`simulation.ts`・`main.ts` を順に触るので、同時に作らず順に出す。B1 の後なら、B5 は並行できる。
- 束 D の R-21(経営の画面)は B4 の後に始める。束 E の R-33(`economy.ts`)は B2 の後。
- 各 PR に古いセーブを読むテストを付ける(R-57)。

## 10. 決めておくこと・危ないこと
- 競合会社が持つ施設を物件にすると、28日で取り壊されるものが出るかもしれない。数を数えてから決める(3.5)。
- 子会社の利益が毎日入っていた会社は、1日の収入が下がる。企画書8のとおりで、返金で埋め合わせる。知らせの文に「毎日の子会社の利益はなくなります」と書く。
- 古い画面がつながったままのとき、なくした操作は断るだけにする。版の確かめ(29、束 K)で読み込み直しになるので、長くは残らない。
