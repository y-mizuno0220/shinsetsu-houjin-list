/**
 * 新設法人 営業リスト：中継用 Google Apps Script
 *
 * 国税庁 法人番号システム Web-API Ver.4 の「期間指定（diff）」を呼び出し、
 * 設立登記法人（kind=03）のうち「新規（process=01）」だけを JSON で返す。
 *
 * 【準備】
 *  1. プロジェクトの設定 → スクリプト プロパティ に APP_ID を追加（値＝アプリケーションID）
 *  2. デプロイ → 新しいデプロイ → 種類「ウェブアプリ」
 *     実行ユーザー「自分」／アクセスできるユーザー「全員」
 *  3. 発行された URL（.../exec）を app.js の GAS_URL に貼る
 *
 * アプリケーションIDはこのファイルに書かない（GitHubに公開されてしまうため）。
 */

const API_URL = 'https://api.houjin-bangou.nta.go.jp/4/diff';
const ALLOWED_DAYS = [7, 14, 30]; // 受け付ける期間（APIの上限は50日）
const MAX_PAGES = 20;             // 分割取得の上限（1ページ最大2,000件）

/** ブラウザから GET でアクセスされたときに実行される関数 */
function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const pref = String(params.pref || '13');
    const days = Number(params.days || 7);

    // 入力チェック：想定外の値は API に渡さない
    if (!/^(0[1-9]|[1-3][0-9]|4[0-7])$/.test(pref)) {
      throw new Error('都道府県コードが正しくありません');
    }
    if (ALLOWED_DAYS.indexOf(days) === -1) {
      throw new Error('期間は 7 / 14 / 30 日のいずれかを指定してください');
    }

    const appId = PropertiesService.getScriptProperties().getProperty('APP_ID');
    if (!appId) {
      throw new Error('スクリプトプロパティ APP_ID が設定されていません');
    }

    // 期間：今日から days 日前 〜 今日（日本時間）
    const now = new Date();
    const to = formatDate_(now);
    const from = formatDate_(new Date(now.getTime() - days * 24 * 60 * 60 * 1000));

    const items = [];
    let page = 1;
    let totalPages = 1;

    // 件数が多いと結果が分割されるので、全ページを順番に取得する
    while (page <= totalPages && page <= MAX_PAGES) {
      const url = API_URL +
        '?id=' + encodeURIComponent(appId) +
        '&from=' + from +
        '&to=' + to +
        '&address=' + pref +
        '&kind=03' +   // 03 = 設立登記法人
        '&type=12' +   // 12 = XML（Unicode）
        '&divide=' + page;

      const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
      if (res.getResponseCode() !== 200) {
        throw new Error('国税庁APIがエラーを返しました（HTTP ' + res.getResponseCode() + '）');
      }

      const root = XmlService.parse(res.getContentText('UTF-8')).getRootElement();
      totalPages = Number(root.getChildText('divideSize')) || 1;

      root.getChildren('corporation').forEach(function (c) {
        if (c.getChildText('process') !== '01') return; // 01 = 新規 だけ残す
        // 古い会社でも、フリガナ登録などでデータが更新されると「新規」のまま返ってくる。
        // 法人番号指定日が期間内のものだけを「新設」として扱う。
        if ((c.getChildText('assignmentDate') || '') < from) return;
        items.push({
          corporateNumber: c.getChildText('corporateNumber'),
          name: c.getChildText('name'),
          furigana: c.getChildText('furigana'),
          kind: c.getChildText('kind'),
          prefectureName: c.getChildText('prefectureName'),
          cityName: c.getChildText('cityName'),
          streetNumber: c.getChildText('streetNumber'),
          postCode: c.getChildText('postCode'),
          assignmentDate: c.getChildText('assignmentDate'),
          updateDate: c.getChildText('updateDate')
        });
      });
      page++;
    }

    // version：どのコードがデプロイされているか確認するための目印
    return json_({ ok: true, version: 2, from: from, to: to, count: items.length, items: items });
  } catch (err) {
    // エラー内容に URL（＝アプリケーションID）を含めないよう、メッセージだけ返す
    return json_({ ok: false, error: String(err.message || err) });
  }
}

/** 日付を YYYY-MM-DD（日本時間）にする */
function formatDate_(date) {
  return Utilities.formatDate(date, 'Asia/Tokyo', 'yyyy-MM-dd');
}

/** オブジェクトを JSON のレスポンスにする */
function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
