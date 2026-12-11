'use strict';

/* =====================================================
 * 設定
 * ===================================================== */
// GAS をウェブアプリとしてデプロイしたときの URL（https://script.google.com/macros/s/.../exec）
// 空のままだと、動作確認用のサンプルデータ（架空の会社）を表示する。
const GAS_URL = 'https://script.google.com/macros/s/AKfycbzU72gdvAAFGqCQbjQLCP5CHoOcG6U5PJaPVfxkPTjysJCsYIis6TBP__HAXo9Tu-DZlg/exec';

// 検索結果を一度に表示する最大件数（多すぎると画面が重くなるため）
const MAX_ROWS = 300;
// 検索結果を地図に出すときの最大件数（住所検索 API に負担をかけないため）
const MAP_RESULT_LIMIT = 50;

// 都道府県。並び順がそのまま都道府県コード（北海道=01 … 沖縄県=47）になっている
const PREFS = [
  '北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県',
  '茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県',
  '新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県',
  '静岡県', '愛知県', '三重県', '滋賀県', '京都府', '大阪府', '兵庫県',
  '奈良県', '和歌山県', '鳥取県', '島根県', '岡山県', '広島県', '山口県',
  '徳島県', '香川県', '愛媛県', '高知県', '福岡県', '佐賀県', '長崎県',
  '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県'
];

/* =====================================================
 * ステータス（飛び込み営業向け）
 * ===================================================== */
const STATUSES = ['未訪問', '不在', '面談済', '商談中', '見送り'];
// 訪問したときに記録できる結果（「未訪問」は訪問していない状態なので含めない）
const VISIT_RESULTS = ['不在', '面談済', '商談中', '見送り'];
// 「次に行くべき会社」のステータス
const TODO_STATUSES = ['未訪問', '不在'];
// 前のバージョンのステータス名 → 新しい名前（保存済みのデータや古いCSVを読み替える）
const OLD_STATUS_NAMES = { '未連絡': '未訪問', '連絡済': '面談済' };

// ステータスごとの色（地図のピン・カードの左端・ボタンで共通）
const STATUS_COLORS = {
  '未訪問': '#f2994a', // オレンジ：まだ行っていない＝一番目立たせる
  '不在': '#9b51e0',   // 紫：もう一度行く
  '面談済': '#2f80ed',
  '商談中': '#27ae60',
  '見送り': '#9aa5b1'  // 灰色：もう行かないので目立たせない
};

/** ステータス名を新しい名前にそろえる */
function normalizeStatus(status) {
  return OLD_STATUS_NAMES[status] || status;
}

/* =====================================================
 * 共通の小さな関数
 * ===================================================== */
/** n 日前の日付を YYYY-MM-DD で返す */
function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return d.getFullYear() + '-' + m + '-' + day;
}

/** 2026-12-11 → 12/11 */
function shortDate(date) {
  const m = String(date || '').match(/^\d{4}-(\d{2})-(\d{2})/);
  return m ? Number(m[1]) + '/' + Number(m[2]) : (date || '');
}

/** 住所を1つの文字列にまとめる */
function fullAddress(item) {
  return (item.prefectureName || '') + (item.cityName || '') + (item.streetNumber || '');
}

/** Google マップで、その住所までの経路（徒歩）を開く URL */
function routeUrl(address) {
  return 'https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=' + encodeURIComponent(address);
}

/* =====================================================
 * 機能4：訪問しにくい住所を見分ける
 * ===================================================== */
/**
 * 住所から「建物」を表すところまでを取り出す（階や部屋番号の違いは同じ建物とみなす）。
 * 例：東京都新宿区西新宿３丁目３番１３号西新宿水間ビル６階 → 東京都新宿区西新宿３丁目３番１３号
 * 「〇号」「〇番地〇」「〇－〇」のうち、住所の前から見て最初に出てくるところで区切る。
 */
function buildingKey(address) {
  const m = String(address || '').match(/^.*?(?:[0-9０-９]+号|[0-9０-９]+番地(?:[0-9０-９]+)?(?:[－\-][0-9０-９]+)*|[0-9０-９]+(?:[－\-][0-9０-９]+)+)/);
  return m ? m[0] : String(address || '');
}

/** 検索結果の各社に「同じ建物にある新設法人の数」を付ける */
function countSameBuilding(items) {
  const counts = {};
  items.forEach(function (item) {
    const key = buildingKey(fullAddress(item));
    counts[key] = (counts[key] || 0) + 1;
  });
  items.forEach(function (item) {
    item.sameBuildingCount = counts[buildingKey(fullAddress(item))];
  });
}

// 住居によく使われる建物名
const RESIDENTIAL_WORDS = /マンション|ハイツ|コーポ|アパート|レジデンス|レジディア|メゾン|ハイム|ヴィラ|パレス/;
// 事務所の建物によく使われる言葉
const OFFICE_WORDS = /ビル|ＢＬＤ|BLD|階|オフィス/;

/**
 * 飛び込みで会えない可能性がある理由を返す。
 * level が warn のものは「訪問しにくい会社を隠す」で非表示になる。
 */
function cautionFlags(address, sameBuildingCount) {
  const flags = [];
  const count = Number(sameBuildingCount) || 0;
  if (count >= 5) {
    flags.push({ level: 'warn', text: '同じ建物に' + count + '社（バーチャルオフィスの可能性）' });
  } else if (count >= 2) {
    flags.push({ level: 'info', text: '同じ建物に' + count + '社' });
  }
  if (RESIDENTIAL_WORDS.test(address) || (/号室/.test(address) && !OFFICE_WORDS.test(address))) {
    flags.push({ level: 'warn', text: '住居の可能性' });
  }
  // 「〇〇会計事務所内」「〇〇方」のように、他の会社や人の住所を借りている
  if (/[0-9０-９].*[^0-9０-９\s](内|方|気付)$/.test(address)) {
    flags.push({ level: 'warn', text: '他社・他人の住所内' });
  }
  return flags;
}

function hasWarning(flags) {
  return flags.some(function (f) { return f.level === 'warn'; });
}

/** 注意の目印（バッジ）を作る */
function buildFlags(flags) {
  const $box = $('<div class="flags">');
  flags.forEach(function (f) {
    $box.append($('<span class="flag">').addClass('flag-' + f.level).text(f.text));
  });
  return $box;
}

