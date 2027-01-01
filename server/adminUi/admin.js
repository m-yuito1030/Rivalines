'use strict';
// Everything players wrote (names, chat, reports) is put on the page as text only, never as HTML.
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children.filter((c) => c !== null));
  return e;
};
const button = (label, onclick, className = '') => el('button', { type: 'button', textContent: label, onclick, className });
const time = (at) => new Date(at).toLocaleString('ja-JP');
const shortTime = (at) => new Date(at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const minutes = (sec) => {
  const rounded = Math.round(sec / 60);
  return rounded >= 60 ? `${Math.floor(rounded / 60)}時間${rounded % 60}分` : `${rounded}分`;
};
const number = (v) => (Number.isFinite(v) ? v.toLocaleString('ja-JP') : '—');
const withUnit = (v, unit) => (Number.isFinite(v) ? `${number(v)}${unit}` : '—');
const text = (tag, value, className = '') => el(tag, { textContent: String(value), className });
const cards = (items) => el('dl', { className: 'metrics' }, ...items.map(([label, value]) => el('div', { className: 'card metric' }, text('dt', label), text('dd', value))));
const panel = (title, ...body) => el('section', { className: 'card panel' }, text('h2', title), ...body);
const dataTable = (labels, rows, caption) =>
  el(
    'div',
    { className: 'scroll' },
    el(
      'table',
      {},
      text('caption', caption),
      el('thead', {}, el('tr', {}, ...labels.map((label) => el('th', { textContent: label, scope: 'col' })))),
      el('tbody', {}, ...rows.map(([label, ...values]) => el('tr', {}, el('th', { textContent: label, scope: 'row' }), ...values.map((v) => text('td', v))))),
    ),
  );

const bytesMiB = (v) => withUnit(Number.isFinite(v) ? Math.round(v / 104857.6) / 10 : null, ' MiB');
const ratio = (a, b) => (Number.isFinite(a) && Number.isFinite(b) && b > 0 ? Math.round((a / b) * 100) : null);
const bars = (rows, description, limit = 14) => {
  const shownRows = rows.slice(0, limit).filter(([, v]) => Number.isFinite(v) && v >= 0);
  if (!shownRows.length) return text('p', 'この期間に表示できる記録はありません。', 'sub');
  const max = Math.max(1, ...shownRows.map(([, n]) => n));
  return el(
    'ul',
    { className: 'bars', ariaLabel: description },
    ...shownRows.map(([label, n]) => el('li', {}, text('span', label), el('meter', { min: 0, max, value: n, ariaLabel: label }), text('strong', number(n)))),
  );
};

let key = sessionStorage.getItem('adminKey') ?? '';
let current = 'dashboard';
let shown = 0;

function notice(text, error = false) {
  const n = $('notice');
  n.textContent = text;
  n.className = error ? 'error' : '';
  n.hidden = !text;
  if (text) n.scrollIntoView({ block: 'nearest' });
}

async function api(action, who = '', text = '', extra = {}) {
  const r = await fetch('/api/admin', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-key': key },
    body: JSON.stringify({ action, who, text, ...extra }),
  });
  const j = await r.json();
  if (r.status === 403) logout();
  if (!j.ok) throw new Error(j.msg ?? '失敗しました');
  return j;
}

const failed = (e) => notice(e instanceof TypeError ? 'サーバーに届きません' : e.message, true);

/** Run an operation, show its result, and redraw the current tab */
async function act(action, who, text = '', extra = {}) {
  try {
    const j = await api(action, who, text, extra);
    await show(current);
    notice(j.msg);
    return true;
  } catch (e) {
    failed(e);
    return false;
  }
}

