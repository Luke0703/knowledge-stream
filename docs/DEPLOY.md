# Knowledge Stream — 本番デプロイチェックリスト

- 位置づけ: 初回本番公開と、その後の本番更新のための手順書。ステージングで検証済みの状態を「あとは実行するだけ」に保つことが目的。
- 大原則（AGENTS.md）: **本番デプロイは Kazuki の承認のもとで実施する**。このチェックリストの実行自体が承認の代替にはならない。
- 環境分離（`wrangler.jsonc`）: トップレベル = ローカル開発専用（database_id はゼロIDで、リモート誤爆防止）。migration の適用は `--env staging` / `--env production` を明示する。**ただし `wrangler deploy` に `--env` を付けると Vite プラグイン生成設定（トップレベル＝ローカル用ゼロID D1）を掴んで検証エラー（code 10181）で失敗する（2026-11-30 ステージングで実証）。デプロイは §3 の `CLOUDFLARE_ENV=<env>` 方式を使うこと。**

| 環境 | Worker名 | D1名 | database_id |
| --- | --- | --- | --- |
| staging | knowledge-stream-staging | knowledge-stream-staging | 2c7c38e8-d350-443c-b8f0-7077de0a3649 |
| production | knowledge-stream | knowledge-stream | 12ac0b95-a836-450d-b0ae-d73b3b0dfe7a |

- 想定本番URL: `https://knowledge-stream.luke-works.workers.dev`（workers.dev サブドメイン。初回デプロイ後に実URLを確認してこの行を確定させること）
- wrangler の認証は Kazuki の常時稼働ラップトップ（WSL）側で行う。このVMは未認証（2026-11-30 確認）。

## 0. 前提条件（初回のみ・要 Kazuki）

- [x] Cloudflare Access の本番側ポリシーが有効で、/admin と管理APIが管理者メールに限定されている（2026-12-01 合同セッションで本番・ステージング両方の Access アプリを作成し、ステージングで未認証 302 リダイレクトを確認。Worker 側 vars（ACCESS_TEAM_DOMAIN / ACCESS_AUD / ACCESS_ADMIN_EMAILS）は wrangler.jsonc の env 別 vars に設定済み。なお、それ以前の「ステージングで 302 確認済み」という記録は誤りで、実際は Access アプリ自体が存在せず管理APIは全員に 500 を返す無効状態だった）
- [ ] 本番D1（上記ID）が作成済みである（作成済みでなければ Kazuki の操作で作成し、`wrangler.jsonc` の production 側IDと一致させる）
- [ ] GitHub 側の残件を把握している: ローカル `integrate/search-and-single-default` と remote の同名ブランチは履歴が分岐している（内容差分は `.github/workflows/ci.yml` の有無のみ、2026-11-30 実測）。push には Workflows 権限つき PAT 再発行（2026-12-09 頃予定）が必要で、それまでは ci.yml を含む履歴を push できない

## 1. デプロイ前（コード側）

- [ ] 作業ブランチが `integrate/search-and-single-default` で、作業ツリーが clean
- [ ] `pnpm typecheck` 成功
- [ ] `pnpm test` 全件成功（2026-11-30 実測: 31ファイル / 380件）
- [ ] `pnpm build` 成功
- [ ] `migrations/` の内容が本番D1の適用済み migration と突き合わさっている（未適用分を手順2で適用する）

## 2. 本番D1のバックアップと migration

- [ ] 本番D1をエクスポートして退避する（手順は `docs/BACKUP.md`。初回デプロイで本番が空の場合はこの項目は対象外と明記して進む）
- [ ] 未適用 migration を本番へ適用する

```bash
./node_modules/.bin/wrangler d1 migrations apply knowledge-stream --env production --remote
```

- [ ] 適用結果（適用された migration 名）を記録する

## 3. デプロイ

**`wrangler deploy --env production` は使わない**（Vite プラグイン生成設定がトップレベル＝ローカル用ゼロID D1 を掴み code 10181 で失敗する。2026-11-30 にステージングの `--env staging` で実証済み）。環境別の生成設定を作ってから素の deploy を実行する：

