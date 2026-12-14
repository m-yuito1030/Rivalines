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
const minutes = (sec) => (sec >= 3600 ? `${Math.floor(sec / 3600)}時間${Math.round((sec % 3600) / 60)}分` : `${Math.round(sec / 60)}分`);
const pct = (a, b) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '-');

let key = sessionStorage.getItem('adminKey') ?? '';
let current = 'overview';
let shown = 0;

function notice(text, error = false) {
  const n = $('notice');
  n.textContent = text;
  n.className = error ? 'error' : '';
  n.hidden = !text;
  if (text) n.scrollIntoView({ block: 'nearest' });
}

async function api(action, who = '', text = '', extra = {}) {
  const r = await fetch('/api/admin', { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-key': key }, body: JSON.stringify({ action, who, text, ...extra }) });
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

const empty = (list, text) => (list.length ? list : [el('p', { className: 'sub', textContent: text })]);

const TABS = {
  overview: [
    '状況',
    async () => {
      const { data: s } = await api('overview');
      const rows = [
        ['ワールド', `${s.env.label}(版: ${s.env.version})`],
        ['接続中', `${s.online}人(上限 ${s.maxOnline}人)`],
        ['登録', `${s.accounts}人`],
        ['未対応の通報', `${s.reports}件`],
        ['ゲーム内の日付', s.date],
        ['街の数', String(s.towns)],
        ['人口', s.pop.toLocaleString('ja-JP')],
        ['車両', `${s.vehicles}台`],
        ['処理時間', `計算 ${s.perf.simMs} ms / 配信 ${s.perf.replMs} ms`],
      ];
      return [el('dl', {}, ...rows.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]))];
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
            el('div', { className: 'actions' }, button('対応済みにする', () => act('dismiss', String(r.id)))),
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
      const search = el('input', { type: 'search', placeholder: '名前・会社名・#番号で探す' });
      const draw = () => {
        const q = search.value.trim().toLowerCase();
        const hit = data.filter((a) => !q || a.name.toLowerCase().includes(q) || a.company.toLowerCase().includes(q) || `#${a.id}` === q);
        hit.sort((a, b) => b.online - a.online || a.id - b.id);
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
      search.oninput = draw;
      draw();
      return [search, el('p'), list];
    },
  ],
  chat: [
    'チャット',
    async () => {
      const { data } = await api('chat');
      return empty(
        data.reverse().map((m) =>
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
    'お知らせ',
    async () => {
      const { data } = await api('announcements');
      const title = el('input', { required: true, maxLength: 40, placeholder: 'タイトル(40文字まで)' });
      const body = el('textarea', { required: true, maxLength: 500, rows: 4, placeholder: '本文(500文字まで)' });
      const titleEn = el('input', { maxLength: 80, placeholder: '英語のタイトル(省略すると、英語でも日本語が出ます)' });
      const bodyEn = el('textarea', { maxLength: 1000, rows: 3, placeholder: '英語の本文(タイトルと両方書いたときだけ使われます)' });
      const target = el('select', {}, ...[['both', 'メインワールドとテストワールド'], ['live', 'メインワールドだけ'], ['next', 'テストワールドだけ']].map(([v, t]) => el('option', { value: v, textContent: t })));
      const force = el('input', { type: 'checkbox' });
      const form = el('form', {}, title, body, titleEn, bodyEn, el('label', {}, '出す先: ', target), el('label', {}, force, ' 強制表示(全員の画面にいま出す。閉じるまで操作できない)'), el('button', { type: 'submit', textContent: 'お知らせを出す' }));
      form.onsubmit = (e) => {
        e.preventDefault();
        const where = target.selectedOptions[0].textContent;
        if (confirm(`出す先: ${where}\n${force.checked ? '強制表示: する(遊んでいる全員の画面に、いま出ます)' : '強制表示: しない(メニューに表示されます)'}\nこのお知らせを出しますか`))
          act('announce', title.value, body.value, { target: target.value, force: force.checked, titleEn: titleEn.value, bodyEn: bodyEn.value });
      };
      const cards = data.map((a) =>
        el(
          'section',
          { className: 'card' },
          el('div', { className: 'sub', textContent: `${time(a.at)} ・ ${{ live: 'メインワールド', next: 'テストワールド' }[a.target] ?? 'メインとテスト'}${a.force ? ' ・ 強制表示' : ''}` }),
          el('h2', { textContent: a.title }),
          el('p', { textContent: a.body }),
          button('消す', () => confirm(`お知らせ「${a.title}」を消しますか`) && act('unannounce', String(a.id)), 'danger'),
        ),
      );
      return [form, ...empty(cards, 'お知らせはありません')];
    },
  ],
  usage: [
    '利用状況',
    async () => {
      const { data } = await api('usage');
      const days = data.days;
      if (!days.length) return [el('p', { className: 'sub', textContent: 'まだ記録がありません(記録は、この機能が入った版から数え始めます)' })];
      const sumOf = (list) => list.reduce((t, d) => ({ visits: t.visits + d.visits, registerOpens: t.registerOpens + d.registerOpens, signups: t.signups + d.signups, firstStops: t.firstStops + d.firstStops }), { visits: 0, registerOpens: 0, signups: 0, firstStops: 0 });
      const funnel = (label, t) =>
        el(
          'section',
          { className: 'card' },
          el('h2', { textContent: label }),
          el('p', {
            textContent: `ページを開いた ${t.visits}回 → 登録画面を開いた ${t.registerOpens}回(${pct(t.registerOpens, t.visits)}) → 登録した ${t.signups}人(${pct(t.signups, t.registerOpens)}) → 駅を作った ${t.firstStops}人(${pct(t.firstStops, t.signups)})`,
          }),
        );
      const head = ['日付', '開いた回数', '登録画面', '登録', '駅を作った', '遊んだ人', '遊んだ時間'];
      const row = (d) => el('tr', {}, ...[d.date, d.visits, d.registerOpens, d.signups, d.firstStops, d.players, minutes(d.playSec)].map((v) => el('td', { textContent: String(v) })));
      const table = el('table', {}, el('thead', {}, el('tr', {}, ...head.map((h) => el('th', { textContent: h })))), el('tbody', {}, ...[...days].reverse().map(row)));
      return [
        funnel('直近7日', sumOf(days.slice(-7))),
        funnel('これまでの合計', data.sum),
        el('p', { className: 'sub', textContent: '日付は日本時間です。「開いた回数」は、ブラウザのタブごとに1回数えます(同じ人が何度も開けば、その分も数えます)。人は区別していません。' }),
        el('div', { className: 'scroll' }, table),
      ];
    },
  ],
  traffic: [
    '通信量',
    async () => [el('pre', { textContent: (await api('traffic')).msg })],
  ],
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