function playerActions(id, name) {
  const who = `#${id}`;
  const label = `${name}(${who})`;
  return el(
    'div',
    { className: 'actions' },
    button('チャットを停止', () => {
      const min = prompt(`${label} のチャットを何分止めますか(0 で解除)`, '60');
      if (min !== null && min.trim() !== '') act('mute', who, min.trim());
    }),
    button('接続を切る', () => confirm(`${label} の接続を切りますか`) && act('kick', who)),
    button('会社名・プロフィールを消す', () => confirm(`${label} の会社名とプロフィールを消しますか`) && act('clear', who)),
    button('一時パスワードを発行', () => confirm(`${label} のパスワードを作り直しますか。これまでのログインは無効になります`) && act('resetpw', who)),
    button(
      '利用停止',
      () => {
        const reason = prompt(`${label} を利用停止にします。理由を入力してください(本人に表示されます)`, '規約違反');
        if (reason !== null) act('ban', who, reason.trim());
      },
      'danger',
    ),
    button('利用停止を解除', () => confirm(`${label} の利用停止を解除しますか`) && act('unban', who)),
    button(
      'アカウントを削除',
      () => {
        const typed = prompt(`${label} のアカウントと会社を削除します。元に戻せません。確認のため、アカウント名を入力してください`);
        if (typed === null) return;
        if (typed === name) act('delete', who);
        else notice('名前が一致しないので、削除しませんでした', true);
      },
      'danger',
    ),
  );
}

const ORDERS = {
  online: ['接続中の人を先に', (a, b) => b.online - a.online || a.id - b.id],
  newest: ['登録が新しい順', (a, b) => b.createdAt - a.createdAt],
  recent: ['最後に遊んだ日時が新しい順', (a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0)],
  // Those who stopped coming; accounts with no record of playing go last
  away: ['最後に遊んだ日時が古い順', (a, b) => (a.lastAt || Infinity) - (b.lastAt || Infinity) || a.id - b.id],
};

const empty = (list, text) => (list.length ? list : [el('p', { className: 'sub', textContent: text })]);

const dayLabel = (date) => `${Number(date.slice(5, 7))}月${Number(date.slice(8))}日`;
const weekday = (date) => '日月火水木金土'[new Date(`${date}T00:00:00Z`).getUTCDay()];
const sized = (e, prop, percent) => {
  e.style[prop] = `${percent}%`;
  return e;
};
/** A figure with how it differs from the seven days before (nothing to compare with while the record is short) */
const compared = (label, now, before, show) => {
  const diff = before === null ? 0 : now - before;
  const same = show(Math.abs(diff)) === show(0);
  const note =
    before === null ? '比べられる記録がまだありません' : same ? '前の7日間と同じ' : `${diff > 0 ? '▲' : '▼'} ${show(Math.abs(diff))}${diff > 0 ? '増' : '減'}(前は${show(before)})`;
  return el('div', { className: 'card metric' }, text('dt', label), el('dd', {}, show(now), text('div', note, 'diff')));
};

async function serverState() {
  const { data: s } = await api('overview');
  const perf = s.perf ?? {};
  const proc = s.process ?? {};
  const load = ratio(s.online, s.maxOnline);
  return [
    panel(
      'ワールドの状態',
      text('p', `${s.env.label} ／ バージョン ${s.env.version} ／ 取得: ${time(Date.now())}`, 'sub'),
      cards([
        ['接続中', `${number(s.online)} / ${number(s.maxOnline)}人`],
        ['接続枠の使用率', withUnit(load, '%')],
        ['登録アカウント', withUnit(s.accounts, '件')],
        ['未対応の通報', withUnit(s.reports, '件')],
        ['速度制限', perf.throttled === true ? '作動中' : perf.throttled === false ? 'なし' : '未計測'],
      ]),
    ),
    panel(
      'サーバー処理',
      cards([
        ['シミュレーション', withUnit(perf.simMs, ' ms')],
        ['クライアントへの配信', withUnit(perf.replMs, ' ms')],
        ['ループ処理', withUnit(perf.loopMs, ' ms')],
      ]),
      text('p', '現在値です。履歴ではありません。最新値は「再読み込み」で取得します。', 'sub'),
    ),
    panel(
      'サーバープロセス',
      cards([
        ['CPU使用率', withUnit(proc.cpuPercent, '%')],
        ['メモリ使用量（RSS）', bytesMiB(proc.memoryRssBytes)],
        ['稼働時間', Number.isFinite(proc.uptimeSeconds) ? minutes(proc.uptimeSeconds) : '—'],
      ]),
      text(
        'p',
        Number.isFinite(proc.cpuWindowSeconds)
          ? `CPUは直前の計測から${proc.cpuWindowSeconds}秒間の平均です。1コアを100%とするため、複数コアを使うと100%を超えます。サーバー全体の使用率ではありません。`
          : 'CPUは次回の計測後に表示されます。メモリはRivalinesのプロセスのみで、OS全体の使用率やディスク残量は対象外です。',
        'sub',
      ),
    ),
    panel(
      'ゲーム内の規模',
      cards([
        ['ゲーム内の日付', s.date],
        ['街', withUnit(s.towns, '件')],
        ['人口', withUnit(s.pop, '人')],
        ['車両', withUnit(s.vehicles, '台')],
      ]),
    ),
  ];
}

