# Rivalines: 作業する人・エージェントへ

ブラウザで遊ぶ、交通と街づくりのマルチプレイゲーム(TypeScript + Vite + PixiJS + Vitest。サーバーが世界を持つ)。

## 最優先: 日本語の文言
- **プレイヤーが読む日本語(画面名・ボタン・メッセージ・通知・マニュアル・サイト)を1つでも足す・直すときは、書く前に [docs/JAPANESE_RULES.md](docs/JAPANESE_RULES.md) を読み、その手順に従う。** 記憶や語感で決めず、実際の使われ方をウェブで検索し、案を比べて決め、`docs/japanese-review/` に記録する。記録のない文があると、`npm run check` と CI が落ちる。
- プレイヤーが読む日本語(画面・メッセージ・通知・マニュアル・サイト)を、書く・直す・訳すときは、[docs/JAPANESE_STYLE_GUIDE.md](docs/JAPANESE_STYLE_GUIDE.md) と [docs/JAPANESE_GLOSSARY.md](docs/JAPANESE_GLOSSARY.md) に従う。**英語からの直訳はしない**(意味を理解して、日本語として自然に作り直す)。
- 新しい文章を足したら、`npm run check:ja` を実行し、[docs/JAPANESE_QA.md](docs/JAPANESE_QA.md) の10項目で読み直す。表示領域(PC とスマホ)に収まるかも確かめる。**日本語の品質は、機能の完成条件に含まれる。**
- 用語は用語集の表記に統一する(例: メインワールド・競売)。プレイヤー向けの文に「本稼働」「次期バージョン」は使わない。
- 日本語の文を直したら、英語・ドイツ語・フランス語のカタログの `ja:` キーも同じ文に直す。
- 意味やゲームの仕様が変わりそうな言い換えは、勝手にせず、確認事項として報告する(`docs/JAPANESE_AUDIT.md`)。

## 必ず守ること
- **【2026-12-25〜】`develop` は使用不可(読み取り専用に固定)。今後の作業はすべて `develop-v2` から枝を切り、PR の宛先も `develop-v2`(将来 v2 としてリリース)。** 以下の「`develop`」は、すべて `develop-v2` に読み替える。`develop` と `main` には取り込まない。
- **ふだんの作業の取り込み先は `develop`。`main` には取り込まない。** ブランチは `develop` から切り、PR の宛先(base)も `develop` にする。ブランチ → PR(→ develop)→ CI が緑 → Squash and merge。`main` は、リリースのときだけ、リリースをする人が `develop` から取り込む。`main` や `develop` に直接コミットしない。流れは [docs/WORKFLOW.md](docs/WORKFLOW.md)。
- 「マージして」と言われたら、宛先が `develop` の PR だけをマージする。宛先が `main` の PR は、リリースの PR(または hotfix)なので、ユーザーが「リリースして」と言ったときだけ。
- **複数のエージェントが同時に作業する。** 始める前に開いている PR・枝を確かめ、衝突しやすい場所の約束を守る: [docs/MULTI_AGENT.md](docs/MULTI_AGENT.md)。
- プレイヤーに影響する変更には、`src/shared/releaseNews.ts` に9言語の紹介文を追加する。版番号は機能の PR では上げない。`CHANGELOG.md` の `## [未リリース]` に 1 行足す: [docs/VERSIONING.md](docs/VERSIONING.md)。
- 出す前に `npm run check`(型・整形・テスト)。画面が変わるときは、ブラウザで動かして確かめる。
- **`develop-v2` に取り込んだら、そのたびに、自宅のメインワールドへ、ユーザーに言われなくても配置する**(`scripts/home-deploy.sh`。数十秒つながらなくなる)。自宅は検証用。起動と配信を確かめて、ユーザーに報告する。問題がなければ公開サーバー(VPS)に出す: [docs/ENVIRONMENTS.md](docs/ENVIRONMENTS.md)。
- 公開サーバー(VPS)の再起動や再ビルドは、ユーザーの許可があるときだけ。
- コミットの作者のメールは、GitHub の noreply アドレスにする。個人のメールアドレス・名前・秘密の値を、コミット・PR・外部への通信に入れない。
- 他作品のコード・画像・文言をコピーしない。
- **コード中のコメントは英語で書く**(ユーザーに見える文言は、日本語のままでよい。多言語は [docs/I18N.md](docs/I18N.md))。新しく書く・直すコメントから英語にする。すでにある日本語のコメントは、そのファイルを触るときに英語にしてよい(まとめて直す PR は、他の PR と衝突しないよう、フォルダごとに小さく出す)。

## ユーザーへの返事
- ユーザーはコードを読まない。専門用語を避け、平易な短い日本語で書く。見出し・表・絵文字・太字を重ねない。
- できたことと、できていないこと(確かめていないこと)を、分けて正直に書く。

## 参考
- 構成: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) ・ 多言語: [docs/I18N.md](docs/I18N.md) ・ 環境(本稼働と次期版): [docs/ENVIRONMENTS.md](docs/ENVIRONMENTS.md) ・ 公開(VPS): [docs/DEPLOY_VPS.md](docs/DEPLOY_VPS.md) ・ 運営: [docs/OPERATIONS.md](docs/OPERATIONS.md)
