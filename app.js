'use strict';

/* =====================================================
 * 設定
 * ===================================================== */
// GAS をウェブアプリとしてデプロイしたときの URL（https://script.google.com/macros/s/.../exec）
// 空のままだと、動作確認用のサンプルデータ（架空の会社）を表示する。
const GAS_URL = 'https://script.google.com/macros/s/AKfycbzU72gdvAAFGqCQbjQLCP5CHoOcG6U5PJaPVfxkPTjysJCsYIis6TBP__HAXo9Tu-DZlg/exec';

// 検索結果を一度に表示する最大件数（多すぎると画面が重くなるため）
const MAX_ROWS = 300;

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

/** n 日前の日付を YYYY-MM-DD で返す */
function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return d.getFullYear() + '-' + m + '-' + day;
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

/** 住所を1つの文字列にまとめる */
function fullAddress(item) {
  return (item.prefectureName || '') + (item.cityName || '') + (item.streetNumber || '');
}

/** 検索結果の1行（<tr>）を作る */
function buildResultRow(item) {
  // .text() を使うと、文字列がタグとして解釈されないので安全
  return $('<tr>').append(
    $('<td class="nowrap">').text(item.assignmentDate || ''),
    $('<td>').text(item.name || ''),
    $('<td>').text(fullAddress(item)),
    $('<td class="nowrap">').text(item.corporateNumber || ''),
    $('<td class="nowrap">').append(buildAddButton(item))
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

/** 検索結果を（市区町村で絞り込んで）表示する */
function renderResults() {
  const keyword = $('#city-filter').val().trim();
  const filtered = searchResults.filter(function (item) {
    return keyword === '' || (item.cityName || '').indexOf(keyword) !== -1;
  });

  const $tbody = $('#result-table tbody').empty();
  if (filtered.length === 0) {
    $tbody.append($('<tr>').append(
      $('<td class="empty">').attr('colspan', $('#result-table th').length).text('該当する法人はありません')
    ));
  }
  filtered.slice(0, MAX_ROWS).forEach(function (item) {
    $tbody.append(buildResultRow(item));
  });

  let text = filtered.length + ' 件';
  if (filtered.length > MAX_ROWS) {
    text += '（先頭 ' + MAX_ROWS + ' 件を表示中。市区町村名で絞り込んでください）';
  }
  $('#result-count').text(text);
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
      // 法人番号指定日の新しい順に並べる
      // 念のためフロント側でも、法人番号指定日が検索期間より前の会社（＝新設ではない）を除く
      const items = data.items.filter(function (item) {
        return !data.from || (item.assignmentDate || '') >= data.from;
      });
      searchResults = items.sort(function (a, b) {
        return (b.assignmentDate || '').localeCompare(a.assignmentDate || '');
      });
      $msg.text(data.sample ? 'サンプルデータを表示しています（app.js の GAS_URL が未設定のため。東京都の架空の会社です）' : '');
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
  try {
    const list = JSON.parse(localStorage.getItem(LIST_KEY));
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return []; // 保存データが壊れていても動くようにする
  }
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

/** マイリストに追加する。重複していたら何もせず false を返す */
function addToMyList(item) {
  if (isInMyList(item.corporateNumber)) return false;
  const list = loadMyList();
  list.push({
    corporateNumber: item.corporateNumber,
    name: item.name || '',
    address: fullAddress(item),
    postCode: item.postCode || '',
    assignmentDate: item.assignmentDate || '',
    status: '未連絡',
    memo: '',
    addedAt: daysAgo(0)
  });
  saveMyList(list);
  return true;
}

/** 検索結果の「追加」ボタンが押されたときの処理 */
function onAddClick() {
  const number = $(this).attr('data-number');
  const item = searchResults.find(function (c) {
    return c.corporateNumber === number;
  });
  if (!item) return;
  addToMyList(item);
  $(this).prop('disabled', true).text('追加済み');
  renderMyList();
  renderMap(true);
}

/* =====================================================
 * 機能3：ステータスとメモの管理
 * ===================================================== */
const STATUSES = ['未連絡', '連絡済', '商談中', '見送り'];

/** マイリストの1行（<tr>）を作る */
function buildMyListRow(company) {
  const $status = $('<select class="status-select">');
  STATUSES.forEach(function (name) {
    $status.append($('<option>').val(name).text(name));
  });
  $status.val(company.status);

  const $memo = $('<textarea class="memo-input" rows="2" placeholder="メモ">').val(company.memo);

  return $('<tr>')
    .attr('data-number', company.corporateNumber)
    .attr('data-status', company.status) // CSS で行の色を変えるために使う
    .append(
      $('<td>').append(
        $('<div class="company-name">').text(company.name),
        $('<div class="sub">').text(company.address),
        $('<div class="sub">').text('法人番号 ' + company.corporateNumber + '／指定日 ' + company.assignmentDate)
      ),
      $('<td>').append($status),
      $('<td>').append($memo),
      $('<td class="nowrap">').append($('<button type="button" class="btn delete-btn">').text('削除'))
    );
}

/** マイリストを表示する */
function renderMyList() {
  const list = loadMyList();
  $('#mylist-count').text(list.length + ' 件');

  const $tbody = $('#mylist-table tbody').empty();
  if (list.length === 0) {
    $tbody.append($('<tr>').append(
      $('<td class="empty" colspan="4">').text('まだ登録がありません。検索結果の「＋ 追加」から登録できます。')
    ));
    return;
  }
  list.forEach(function (company) {
    $tbody.append(buildMyListRow(company));
  });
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

/** ステータスが変更されたとき */
function onStatusChange() {
  const $row = $(this).closest('tr'); // 操作された部品から、それを含む行をたどる
  updateCompany($row.attr('data-number'), { status: $(this).val() });
  $row.attr('data-status', $(this).val());
  renderMap(false); // ピンの色だけ変える（表示範囲は動かさない）
}

/** メモが入力されたとき（1文字ごとに保存するので、保存ボタンは不要） */
function onMemoInput() {
  const number = $(this).closest('tr').attr('data-number');
  updateCompany(number, { memo: $(this).val() });
}

/** 削除ボタンが押されたとき */
function onDeleteClick() {
  const $row = $(this).closest('tr');
  const number = $row.attr('data-number');
  if (!confirm('「' + $row.find('.company-name').text() + '」をマイリストから削除しますか？')) return;
  saveMyList(loadMyList().filter(function (c) {
    return c.corporateNumber !== number;
  }));
  renderMyList();
  renderResults(); // 検索結果側のボタンを「＋ 追加」に戻す
  renderMap(true);
}

/* =====================================================
 * 機能4：CSV出力（BOM付きUTF-8）
 * ===================================================== */
// CSV の列の並びと見出し。出力と読み込みの両方でこの表を使う
const CSV_COLUMNS = [
  { key: 'corporateNumber', label: '法人番号', keepText: true },
  { key: 'name', label: '商号' },
  { key: 'address', label: '所在地' },
  { key: 'postCode', label: '郵便番号', keepText: true },
  { key: 'assignmentDate', label: '法人番号指定日' },
  { key: 'status', label: 'ステータス' },
  { key: 'memo', label: 'メモ' },
  { key: 'addedAt', label: '追加日' }
];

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
      return col.keepText ? csvTextCell(c[col.key]) : csvCell(c[col.key]);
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
  // 先頭に BOM（\uFEFF）を付けると、Excel が UTF-8 と判断して文字化けしない
  const blob = new Blob(['\uFEFF' + buildCsv(list)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  // 見えないリンクを作ってクリックさせる＝ダウンロードが始まる
  const $link = $('<a>').attr({ href: url, download: 'mylist_' + daysAgo(0) + '.csv' }).appendTo('body');
  $link[0].click();
  $link.remove();
  URL.revokeObjectURL(url);
}

/* =====================================================
 * 機能6：CSV読み込み（編集したCSVをマイリストに戻す）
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
    index[col.key] = header.indexOf(col.label);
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
    if (get('status') !== null) {
      if (STATUSES.indexOf(get('status')) === -1) {
        plan.errors.push(line + '行目：ステータス「' + get('status') + '」は使えません（' + STATUSES.join('／') + ' のどれか）');
        return;
      }
      values.status = get('status');
    }

    const existing = byNumber[number];
    if (existing) {
      const changed = Object.keys(values).some(function (key) {
        return (existing[key] || '') !== values[key];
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
      corporateNumber: number, name: '', address: '', postCode: '',
      assignmentDate: '', status: '未連絡', memo: '', addedAt: ''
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
  const $msg = $('#import-message').removeClass('error').text('');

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
 * 機能5：地図表示（Leaflet ＋ 国土地理院）
 * ===================================================== */
const GEO_KEY = 'shinsetsu_geocache'; // 住所→緯度経度 のキャッシュを保存する名前
const GEO_API = 'https://msearch.gsi.go.jp/address-search/AddressSearch';
// 淡色地図（pale）：背景の色が薄いので、上に置くピンが目立つ
const TILE_URL = 'https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png';

// ステータスごとのピンの色（style.css の行の色と同じ）
const STATUS_COLORS = {
  '未連絡': '#f2994a',
  '連絡済': '#2f80ed',
  '商談中': '#27ae60',
  '見送り': '#c0392b'
};

let map = null;         // Leaflet の地図
let markerLayer = null; // ピンをまとめて入れておく入れ物（一括で消せる）
let mapRunId = 0;       // 地図の描き直しが重なったとき、古い処理を止めるための番号

/** 地図を用意する */
function initMap() {
  if (typeof L === 'undefined') { // Leaflet が読み込めなかった場合（オフラインなど）
    $('#map-message').addClass('error').text('地図ライブラリを読み込めませんでした。');
    return;
  }
  map = L.map('map').setView([35.68, 139.76], 10); // 初期表示：東京駅あたり
  L.tileLayer(TILE_URL, {
    maxZoom: 18,
    attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">地理院タイル</a>'
  }).addTo(map);
  markerLayer = L.layerGroup().addTo(map);

  // 凡例（色の説明）を作る
  STATUSES.forEach(function (name) {
    $('#map-legend').append(
      $('<span class="legend-item">').append(
        $('<span class="legend-dot">').css('background', STATUS_COLORS[name]),
        document.createTextNode(name)
      )
    );
  });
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

/** ステータスの色をしたピンのアイコンを作る */
function pinIcon(status) {
  const color = STATUS_COLORS[status] || STATUS_COLORS['未連絡'];
  return L.divIcon({
    className: 'pin',
    // viewBox は元の大きさ（26×36）のまま、width/height で 1.3 倍に拡大して表示する
    html: '<svg viewBox="-1 -1 28 38" width="36" height="49">' +
      '<path d="M13 0C5.8 0 0 5.8 0 13c0 9.3 13 23 13 23s13-13.7 13-23C26 5.8 20.2 0 13 0z" fill="' + color + '" stroke="#fff" stroke-width="2"/>' +
      '<circle cx="13" cy="13" r="5" fill="#fff"/></svg>',
    iconSize: [36, 49],
    iconAnchor: [18, 48],  // ピンの先端（下の中央）を住所の位置に合わせる
    popupAnchor: [0, -42]
  });
}

/** ピンをクリックしたときの吹き出しの中身（開くたびに最新のデータを読む） */
function buildPopup(corporateNumber) {
  const company = loadMyList().find(function (c) {
    return c.corporateNumber === corporateNumber;
  });
  if (!company) return $('<div>').text('削除された会社です')[0];
  const $box = $('<div>').append(
    $('<div class="company-name">').text(company.name),
    $('<div>').text(company.address),
    $('<div>').text('ステータス：' + company.status)
  );
  if (company.memo) $box.append($('<div class="popup-memo">').text(company.memo));
  return $box[0];
}

/**
 * マイリストの会社を地図に表示する。
 * fit が true のときは、全部のピンが見えるように表示範囲を合わせる。
 */
function renderMap(fit) {
  if (!map) return;
  const runId = ++mapRunId;
  const list = loadMyList();
  const positions = [];
  let notFound = 0;

  markerLayer.clearLayers();
  $('#map-message').text(list.length ? '位置を調べています…' : 'マイリストに追加した会社がここに表示されます。');

  // 住所検索 API に負担をかけないよう、1社ずつ順番に調べる
  function next(i) {
    if (runId !== mapRunId) return; // 新しい描き直しが始まっていたら、この処理はやめる
    if (i >= list.length) {
      if (fit && positions.length > 0) {
        map.fitBounds(positions, { padding: [40, 40], maxZoom: 15 });
      }
      if (list.length) {
        $('#map-message').text(notFound ? '位置を特定できなかった会社：' + notFound + ' 件' : '');
      }
      return;
    }
    const company = list[i];
    geocode(company.address).then(function (position) {
      if (runId !== mapRunId) return;
      if (position) {
        positions.push(position);
        L.marker(position, { icon: pinIcon(company.status), title: company.name })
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

/* =====================================================
 * 起動時の処理
 * ===================================================== */
$(function () {
  initPrefSelect();
  $('#search-form').on('submit', onSearch);
  $('#city-filter').on('input', renderResults);
  // ボタンは後から作られるので、親のテーブルにイベントを付けておく（イベント委任）
  $('#result-table').on('click', '.add-btn', onAddClick);
  $('#mylist-table')
    .on('change', '.status-select', onStatusChange)
    .on('input', '.memo-input', onMemoInput)
    .on('click', '.delete-btn', onDeleteClick);
  $('#csv-btn').on('click', onCsvClick);
  // 見た目のそろったボタンを押したら、隠してあるファイル選択を開く
  $('#import-btn').on('click', function () { $('#csv-file').trigger('click'); });
  $('#csv-file').on('change', onCsvFileChange);
  renderMyList();
  initMap();
  renderMap(true);
});