/* =====================================================
 * 機能1：検索
 * ===================================================== */
// 直近の検索結果を覚えておく変数（絞り込みのたびに API を呼ばないため）
let searchResults = [];

/** 都道府県のプルダウンを作る */
function initPrefSelect() {
  const $pref = $('#pref');
  PREFS.forEach(function (name, i) {
    const code = String(i + 1).padStart(2, '0'); // 1 → "01"
    $pref.append($('<option>').val(code).text(name));
  });
  $pref.val('13'); // 初期値：東京都
}

/** GAS_URL が空のときに使うサンプルデータ（すべて架空の会社） */
function sampleData(days) {
  const base = [
    [1, '株式会社サンプル商事', '渋谷区', '道玄坂１丁目２番３号', '1500043'],
    [3, '合同会社テストデザイン', '新宿区', '西新宿２丁目８番１号', '1630001'],
    [5, '株式会社ダミー企画', '千代田区', '丸の内１丁目９番１号', '1000005'],
    [9, '合同会社みほんラボ', '港区', '六本木６丁目１０番１号', '1060032'],
    [12, '株式会社れんしゅう工務店', '品川区', '大崎１丁目１１番１号', '1410032'],
    [20, '株式会社サンプルフーズ', '八王子市', '元本郷町３丁目２４番１号', '1920051'],
    [25, '合同会社テスト運輸', '町田市', '森野２丁目２番２２号', '1940022'],
    [28, '株式会社ダミー不動産', '台東区', '浅草２丁目３番１号', '1110032']
  ];
  return base
    .filter(function (row) { return row[0] <= days; })
    .map(function (row, i) {
      return {
        corporateNumber: '900000000000' + (i + 1),
        name: row[1],
        prefectureName: '東京都',
        cityName: row[2],
        streetNumber: row[3],
        postCode: row[4],
        assignmentDate: daysAgo(row[0])
      };
    });
}

/** 新設法人を取得する（GAS 経由。未設定ならサンプル） */
function fetchCorporations(pref, days) {
  if (!GAS_URL) {
    const data = { ok: true, sample: true, items: sampleData(days) };
    return $.Deferred().resolve(data).promise();
  }
  return $.getJSON(GAS_URL, { pref: pref, days: days });
}

/** 市区町村・「訪問しにくい会社を隠す」で絞り込んだ検索結果 */
function filteredResults() {
  const keyword = $('#city-filter').val().trim();
  const hideHard = $('#hide-hard').prop('checked');
  return searchResults.filter(function (item) {
    if (keyword !== '' && (item.cityName || '').indexOf(keyword) === -1) return false;
    if (hideHard && hasWarning(cautionFlags(fullAddress(item), item.sameBuildingCount))) return false;
    return true;
  });
}

/** 検索結果の1社分（カード）を作る */
function buildResultCard(item) {
  // .text() を使うと、文字列がタグとして解釈されないので安全
  return $('<article class="result-card">').append(
    $('<div class="result-main">').append(
      $('<div class="company-name">').text(item.name || ''),
      $('<div class="sub">').text(fullAddress(item)),
      $('<div class="sub">').text(shortDate(item.assignmentDate) + ' 法人番号指定／' + (item.corporateNumber || '')),
      buildFlags(cautionFlags(fullAddress(item), item.sameBuildingCount))
    ),
    buildAddButton(item)
  );
}

/** 「追加」ボタンを作る（追加済みなら押せない状態にする） */
function buildAddButton(item) {
  const added = isInMyList(item.corporateNumber);
  return $('<button type="button" class="btn add-btn">')
    .attr('data-number', item.corporateNumber) // どの会社のボタンか分かるように法人番号を持たせる
    .prop('disabled', added)
    .text(added ? '追加済み' : '＋ 追加');
}

/** 検索結果を表示する */
function renderResults() {
  const filtered = filteredResults();
  const $list = $('#result-list').empty();
  if (searchResults.length > 0 && filtered.length === 0) {
    $list.append($('<p class="empty">').text('該当する法人はありません'));
  }
  filtered.slice(0, MAX_ROWS).forEach(function (item) {
    $list.append(buildResultCard(item));
  });

  let text = searchResults.length ? filtered.length + ' 件' : '';
  if (filtered.length > MAX_ROWS) {
    text += '（先頭 ' + MAX_ROWS + ' 件を表示中。市区町村名で絞り込んでください）';
  }
  $('#result-count').text(text);
  $('#show-results-on-map').prop('disabled', filtered.length === 0);
}

/** 検索ボタンが押されたときの処理 */
function onSearch(event) {
  event.preventDefault(); // フォーム送信によるページ再読み込みを止める

  const $btn = $('#search-btn').prop('disabled', true);
  const $msg = $('#search-message').removeClass('error').text('検索中…');

  fetchCorporations($('#pref').val(), Number($('#days').val()))
    .done(function (data) {
      if (!data || !data.ok) {
        $msg.addClass('error').text('取得に失敗しました：' + ((data && data.error) || '不明なエラー'));
        return;
      }
      // 念のためフロント側でも、法人番号指定日が検索期間より前の会社（＝新設ではない）を除く
      const items = data.items.filter(function (item) {
        return !data.from || (item.assignmentDate || '') >= data.from;
      });
      countSameBuilding(items);
      // 法人番号指定日の新しい順に並べる
      searchResults = items.sort(function (a, b) {
        return (b.assignmentDate || '').localeCompare(a.assignmentDate || '');
      });
      $msg.text(data.sample ? 'サンプルデータを表示しています（app.js の GAS_URL が未設定のため。東京都の架空の会社です）' : '');
      clearSearchMarkers();
      renderResults();
    })
    .fail(function () {
      $msg.addClass('error').text('通信に失敗しました。GAS_URL とデプロイ設定を確認してください。');
    })
    .always(function () {
      $btn.prop('disabled', false);
    });
}

/* =====================================================
 * 機能2：マイリスト（localStorage に保存）
 * ===================================================== */
const LIST_KEY = 'shinsetsu_mylist'; // localStorage に保存するときの名前

