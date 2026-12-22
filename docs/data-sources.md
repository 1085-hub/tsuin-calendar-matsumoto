# 使うデータの一覧

| 名前 | URL | 取得日 | ライセンス | 必要な表示 | 有効期間 | 使い道 |
| --- | --- | --- | --- | --- | --- | --- |
| 松本市路線バス（GTFS-JP、feed_id: guruttomatsumotobus3） | https://api.gtfs-data.jp/v2/organizations/matsumotocity/feeds/guruttomatsumotobus3/files/feed.zip?rid=current | 2026-12-15 | CC BY 4.0 | 出典「松本市」とライセンスの表示（表記の文言は未確認） | 2026-12-08〜2028-03-31 | 経路と便数の計算 |
| 気象庁 天気予報（JSON、長野県） | https://www.jma.go.jp/bosai/forecast/data/forecast/200000.json | 2026-12-23（形式を確認） | 公共データ利用規約（第1.0版）、CC BY 4.0互換 | 「出典：気象庁ホームページ」とURL。加工した場合はその旨 | 1日数回更新（発表時刻を表示する） | 降水確率をそのまま表示（判定には使わない） |

メモ：
- guruttomatsumotobus1・2（8/1版）は3（12/8版）と内容が重なっている。3だけを使う。
- 気象庁のJSONは公式に用意されたAPIではない。形式が変わる可能性がある。