const TABS = {
  dashboard: [
    'ダッシュボード',
    async () => {
      const { data: d } = await api('dashboard');
      const { week, before, reach } = d;
      const people = (n) => `${number(n)}人`;
      const average = (n) => `${n.toFixed(1)}人`;
      const share = (n, of) => (of ? `${Math.round((n / of) * 100)}%` : '—');
      const part = (n, of) => (of ? `${number(n)}人(${share(n, of)})` : '—');

      const problems = [
        d.reports.count &&
          el(
            'section',
            { className: 'card panel todo' },
            el('div', {}, text('strong', `未対応の通報が${number(d.reports.count)}件あります`), text('div', `最も古い通報: ${time(d.reports.oldestAt)}`, 'sub')),
            button('通報を確認する', () => open('reports')),
          ),
        d.throttled &&
          el(
            'section',
            { className: 'card panel todo' },
            el('div', {}, text('strong', 'サーバーの処理が追いついていません'), text('div', 'ゲームの進む速さを落としています。', 'sub')),
            button('サーバーの状態を確認する', () => open('overview')),
          ),
      ].filter(Boolean);

      const max = Math.max(1, ...d.perDay.flatMap((x) => [x.players ?? 0, x.before ?? 0]));
      const column = (n, className, label) =>
        n === null ? null : sized(el('div', { className, title: `${label} ${people(n)}` }, className === 'now' ? text('b', n) : ''), 'height', (n / max) * 86);
      const chart = el(
        'div',
        { className: 'plot', role: 'img', ariaLabel: `1日ごとの遊んだ人数。${d.perDay.map((x) => `${dayLabel(x.date)} ${x.players ?? '記録なし'}`).join('、')}` },
        ...d.perDay.map((x) => el('div', { className: 'day' }, ...[column(x.before, 'old', '前の7日間'), column(x.players, 'now', dayLabel(x.date))].filter(Boolean))),
      );
      const axis = el('div', { className: 'days' }, ...d.perDay.map((x) => text('span', `${Number(x.date.slice(8))}日(${weekday(x.date)})`)));

      const step = (label, n, of) =>
        el(
          'div',
          { className: 'step' },
          text('span', label),
          el('div', {}, sized(el('i'), 'width', of ? (n / of) * 100 : 0)),
          el('strong', {}, people(n), text('small', ` ${share(n, of)}`)),
        );
      const lost = [
        ['登録してから駅・停留所を作るまで', reach.signups - reach.stops, reach.signups],
        ['駅・停留所を作ってから路線を作るまで', reach.stops - reach.routes, reach.stops],
      ].sort((a, b) => b[1] - a[1])[0];

      return [
        ...(problems.length ? problems : [text('p', '対応が必要なことはありません。', 'sub')]),
        panel(
          '直近7日間',
          text(
            'p',
            `${dayLabel(week.from)}〜${dayLabel(week.to)}。${before ? `前の7日間(${dayLabel(before.from)}〜${dayLabel(before.to)})と比べています。` : ''}${d.recordedFrom && d.recordedFrom > week.from ? `記録は${dayLabel(d.recordedFrom)}からです。` : ''}`,
            'sub',
          ),
          el(
            'dl',
            { className: 'metrics' },
            compared('新規登録', week.signups, before && before.signups, people),
            compared('1日に遊んだ人数(平均)', week.playersPerDay, before && before.playersPerDay, average),
            compared('プレイ時間の合計', week.playSec, before && before.playSec, minutes),
          ),
          text('h3', '1日ごとの遊んだ人数'),
          ...(d.perDay.some((x) => x.players !== null)
            ? [
                el(
                  'div',
                  { className: 'legend' },
                  el('span', {}, el('i', { className: 'now' }), '直近7日間'),
                  el('span', {}, el('i', { className: 'old' }), '前の7日間の同じ曜日'),
                ),
                chart,
                axis,
              ]
            : [text('p', '昨日までの記録がまだありません。明日から表示します。', 'sub')]),
          text(
            'p',
            `今日(${new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}まで): 遊んだ人 ${people(d.today.players)} ／ 新規登録 ${people(d.today.signups)} ／ 接続中 ${people(d.online)}`,
            'sub now-line',
          ),
        ),
        panel(
          '登録した人がどこまで進んだか',
          text(
            'p',
            `${dayLabel(reach.from)}から今日までに登録した${people(reach.signups)}(退会した人を除く)。同じ期間に、ページは${number(reach.visits)}回、登録画面は${number(reach.registerOpens)}回開かれました。`,
            'sub',
          ),
          step('登録', reach.signups, reach.signups),
          step('駅・停留所を作った', reach.stops, reach.signups),
          step('路線を作った', reach.routes, reach.signups),
          step('翌日以降にまた来た', reach.returned, reach.canReturn),
          lost[1] > 0 ? text('p', `最も人が減っているのは、${lost[0]}の間です(${lost[2]}人中${lost[1]}人が作っていません)。`, 'find') : null,
          dataTable(
            ['登録した週', '登録', '駅・停留所を作った', '路線を作った', '翌日以降にまた来た'],
            d.weeks.map((w, i) => [
              i ? `${dayLabel(w.from)}〜${dayLabel(w.to)}` : `今週(${dayLabel(w.from)}〜)`,
              people(w.signups),
              part(w.stops, w.signups),
              part(w.routes, w.signups),
              part(w.returned, w.canReturn),
            ]),
            '「翌日以降にまた来た」の割合は、昨日までに登録した人だけで計算しています。',
          ),
        ),
        panel(
          '最近登録した人',
          d.newest.length
            ? dataTable(
                ['名前', '登録', '最後に遊んだ日時', 'プレイ時間', '駅・停留所', '路線'],
                d.newest.map((a) => [
                  a.name,
                  shortTime(a.createdAt),
                  a.online ? '接続中' : a.lastAt ? shortTime(a.lastAt) : '記録なし',
                  a.playSec === null ? '記録なし' : minutes(a.playSec),
                  number(a.stops),
                  number(a.routes),
                ]),
                '駅・停留所と路線は、いま持っている数です。',
              )
            : text('p', '登録した人はまだいません。', 'sub'),
        ),
      ];
    },
  ],
  reports: [
    '通報',
    async () => {
      const { data } = await api('reports');
      return empty(
        data.reverse().map((r) =>
          el(
            'section',
            { className: 'card' },
            el('div', { className: 'sub', textContent: `通報 ${r.id} ・ ${time(r.at)} ・ ${r.fromName}(#${r.from})から` }),
            el('h2', { textContent: `${r.targetName}(#${r.target})` }),
            el('p', { textContent: r.reason }),
            el(
              'div',
              { className: 'actions' },
              button('対応済みにする', () => act('dismiss', String(r.id))),
            ),
            el('p', { className: 'sub', textContent: 'この相手への操作' }),
            playerActions(r.target, r.targetName),
          ),
        ),
        '未対応の通報はありません',
      );
    },
  ],
  players: [
    'プレイヤー',
    async () => {
      const { data } = await api('accounts');
      const list = el('div');
      const order = el('select', {}, ...Object.entries(ORDERS).map(([value, [textContent]]) => el('option', { value, textContent })));
      const search = el('input', { type: 'search', placeholder: '名前・会社名・#番号で探す' });
      const draw = () => {
        const q = search.value.trim().toLowerCase();
        const hit = data.filter((a) => !q || a.name.toLowerCase().includes(q) || a.company.toLowerCase().includes(q) || `#${a.id}` === q);
        hit.sort(ORDERS[order.value][1]);
        const cards = hit.slice(0, 50).map((a) =>
          el(
            'details',
            { className: 'card' },
            el('summary', { textContent: `${a.name}(#${a.id})${a.online ? ' ・ 接続中' : ''}${a.banned === null ? '' : ' ・ 利用停止中'}` }),
            el('p', {
              className: 'sub',
              textContent: [
                `登録: ${time(a.createdAt)}`,
                `最後に遊んだ日時: ${a.lastAt ? time(a.lastAt) : '記録なし'}`,
                `遊んだ時間の合計: ${a.playSec === null ? '記録なし' : minutes(a.playSec)}`,
                a.cash !== null && `会社の中身: 資金 ${a.cash.toLocaleString('ja-JP')} 円 / 駅・停留所 ${a.stops} / 路線 ${a.routes} / 車両 ${a.vehicles}`,
                a.company && `会社名: ${a.company}`,
                a.bio && `プロフィール: ${a.bio}`,
                a.banned !== null && `停止の理由: ${a.banned}`,
              ]
                .filter(Boolean)
                .join('\n'),
            }),
            playerActions(a.id, a.name),
          ),
        );
        const more = hit.length > 50 ? el('p', { className: 'sub', textContent: `ほかに${hit.length - 50}人います。検索で絞ってください` }) : null;
        list.replaceChildren(...empty(cards, '該当するプレイヤーはいません'), ...(more ? [more] : []));
      };
      search.oninput = order.onchange = draw;
      draw();
      return [search, el('label', { className: 'period order' }, '並べ替え ', order), list];
    },
  ],
  chat: [
    'チャット',
    async () => {
      const { data } = await api('chat');
      return empty(
        data
          .reverse()
          .map((m) =>
            el(
              'details',
              { className: 'card' },
              el('summary', { textContent: `${m.name}: ${m.text}` }),
              el('p', { className: 'sub', textContent: `${time(m.at)} ・ #${m.from}` }),
              playerActions(m.from, m.name),
            ),
          ),
        '発言はありません(サーバーを再起動すると消えます)',
      );
    },
  ],
  news: [
    'お知らせ管理',
    async () => {
      const { data } = await api('announcements');
      const title = el('input', { required: true, maxLength: 40, placeholder: 'タイトル(40文字まで)' });
      const body = el('textarea', { required: true, maxLength: 500, rows: 4, placeholder: '本文(500文字まで)' });
      const titleEn = el('input', { maxLength: 80, placeholder: '英語のタイトル(省略すると、英語でも日本語が出ます)' });
      const bodyEn = el('textarea', { maxLength: 1000, rows: 3, placeholder: '英語の本文(タイトルと両方書いたときだけ使われます)' });
      const force = el('input', { type: 'checkbox' });
      const form = el(
        'form',
        {},
        title,
        body,
        titleEn,
        bodyEn,
        el('label', {}, force, ' 強制表示(全員の画面にいま出す。閉じるまで操作できない)'),
        el('button', { type: 'submit', textContent: 'お知らせを出す' }),
      );
      form.onsubmit = (e) => {
        e.preventDefault();
        if (confirm(`${force.checked ? '強制表示: する(遊んでいる全員の画面に、いま出ます)' : '強制表示: しない(メニューに表示されます)'}\nこのお知らせを出しますか`))
          act('announce', title.value, body.value, { force: force.checked, titleEn: titleEn.value, bodyEn: bodyEn.value });
      };
      const cards = data.map((a) =>
        el(
          'section',
          { className: 'card' },
          el('div', { className: 'sub', textContent: `${time(a.at)}${a.force ? ' ・ 強制表示' : ''}` }),
          el('h2', { textContent: a.title }),
          el('p', { textContent: a.body }),
          button('消す', () => confirm(`お知らせ「${a.title}」を消しますか`) && act('unannounce', String(a.id)), 'danger'),
        ),
      );
      return [form, ...empty(cards, 'お知らせはありません')];
    },
  ],
  usage: [
    'プレイヤー動向',
    async () => {
      const { data } = await api('usage');
      const days = [...(data?.days ?? [])].sort((a, b) => a.date.localeCompare(b.date));
      if (!days.length) return [text('p', 'まだ利用状況の記録はありません。', 'sub')];
      const period = el('select', {}, ...[7, 30].map((n) => el('option', { value: String(n), textContent: `直近${n}日` })), el('option', { value: 'all', textContent: '全期間' }));
      const output = el('div');
      const draw = () => {
        const cutoff = new Date();
        cutoff.setUTCDate(cutoff.getUTCDate() - (period.value === 'all' ? 0 : Number(period.value) - 1));
        const firstDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(cutoff);
        const selected = period.value === 'all' ? days : days.filter((d) => d.date >= firstDay);
        const counts = (key) => selected.map((d) => d[key]).filter(Number.isFinite);
        const sum = (key) => {
          const values = counts(key);
          return values.length ? values.reduce((a, b) => a + b, 0) : null;
        };
        const peak = counts('peakOnline');
        const sources = new Map();
        for (const day of selected) {
          for (const [name, count] of Object.entries(day.sources ?? {})) {
            if (Number.isFinite(count) && count > 0) sources.set(name, (sources.get(name) ?? 0) + count);
          }
        }
        const latestDays = selected.slice(-14);
        const acquisition = [...sources].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
        const byHour = Array.from({ length: 24 }, (_, hour) => {
          const values = selected.map((d) => d.hourPeak?.[hour]).filter(Number.isFinite);
          return [`${String(hour).padStart(2, '0')}:00`, values.length ? Math.max(...values) : null];
        });
        output.replaceChildren(
          panel(
            '期間内の利用状況',
            cards([
              ['新規登録', withUnit(sum('signups'), '人')],
              ['初めて駅・停留所を作った', withUnit(sum('firstStops'), '人')],
              ['初めて路線を作った', withUnit(sum('firstRoutes'), '人')],
              ['登録日以降に初めて再訪', withUnit(sum('returns'), '人')],
              ['最大同時接続', withUnit(peak.length ? Math.max(...peak) : null, '人')],
              ['総プレイ時間', Number.isFinite(sum('playSec')) ? minutes(sum('playSec')) : '—'],
            ]),
            text('p', '日本時間で集計。初建設・初路線・初再訪は、その行動をした日で数えます。同じ日に登録した人の追跡ではないため、転換率は表示していません。', 'sub'),
          ),
          el(
            'div',
            { className: 'chart-grid' },
            panel(
              '日別の最大同時接続',
              text('p', '選択した期間のうち直近14記録日。単位: 人', 'sub'),
              bars(
                latestDays.map((d) => [d.date.slice(5), d.peakOnline]),
                '日別の最大同時接続',
              ),
            ),
            panel('ページを開いた経由', text('p', '流入タグまたは参照元の区分。上位10件。単位: 回', 'sub'), bars(acquisition, '流入区分別のページ閲覧回数', 10)),
          ),
          el(
            'details',
            { className: 'card panel hours' },
            text('summary', '時間帯（日本時間）ごとの最大同時接続'),
            text('p', '選択した期間で、各時間帯に記録された最も多い同時接続数です。平均ではありません。単位: 人', 'sub'),
            bars(byHour, '時間帯ごとの最大同時接続', 24),
          ),
          panel(
            '日別の明細',
            dataTable(
              ['日付', 'ページを開いた回数', '登録画面', '新規登録', '初建設', '初路線', '初再訪', '接続アカウント', '最大同時接続'],
              [...selected]
                .reverse()
                .map((d) => [d.date, ...['visits', 'registerOpens', 'signups', 'firstStops', 'firstRoutes', 'returns', 'players', 'peakOnline'].map((k) => number(d[k]))]),
              `記録のある日: ${selected.length}日。ページを開いた回数は閲覧人数ではありません。`,
            ),
          ),
        );
      };
      period.onchange = draw;
      draw();
      return [el('label', { className: 'period' }, '集計期間 ', period), output];
    },
  ],
  overview: ['サーバー', serverState],
};