/** マイリストを読み込む（無ければ空の配列） */
function loadMyList() {
  let list;
  try {
    list = JSON.parse(localStorage.getItem(LIST_KEY));
  } catch (e) {
    list = null; // 保存データが壊れていても動くようにする
  }
  if (!Array.isArray(list)) return [];
  // 前のバージョンで保存したデータも、今の形にそろえて使う
  list.forEach(function (c) {
    c.status = normalizeStatus(c.status) || '未訪問';
    if (STATUSES.indexOf(c.status) === -1) c.status = '未訪問';
    if (!Array.isArray(c.visits)) c.visits = [];
  });
  return list;
}

/** マイリストを保存する（localStorage は文字列しか入らないので JSON にする） */
function saveMyList(list) {
  localStorage.setItem(LIST_KEY, JSON.stringify(list));
}

/** その法人番号がすでにマイリストにあるか */
function isInMyList(corporateNumber) {
  return loadMyList().some(function (c) {
    return c.corporateNumber === corporateNumber;
  });
}

/** 検索結果の1社をマイリストに追加する。重複していたら何もせず false を返す */
function addToMyList(item) {
  if (isInMyList(item.corporateNumber)) return false;
  const list = loadMyList();
  list.push({
    corporateNumber: item.corporateNumber,
    name: item.name || '',
    address: fullAddress(item),
    postCode: item.postCode || '',
    assignmentDate: item.assignmentDate || '',
    status: '未訪問',
    visits: [],   // 訪問履歴：{ date, result, note } の配列
    memo: '',
    sameBuildingCount: item.sameBuildingCount || 0,
    addedAt: daysAgo(0)
  });
  saveMyList(list);
  return true;
}

/** 「＋ 追加」が押されたとき（検索結果の一覧・地図の吹き出しの両方から呼ばれる） */
function onAddClick() {
  const number = $(this).attr('data-number');
  const item = searchResults.find(function (c) {
    return c.corporateNumber === number;
  });
  if (!item) return;
  addToMyList(item);
  $('.add-btn[data-number="' + number + '"]').prop('disabled', true).text('追加済み');
  if (map) map.closePopup();
  renderMyList();
  renderMap(false);
  removeSearchMarker(number); // 地図上の「検索結果の点」を、マイリストのピンに置き換える
}

/** マイリストの1社を書き換えて保存する（changes の中身で上書き） */
function updateCompany(corporateNumber, changes) {
  const list = loadMyList();
  const company = list.find(function (c) {
    return c.corporateNumber === corporateNumber;
  });
  if (!company) return;
  Object.assign(company, changes);
  saveMyList(list);
}

/* =====================================================
 * 機能3：訪問の記録
 * ===================================================== */
/** 訪問結果を記録する（ステータスも、その結果に変わる） */
function recordVisit(corporateNumber, result, note) {
  const company = loadMyList().find(function (c) {
    return c.corporateNumber === corporateNumber;
  });
  if (!company) return;
  const visits = company.visits.concat([{ date: daysAgo(0), result: result, note: note }]);
  updateCompany(corporateNumber, { visits: visits, status: result });
}

/** 訪問記録を1件消す（押し間違えたときのため） */
function deleteVisit(corporateNumber, index) {
  const company = loadMyList().find(function (c) {
    return c.corporateNumber === corporateNumber;
  });
  if (!company) return;
  const visits = company.visits.filter(function (v, i) { return i !== index; });
  const changes = { visits: visits };
  // 一番新しい記録を消したときは、ステータスを1つ前の結果に戻す
  if (index === company.visits.length - 1) {
    changes.status = visits.length ? visits[visits.length - 1].result : '未訪問';
  }
  updateCompany(corporateNumber, changes);
}

/** 訪問ボタン（不在・面談済…）が押されたとき */
function onVisitClick() {
  const $card = $(this).closest('.company-card');
  const note = $card.find('.visit-note').val().trim();
  recordVisit($card.attr('data-number'), $(this).attr('data-result'), note);
  renderMyList();
  renderMap(false); // ピンの色だけ変える（表示範囲は動かさない）
}

/** 訪問記録の「✕」が押されたとき */
function onVisitDeleteClick() {
  const number = $(this).closest('.company-card').attr('data-number');
  if (!confirm('この訪問記録を消しますか？')) return;
  deleteVisit(number, Number($(this).attr('data-index')));
  renderMyList();
  renderMap(false);
}

/** メモが入力されたとき（1文字ごとに保存するので、保存ボタンは不要） */
function onMemoInput() {
  const number = $(this).closest('.company-card').attr('data-number');
  updateCompany(number, { memo: $(this).val() });
}

/** 削除ボタンが押されたとき */
function onDeleteClick() {
  const $card = $(this).closest('.company-card');
  const number = $card.attr('data-number');
  if (!confirm('「' + $card.find('.company-name').first().text() + '」をマイリストから削除しますか？')) return;
  saveMyList(loadMyList().filter(function (c) {
    return c.corporateNumber !== number;
  }));
  renderMyList();
  if (searchResults.length) renderResults(); // 検索結果側のボタンを「＋ 追加」に戻す
  renderMap(true);
}

/* =====================================================
 * 機能2：現在地から近い順に並べる
 * ===================================================== */
let currentPosition = null; // 現在地 [緯度, 経度]