```bash
CLOUDFLARE_ENV=production pnpm build
./node_modules/.bin/wrangler deploy --dry-run   # 生成設定が knowledge-stream（本番Worker名）/ 本番D1 ID になっていることを確認
./node_modules/.bin/wrangler deploy
```

- [ ] 出力されたデプロイURL / Version ID を記録する
- [ ] 想定本番URLと一致するか確認する（違えばこの文書の想定URL行を実URLに更新する）

## 4. デプロイ直後のスモーク確認

- [ ] `GET /api/v1/health` → `{"ok":true,...}` が返る
- [ ] トップページが表示され、動画タブが開ける
- [ ] 未認証で `/admin` を開くと Cloudflare Access へリダイレクトされる（302）。素通りで管理画面が出たら即ロールバック判断
- [ ] 未認証の管理API呼び出しが 401/403 で拒否される
- [ ] `/api/v1/feed` が（本番に動画登録前なら）空でもエラーにならない

## 5. 本番コンテンツ登録（Kazuki と実施）

- [ ] /admin（Access認証あり）から本番用の動画・カテゴリを登録する。ローカル seed（`seeds/0001_local_sample_videos.sql`）はローカル開発専用なので本番へ流さない
- [ ] 登録後、一般画面のフィードと検索に反映されることを確認する

## 6. 完成判定（GAP_AUDIT step 8 / SPEC §9、Kazuki 同席）

- [ ] 管理画面で動画を無効化 → 一般画面（フィード・検索）から消える
- [ ] 評価（役立った/分類違い）の重複投票・連投が拒否される
- [ ] iPhone Safari 実機で確認: 再生・前後移動・自動再生拒否時の手動復帰・長時間利用での重さ（`docs/IPHONE_SAFARI_QA.md` の観点）
- [ ] PCブラウザでも同等の基本動作を確認

## 7. ロールバック

- Worker: `./node_modules/.bin/wrangler rollback --env production`（直前バージョンへ）。実行前に `wrangler deployments list --env production` で戻し先を確認する
- D1: migration は原則巻き戻さない。データ起因の問題は `docs/BACKUP.md` の復元手順で対応し、復元は Kazuki の承認必須

## 実施記録

### 2026-12-01 初回本番デプロイ（合同セッション）
- §2 バックアップ: 初回デプロイで本番D1は空のため対象外。migration は 0001_search_schema.sql / 0002_feedback.sql の2本を適用し、未適用なしを確認
- §3 デプロイ: `CLOUDFLARE_ENV=production` ビルド → dry-run で生成設定（Worker名 knowledge-stream / 本番D1 ID / ACCESS 変数）を確認 → デプロイ。**Version ID: `c5bf056d-7b08-42d7-b621-1e276c5596c9`**、実URLは想定どおり `https://knowledge-stream.luke-works.workers.dev`
- デプロイ後に本番用 FEEDBACK_HMAC_SECRET を生成して設定（値は記録しない）
- §4 スモーク: `/api/v1/health` → `{"ok":true,"phase":1}` / トップ 200 / `/api/v1/feed` は空で正常 / 未認証 `/admin` と `/api/v1/admin/videos` は Access ログインへ 302（いずれも想定どおり）
- 同時にステージングも Access 変数を反映して再デプロイ（Version `ef38985f-291c-4367-9753-876c2ffc0813`）
- §5（コンテンツ登録）と §6（完成判定）の実施状況は `docs/ROADMAP.md` §2.1 を参照

## 8. PR / main への統合（デプロイとは別工程・要 Kazuki）

- PR #7（feature/phase-1-player-spike → main、Draft）は旧ラインの PR で、その内容は integrate ブランチ側に取り込み済み（内容ベース）。PR #8 は未マージのまま Closed 済みで、同じく取り込み済み
- 統合の正道は integrate ブランチを main へ PR すること。ただし §0 の履歴分岐と PAT の Workflows 権限が前提になるため、合同セッションで進める