async function show(name) {
  current = name;
  const turn = ++shown;
  for (const b of $('tabs').children) b.toggleAttribute('aria-current', b.dataset.tab === name);
  const content = await TABS[name][1]();
  if (turn === shown) $('view').replaceChildren(...content);
}

const open = (name) => {
  notice('');
  $('view').replaceChildren();
  show(name).catch(failed);
};

function logout() {
  key = '';
  shown++;
  sessionStorage.removeItem('adminKey');
  $('view').replaceChildren();
  $('app').hidden = $('logout').hidden = true;
  $('login').hidden = false;
}

async function enter() {
  try {
    await api('overview');
  } catch (e) {
    return failed(e);
  }
  sessionStorage.setItem('adminKey', key);
  $('login').hidden = true;
  $('app').hidden = $('logout').hidden = false;
  open(current);
}

for (const [name, [label]] of Object.entries(TABS)) {
  const b = button(label, () => open(name));
  b.dataset.tab = name;
  $('tabs').append(b);
}
$('tabs').append(button('再読み込み', () => open(current)));
$('login').onsubmit = (e) => {
  e.preventDefault();
  key = $('key').value;
  $('key').value = '';
  notice('');
  enter();
};
$('logout').onclick = () => {
  logout();
  notice('');
};
if (key) enter();