/** 2点間の距離（メートル）。地球を球とみなして計算する */
function distanceMeters(a, b) {
  const R = 6371000; // 地球の半径（m）
  const rad = function (deg) { return deg * Math.PI / 180; };
  const dLat = rad(b[0] - a[0]);
  const dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function formatDistance(m) {
  return m < 1000 ? Math.round(m / 10) * 10 + 'm' : (m / 1000).toFixed(1) + 'km';
}

/** 「現在地から近い順」が押されたとき */
function onLocateClick() {
  const $msg = $('#list-message').removeClass('error');
  if (!navigator.geolocation) {
    $msg.addClass('error').text('このブラウザは現在地の取得に対応していません。');
    return;
  }
  $msg.text('現在地を調べています…');
  navigator.geolocation.getCurrentPosition(
    function (pos) {
      currentPosition = [pos.coords.latitude, pos.coords.longitude];
      $('#sort').val('near');
      $msg.text('');
      showCurrentPosition();
      renderMyList();
      renderMap(false);
    },
    function () {
      $msg.addClass('error').text('現在地を取得できませんでした。ブラウザの位置情報の利用を許可してください。');
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
  );
}

/** 並び替えのプルダウンが変わったとき */
function onSortChange() {
  if ($('#sort').val() === 'near' && !currentPosition) {
    $('#sort').val('added');
    onLocateClick(); // 現在地が分かっていなければ、先に調べる
    return;
  }
  renderMyList();
  renderMap(false);
}

/* =====================================================
 * 機能1・3：マイリストの表示（スマホ向けのカード）
 * ===================================================== */
/**
 * 画面に出す会社の一覧（絞り込み・並び替え済み）。
 * 地図のピンの番号も、この並びと同じにする。
 */
function visibleList() {
  const filter = $('#status-filter').val();
  const cache = loadGeoCache();
  const list = loadMyList()
    .filter(function (c) {
      if (filter === 'todo') return TODO_STATUSES.indexOf(c.status) !== -1;
      if (filter === 'active') return c.status !== '見送り';
      return true;
    })
    .map(function (c) {
      const pos = cache[c.address];
      c.distance = currentPosition && pos ? distanceMeters(currentPosition, pos) : null;
      return c;
    });
  if ($('#sort').val() === 'near' && currentPosition) {
    // 距離が分からない会社（位置を特定できなかった会社）は最後にする
    list.sort(function (a, b) {
      return (a.distance == null ? Infinity : a.distance) - (b.distance == null ? Infinity : b.distance);
    });
  }
  return list;
}

/** マイリストの1社分（カード）を作る */
function buildCompanyCard(company, no) {
  const visits = company.visits;
  const last = visits[visits.length - 1];

  // 見出し：番号（地図のピンと同じ）・会社名・距離
  const $head = $('<div class="card-head">').append(
    $('<span class="card-no">').text(no),
    $('<div class="card-title">').append(
      $('<div class="company-name">').text(company.name),
      $('<div class="sub">').text(company.address)
    )
  );
  if (company.distance != null) {
    $head.append($('<span class="distance">').text(formatDistance(company.distance)));
  }

  // 訪問の状況
  const summary = visits.length
    ? '訪問 ' + visits.length + ' 回・最終 ' + shortDate(last.date) + '（' + last.result + '）'
    : 'まだ訪問していません';

  // 訪問結果のボタン（押すと、今日の日付で記録される）
  const $buttons = $('<div class="visit-buttons">');
  VISIT_RESULTS.forEach(function (result) {
    $buttons.append(
      $('<button type="button" class="visit-btn">')
        .attr('data-result', result)
        .toggleClass('is-current', company.status === result)
        .text(result)
    );
  });

  // 訪問履歴（新しい順）
  const $history = $('<ul class="visit-history">');
  visits.slice().reverse().forEach(function (v, i) {
    const index = visits.length - 1 - i; // 元の配列での位置
    $history.append($('<li>').append(
      $('<span>').text(shortDate(v.date) + ' ' + v.result + (v.note ? '：' + v.note : '')),
      $('<button type="button" class="visit-del" title="この記録を消す">').attr('data-index', index).text('✕')
    ));
  });
  if (visits.length === 0) $history.append($('<li class="sub">').text('記録はまだありません'));

  return $('<article class="company-card">')
    .attr('data-number', company.corporateNumber)
    .attr('data-status', company.status) // CSS で色を変えるために使う
    .append(
      $head,
      buildFlags(cautionFlags(company.address, company.sameBuildingCount)),
      $('<div class="visit-summary">').append(
        $('<span class="status-chip">').text(company.status),
        $('<span>').text(summary)
      ),
      $buttons,
      $('<input type="text" class="visit-note" placeholder="訪問メモ（任意）">'),
      $('<div class="card-actions">').append(
        $('<a class="btn" target="_blank" rel="noopener">').attr('href', routeUrl(company.address)).text('経路（Googleマップ）'),
        $('<button type="button" class="btn focus-btn">').text('地図で見る')
      ),
      $('<details class="card-details">').append(
        $('<summary>').text('訪問履歴・メモ・詳細'),
        $history,
        $('<label class="memo-label">').append(
          'メモ（担当者名・次にやることなど）',
          $('<textarea class="memo-input" rows="2">').val(company.memo)
        ),
        $('<div class="sub">').text('法人番号 ' + company.corporateNumber + '／指定日 ' + company.assignmentDate + '／追加日 ' + company.addedAt),
        $('<button type="button" class="btn delete-btn">').text('マイリストから削除')
      )
    );
}

/** マイリストを表示する */
function renderMyList() {
  // 開いていた「詳細」は、描き直した後も開いたままにする
  const openNumbers = $('.card-details[open]').map(function () {
    return $(this).closest('.company-card').attr('data-number');
  }).get();

  const all = loadMyList();
  const list = visibleList();
  $('#mylist-count').text(list.length === all.length ? all.length + ' 件' : list.length + ' / ' + all.length + ' 件');

  const $list = $('#mylist').empty();
  if (all.length === 0) {
    $list.append($('<p class="empty">').text('まだ登録がありません。「新設法人を探す」から追加できます。'));
    return;
  }
  if (list.length === 0) {
    $list.append($('<p class="empty">').text('この条件に当てはまる会社はありません。'));
    return;
  }
  list.forEach(function (company, i) {
    const $card = buildCompanyCard(company, i + 1);
    if (openNumbers.indexOf(company.corporateNumber) !== -1) $card.find('.card-details').attr('open', true);
    $list.append($card);
  });
}

/* =====================================================
 * 機能5：CSV出力（BOM付きUTF-8）
 * ===================================================== */
// CSV の列の並びと見出し。出力と読み込みの両方でこの表を使う
//  keepText：Excel で数字に変えられないようにする列
//  exportOnly：出力するだけで、読み込むときは使わない列（訪問履歴から計算できるため）
const CSV_COLUMNS = [
  { key: 'corporateNumber', label: '法人番号', keepText: true },
  { key: 'name', label: '商号' },
  { key: 'address', label: '所在地' },
  { key: 'postCode', label: '郵便番号', keepText: true },
  { key: 'assignmentDate', label: '法人番号指定日' },
  { key: 'status', label: 'ステータス' },
  { key: 'visitCount', label: '訪問回数', exportOnly: true },
  { key: 'lastVisit', label: '最終訪問日', exportOnly: true },
  { key: 'visits', label: '訪問履歴' },
  { key: 'memo', label: 'メモ' },
  { key: 'cautions', label: '注意', exportOnly: true },
  { key: 'sameBuildingCount', label: '同じ建物の新設法人数' },
  { key: 'addedAt', label: '追加日' }
];

/** 訪問履歴を「2026-12-11 不在：メモ」の形で1行ずつ並べた文字列にする */
function visitsToText(visits) {
  return visits.map(function (v) {
    return v.date + ' ' + v.result + (v.note ? '：' + v.note : '');
  }).join('\n');
}

/** CSV の1マスに入れる値を取り出す */
function csvValue(company, key) {
  const visits = company.visits || [];
  if (key === 'visitCount') return visits.length;
  if (key === 'lastVisit') return visits.length ? visits[visits.length - 1].date : '';
  if (key === 'visits') return visitsToText(visits);
  if (key === 'cautions') {
    return cautionFlags(company.address, company.sameBuildingCount).map(function (f) { return f.text; }).join('／');
  }
  return company[key];
}

/**
 * Excel で数字として扱われると困る値（法人番号・郵便番号）を ="..." の形にする。
 * こうすると Excel は文字として表示するので、
 *  - 13桁の法人番号が 9.00E+12 のように崩れない
 *  - 郵便番号の先頭の 0 が消えない
 * 編集して保存しても、そのまま正しい値で書き戻される。
 */
function csvTextCell(value) {
  const text = String(value == null ? '' : value).replace(/"/g, '');
  if (text === '') return '""';
  return '"=""' + text + '"""';
}

/** 1つの値を CSV 用の文字列にする */
function csvCell(value) {
  let text = String(value == null ? '' : value);
  // = や + で始まる値は Excel が「数式」として実行してしまうので、先頭に ' を付けて防ぐ
  if (/^[=+\-@]/.test(text)) text = "'" + text;
  // 値を " で囲み、値の中の " は "" と2つ重ねる（カンマや改行を含んでも崩れない）
  return '"' + text.replace(/"/g, '""') + '"';
}

/** マイリストを CSV の文字列にする */
function buildCsv(list) {
  const header = CSV_COLUMNS.map(function (col) {
    return csvCell(col.label);
  }).join(',');
  const lines = list.map(function (c) {
    return CSV_COLUMNS.map(function (col) {
      const value = csvValue(c, col.key);
      return col.keepText ? csvTextCell(value) : csvCell(value);
    }).join(',');
  });
  return [header].concat(lines).join('\r\n') + '\r\n';
}

/** CSV出力ボタンが押されたとき */
function onCsvClick() {
  const list = loadMyList();
  if (list.length === 0) {
    alert('マイリストが空です。');
    return;
  }
  // 先頭に BOM（﻿）を付けると、Excel が UTF-8 と判断して文字化けしない
  const blob = new Blob(['﻿' + buildCsv(list)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  // 見えないリンクを作ってクリックさせる＝ダウンロードが始まる
  const $link = $('<a>').attr({ href: url, download: 'mylist_' + daysAgo(0) + '.csv' }).appendTo('body');
  $link[0].click();
  $link.remove();
  URL.revokeObjectURL(url);
}

/* =====================================================
 * CSV読み込み（編集したCSVをマイリストに戻す）
 * ===================================================== */
/**
 * CSV の文字列を「行の配列（1行＝値の配列）」に分解する。
 * " で囲まれた値の中のカンマ・改行・"" も正しく扱うため、1文字ずつ読んでいく。
 */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false; // いま " の中にいるか

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } // "" は " 1文字
      else if (ch === '"') { inQuotes = false; }                    // 囲みの終わり
      else { cell += ch; }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++; // 改行コード \r\n は1つの改行
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  // 空の行（Excel が最後に付けることがある）は捨てる
  return rows.filter(function (r) {
    return r.some(function (v) { return v.trim() !== ''; });
  });
}

/** 出力時に付けた目印（="..." や先頭の '）を外す */
function cleanCell(value) {
  let text = String(value == null ? '' : value).trim();
  const m = text.match(/^="(.*)"$/);
  if (m) text = m[1];
  if (/^'[=+\-@]/.test(text)) text = text.slice(1);
  return text;
}

/** 日付を YYYY-MM-DD にそろえる（Excel は 2026/12/10 の形に変えて保存するため） */
function normalizeDate(value) {
  const m = value.match(/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})/);
  if (!m) return value;
  return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
}

/** 郵便番号を7桁の数字にそろえる（ハイフンを外し、消えた先頭の 0 を戻す） */
function normalizePostCode(value) {
  const digits = value.replace(/[^0-9]/g, '');
  return digits === '' ? '' : digits.padStart(7, '0');
}

/**
 * 「2026-12-11 不在：メモ」の行を訪問履歴の配列に戻す。
 * 読めない行があれば、その内容を含めたエラーを投げる。
 */
function textToVisits(text) {
  return text.split(/\r?\n/).filter(function (line) {
    return line.trim() !== '';
  }).map(function (line) {
    const m = line.trim().match(/^(\d{4}[\/-]\d{1,2}[\/-]\d{1,2})\s+([^：:\s]+)(?:[：:](.*))?$/);
    if (!m) throw new Error('訪問履歴「' + line + '」は「2026-12-11 不在：メモ」の形で書いてください');
    const result = normalizeStatus(m[2]);
    if (VISIT_RESULTS.indexOf(result) === -1) {
      throw new Error('訪問履歴の結果「' + m[2] + '」は使えません（' + VISIT_RESULTS.join('／') + ' のどれか）');
    }
    return { date: normalizeDate(m[1]), result: result, note: (m[3] || '').trim() };
  });
}

/**
 * ファイルの中身を文字列にする。
 * まず UTF-8 として読み、失敗したら Shift_JIS として読む
 * （Excel で「CSV（コンマ区切り）」を選んで保存すると Shift_JIS になるため）。
 */
function decodeCsvFile(buffer) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch (e) {
    text = new TextDecoder('shift_jis').decode(buffer);
  }
  return text.replace(/^﻿/, ''); // 先頭の BOM を外す
}

/**
 * CSV の中身とマイリストを見比べて、何を追加・更新するかの「計画」を作る。
 * ここではまだ保存しない（確認画面で OK が押されてから保存する）。
 */
function planImport(rows, currentList) {
  if (rows.length === 0) throw new Error('CSV が空です。');

  // 見出し行から「どの列に何が入っているか」を調べる（列の順番を入れ替えても読める）
  const header = rows[0].map(cleanCell);
  const index = {};
  CSV_COLUMNS.forEach(function (col) {
    index[col.key] = col.exportOnly ? -1 : header.indexOf(col.label);
  });
  if (index.corporateNumber === -1) {
    throw new Error('「法人番号」の列が見つかりません。このアプリで出力したCSVを使ってください。');
  }

  // 元のマイリストを壊さないよう、コピーに対して変更していく
  const list = currentList.map(function (c) { return Object.assign({}, c); });
  const byNumber = {}; // 法人番号 → 会社 の対応表（探しやすくするため）
  list.forEach(function (c) { byNumber[c.corporateNumber] = c; });

  const plan = { list: list, added: 0, updated: 0, unchanged: 0, errors: [] };
  const seen = {}; // CSV の中で同じ法人番号が2回出てこないか調べる

  rows.slice(1).forEach(function (cells, i) {
    const line = i + 2; // Excel の行番号（見出しが1行目）
    const get = function (key) {
      return index[key] === -1 ? null : cleanCell(cells[index[key]]); // 列が無ければ null
    };

    const number = get('corporateNumber');
    if (/e\+/i.test(number)) {
      plan.errors.push(line + '行目：法人番号が「' + number + '」になっています（Excel で指数表示に変わったため）');
      return;
    }
    if (!/^\d{13}$/.test(number)) {
      plan.errors.push(line + '行目：法人番号「' + number + '」が13桁の数字ではありません');
      return;
    }
    if (seen[number]) {
      plan.errors.push(line + '行目：法人番号 ' + number + ' が ' + seen[number] + '行目と重複しています');
      return;
    }
    seen[number] = line;

    // CSV に書かれていた値を集める（列が無い項目は変更しない）
    const values = {};
    ['name', 'address', 'memo'].forEach(function (key) {
      if (get(key) !== null) values[key] = get(key);
    });
    if (get('postCode') !== null) values.postCode = normalizePostCode(get('postCode'));
    if (get('assignmentDate') !== null) values.assignmentDate = normalizeDate(get('assignmentDate'));
    if (get('addedAt') !== null) values.addedAt = normalizeDate(get('addedAt'));
    if (get('sameBuildingCount') !== null && /^\d+$/.test(get('sameBuildingCount'))) {
      values.sameBuildingCount = Number(get('sameBuildingCount'));
    }
    if (get('status') !== null) {
      const status = normalizeStatus(get('status'));
      if (STATUSES.indexOf(status) === -1) {
        plan.errors.push(line + '行目：ステータス「' + get('status') + '」は使えません（' + STATUSES.join('／') + ' のどれか）');
        return;
      }
      values.status = status;
    }
    if (get('visits') !== null) {
      try {
        values.visits = textToVisits(get('visits'));
      } catch (err) {
        plan.errors.push(line + '行目：' + err.message);
        return;
      }
    }

    const existing = byNumber[number];
    if (existing) {
      const changed = Object.keys(values).some(function (key) {
        const before = existing[key] === undefined ? '' : existing[key];
        return JSON.stringify(before) !== JSON.stringify(values[key]);
      });
      if (changed) {
        Object.assign(existing, values);
        plan.updated++;
      } else {
        plan.unchanged++;
      }
      return;
    }

    if (!values.name) {
      plan.errors.push(line + '行目：マイリストに無い会社ですが、商号が空です');
      return;
    }
    const company = Object.assign({
      corporateNumber: number, name: '', address: '', postCode: '', assignmentDate: '',
      status: '未訪問', visits: [], memo: '', sameBuildingCount: 0, addedAt: ''
    }, values);
    if (!company.addedAt) company.addedAt = daysAgo(0);
    list.push(company);
    byNumber[number] = company;
    plan.added++;
  });
  return plan;
}

/** ファイルが選ばれたとき */
function onCsvFileChange() {
  const input = this;
  const file = input.files[0];
  if (!file) return;
  const $msg = $('#list-message').removeClass('error').text('');

  file.arrayBuffer().then(function (buffer) {
    let plan;
    try {
      plan = planImport(parseCsv(decodeCsvFile(buffer)), loadMyList());
    } catch (err) {
      $msg.addClass('error').text('読み込めませんでした：' + err.message);
      return;
    }
    const errorText = plan.errors.length ? '\n読み込めなかった行：\n' + plan.errors.join('\n') : '';

    if (plan.added + plan.updated === 0) {
      $msg.toggleClass('error', plan.errors.length > 0).text('変更はありませんでした。' + errorText);
      return;
    }

    // 何が起きるかを見せて、OK のときだけ保存する
    let text = '「' + file.name + '」を読み込みます。\n\n' +
      '追加：' + plan.added + ' 件\n' +
      '更新：' + plan.updated + ' 件\n' +
      '変更なし：' + plan.unchanged + ' 件\n';
    if (plan.errors.length) {
      text += '読み込めない行：' + plan.errors.length + ' 件（この行は無視します）\n';
    }
    text += '\nCSV に無い会社は、マイリストからは消えません。';
    if (!confirm(text)) return;

    saveMyList(plan.list);
    renderMyList();
    if (searchResults.length) renderResults(); // 検索結果の「追加済み」表示を更新
    renderMap(true);
    $msg.toggleClass('error', plan.errors.length > 0)
      .text('読み込みました（追加 ' + plan.added + ' 件／更新 ' + plan.updated + ' 件）' + errorText);
  }).finally(function () {
    input.value = ''; // 同じファイルをもう一度選んでも反応するように空にする
  });
}

/* =====================================================
 * 地図（Leaflet ＋ 国土地理院）
 * ===================================================== */
const GEO_KEY = 'shinsetsu_geocache'; // 住所→緯度経度 のキャッシュを保存する名前
const GEO_API = 'https://msearch.gsi.go.jp/address-search/AddressSearch';
// 淡色地図（pale）：背景の色が薄いので、上に置くピンが目立つ
const TILE_URL = 'https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png';

let map = null;            // Leaflet の地図
let markerLayer = null;    // マイリストのピンを入れておく入れ物（一括で消せる）
let searchLayer = null;    // 検索結果の点を入れておく入れ物
let hereLayer = null;      // 現在地の印
let markersByNumber = {};  // 法人番号 → ピン（「地図で見る」で使う）
let searchMarkersByNumber = {};
let mapRunId = 0;          // 地図の描き直しが重なったとき、古い処理を止めるための番号
let searchRunId = 0;

/** 地図を用意する */
function initMap() {
  if (typeof L === 'undefined') { // Leaflet が読み込めなかった場合（オフラインなど）
    $('#map-message').addClass('error').text('地図ライブラリを読み込めませんでした。');
    return;
  }
  map = L.map('map').setView([35.68, 139.76], 11); // 初期表示：東京駅あたり
  L.tileLayer(TILE_URL, {
    maxZoom: 18,
    attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">地理院タイル</a>'
  }).addTo(map);
  searchLayer = L.layerGroup().addTo(map);
  markerLayer = L.layerGroup().addTo(map); // 後から追加した入れ物ほど上に表示される
  hereLayer = L.layerGroup().addTo(map);
  // 現在地の印をピンより上に重ねるための専用の層（ピンの層は z-index 600）
  map.createPane('herePane').style.zIndex = 650;

  // 凡例（色の説明）を作る
  STATUSES.forEach(function (name) {
    $('#map-legend').append(
      $('<span class="legend-item">').append(
        $('<span class="legend-dot">').css('background', STATUS_COLORS[name]),
        document.createTextNode(name)
      )
    );
  });
  $('#map-legend').append(
    $('<span class="legend-item">').append($('<span class="legend-dot legend-search">'), document.createTextNode('検索結果'))
  );
}

function loadGeoCache() {
  try {
    return JSON.parse(localStorage.getItem(GEO_KEY)) || {};
  } catch (e) {
    return {};
  }
}

/**
 * 住所から [緯度, 経度] を調べる。見つからなければ null。
 * 一度調べた住所は localStorage に覚えておき、次回から API を呼ばない。
 */
function geocode(address) {
  const cache = loadGeoCache();
  if (address in cache) {
    return $.Deferred().resolve(cache[address]).promise();
  }
  return $.getJSON(GEO_API, { q: address }).then(
    function (results) {
      let position = null;
      if (Array.isArray(results) && results.length > 0) {
        const lngLat = results[0].geometry.coordinates; // API は [経度, 緯度] の順で返す
        position = [lngLat[1], lngLat[0]];              // Leaflet は [緯度, 経度] の順
      }
      const latest = loadGeoCache();
      latest[address] = position; // 「見つからなかった」ことも覚えておく
      localStorage.setItem(GEO_KEY, JSON.stringify(latest));
      return position;
    },
    function () {
      return null; // 通信エラーのときはキャッシュしない（次回もう一度試す）
    }
  );
}

/** ステータスの色をしたピンのアイコンを作る。ピンの中にはカードと同じ番号を書く */
function pinIcon(status, no) {
  const color = STATUS_COLORS[status] || STATUS_COLORS['未訪問'];
  return L.divIcon({
    className: 'pin' + (status === '見送り' ? ' pin-faded' : ''),
    // viewBox は元の大きさ（26×36）のまま、width/height で 1.3 倍に拡大して表示する
    html: '<svg viewBox="-1 -1 28 38" width="36" height="49">' +
      '<path d="M13 0C5.8 0 0 5.8 0 13c0 9.3 13 23 13 23s13-13.7 13-23C26 5.8 20.2 0 13 0z" fill="' + color + '" stroke="#fff" stroke-width="2"/>' +
      '<circle cx="13" cy="13" r="8" fill="#fff"/>' +
      '<text x="13" y="13" text-anchor="middle" dominant-baseline="central" font-size="' + (no >= 100 ? 7 : 9) + '" font-weight="bold" fill="#1f2933">' + no + '</text></svg>',
    iconSize: [36, 49],
    iconAnchor: [18, 48],  // ピンの先端（下の中央）を住所の位置に合わせる
    popupAnchor: [0, -42]
  });
}

/** マイリストのピンを押したときの吹き出しの中身（開くたびに最新のデータを読む） */
function buildPopup(corporateNumber) {
  const company = loadMyList().find(function (c) {
    return c.corporateNumber === corporateNumber;
  });
  if (!company) return $('<div>').text('削除された会社です')[0];
  const last = company.visits[company.visits.length - 1];
  const $box = $('<div class="popup">').append(
    $('<div class="company-name">').text(company.name),
    $('<div>').text(company.address),
    buildFlags(cautionFlags(company.address, company.sameBuildingCount)),
    $('<div>').text('ステータス：' + company.status + (last ? '（最終 ' + shortDate(last.date) + '）' : '')),
    $('<a class="btn" target="_blank" rel="noopener">').attr('href', routeUrl(company.address)).text('経路（Googleマップ）')
  );
  if (company.memo) $box.append($('<div class="popup-memo">').text(company.memo));
  return $box[0];
}

/**
 * マイリストの会社を地図に表示する（並び・絞り込みはカードの一覧と同じ）。
 * fit が true のときは、全部のピンが見えるように表示範囲を合わせる。
 */
function renderMap(fit) {
  if (!map) return;
  const runId = ++mapRunId;
  const list = visibleList();
  const positions = [];
  let notFound = 0;
  let fetchedNew = false; // 新しく位置を調べた会社があったか

  markerLayer.clearLayers();
  markersByNumber = {};
  if (list.length) $('#map-message').text('位置を調べています…');
  else if (!searchLayer.getLayers().length) $('#map-message').text('マイリストに追加した会社がここに表示されます。');

  // 住所検索 API に負担をかけないよう、1社ずつ順番に調べる
  function next(i) {
    if (runId !== mapRunId) return; // 新しい描き直しが始まっていたら、この処理はやめる
    if (i >= list.length) {
      if (fit && positions.length > 0) {
        map.fitBounds(positions, { padding: [40, 40], maxZoom: 16 });
      }
      if (list.length) {
        $('#map-message').text(notFound ? '位置を特定できなかった会社：' + notFound + ' 件' : '');
      }
      // 近い順のときは、新しく位置が分かった会社の距離を一覧にも反映する
      if (fetchedNew && currentPosition && $('#sort').val() === 'near') {
        renderMyList();
        renderMap(false);
      }
      return;
    }
    const company = list[i];
    const cached = company.address in loadGeoCache();
    geocode(company.address).then(function (position) {
      if (runId !== mapRunId) return;
      if (!cached) fetchedNew = true;
      if (position) {
        positions.push(position);
        markersByNumber[company.corporateNumber] = L.marker(position, {
          icon: pinIcon(company.status, i + 1),
          title: company.name,
          zIndexOffset: TODO_STATUSES.indexOf(company.status) !== -1 ? 1000 : 0 // 次に行く会社を上に重ねる
        })
          .bindPopup(function () { return buildPopup(company.corporateNumber); })
          .addTo(markerLayer);
      } else {
        notFound++;
      }
      next(i + 1);
    });
  }
  next(0);
}

/** カードの「地図で見る」が押されたとき */
function onFocusClick() {
  const number = $(this).closest('.company-card').attr('data-number');
  const marker = markersByNumber[number];
  if (!marker) {
    $('#list-message').addClass('error').text('この会社は地図上の位置を特定できませんでした。');
    return;
  }
  $('#map')[0].scrollIntoView({ behavior: 'smooth' });
  map.setView(marker.getLatLng(), Math.max(map.getZoom(), 16));
  marker.openPopup();
}

/** 現在地に青い丸を出す */
function showCurrentPosition() {
  if (!map || !currentPosition) return;
  hereLayer.clearLayers();
  L.circleMarker(currentPosition, {
    radius: 9, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1, pane: 'herePane'
  }).bindTooltip('現在地').addTo(hereLayer);
  map.setView(currentPosition, Math.max(map.getZoom(), 15));
}

/* ----- 検索結果を地図に出す ----- */
function clearSearchMarkers() {
  searchRunId++; // 途中の処理を止める
  searchMarkersByNumber = {};
  if (searchLayer) searchLayer.clearLayers();
}

function removeSearchMarker(number) {
  if (searchMarkersByNumber[number]) {
    searchLayer.removeLayer(searchMarkersByNumber[number]);
    delete searchMarkersByNumber[number];
  }
}

/** 検索結果の点を押したときの吹き出し */
function buildSearchPopup(item) {
  return $('<div class="popup">').append(
    $('<div class="company-name">').text(item.name),
    $('<div>').text(fullAddress(item)),
    $('<div class="sub">').text(shortDate(item.assignmentDate) + ' 法人番号指定'),
    buildFlags(cautionFlags(fullAddress(item), item.sameBuildingCount)),
    buildAddButton(item)
  )[0];
}

/** 「検索結果を地図に表示」が押されたとき */
function onShowResultsOnMap() {
  if (!map) return;
  clearSearchMarkers();
  const runId = searchRunId;
  const targets = filteredResults().filter(function (item) {
    return !isInMyList(item.corporateNumber); // マイリストにある会社はピンで出ているので除く
  });
  const items = targets.slice(0, MAP_RESULT_LIMIT);
  const positions = [];
  const $msg = $('#search-message').removeClass('error');
  $('#map')[0].scrollIntoView({ behavior: 'smooth' });

  function next(i) {
    if (runId !== searchRunId) return;
    if (i >= items.length) {
      if (positions.length) map.fitBounds(positions, { padding: [40, 40], maxZoom: 16 });
      $msg.text('地図に ' + positions.length + ' 社を表示しました' +
        (targets.length > MAP_RESULT_LIMIT ? '（' + targets.length + ' 件中、先頭 ' + MAP_RESULT_LIMIT + ' 件。市区町村で絞り込むと他の会社も出せます）' : ''));
      return;
    }
    $msg.text('地図に表示しています… ' + (i + 1) + ' / ' + items.length);
    const item = items[i];
    geocode(fullAddress(item)).then(function (position) {
      if (runId !== searchRunId) return;
      if (position) {
        positions.push(position);
        searchMarkersByNumber[item.corporateNumber] = L.circleMarker(position, {
          radius: 7, color: '#fff', weight: 2, fillColor: '#52606d', fillOpacity: 0.9
        })
          .bindPopup(function () { return buildSearchPopup(item); })
          .addTo(searchLayer);
      }
      next(i + 1);
    });
  }
  next(0);
}

/* =====================================================
 * タブの切り替え
 * ===================================================== */
function showTab(name) {
  $('.tab').each(function () {
    const active = $(this).attr('data-tab') === name;
    $(this).toggleClass('is-active', active).attr('aria-selected', active);
  });
  $('.tab-panel').prop('hidden', true);
  $('#tab-' + name).prop('hidden', false);
}

/* =====================================================
 * 起動時の処理
 * ===================================================== */
$(function () {
  initPrefSelect();

  // タブ
  $('.tab').on('click', function () { showTab($(this).attr('data-tab')); });

  // 検索
  $('#search-form').on('submit', onSearch);
  $('#city-filter').on('input', function () { clearSearchMarkers(); renderResults(); });
  $('#hide-hard').on('change', function () { clearSearchMarkers(); renderResults(); });
  $('#show-results-on-map').on('click', onShowResultsOnMap);
  // ボタンは後から作られるので、親の要素にイベントを付けておく（イベント委任）
  $('#result-list').on('click', '.add-btn', onAddClick);
  $('#map').on('click', '.add-btn', onAddClick); // 地図の吹き出しの中の「＋ 追加」

  // マイリスト
  $('#mylist')
    .on('click', '.visit-btn', onVisitClick)
    .on('click', '.visit-del', onVisitDeleteClick)
    .on('click', '.focus-btn', onFocusClick)
    .on('input', '.memo-input', onMemoInput)
    .on('click', '.delete-btn', onDeleteClick);
  $('#status-filter').on('change', function () { renderMyList(); renderMap(true); });
  $('#sort').on('change', onSortChange);
  $('#locate-btn').on('click', onLocateClick);

  // CSV
  $('#csv-btn').on('click', onCsvClick);
  // 見た目のそろったボタンを押したら、隠してあるファイル選択を開く
  $('#import-btn').on('click', function () { $('#csv-file').trigger('click'); });
  $('#csv-file').on('change', onCsvFileChange);

  initMap();
  renderMyList();
  renderMap(true);
  // マイリストが空なら、最初は「探す」タブを開く
  showTab(loadMyList().length ? 'list' : 'search');
});
