// ==UserScript==
// @name         LINUX DO 论坛增强
// @namespace    https://github.com/mobaiit/UserScript
// @version      1.3.4
// @description  只看楼主/某人、楼主标记、关注词高亮、隐藏已读、到最新楼、快捷回复、到1楼、跳楼、本地收藏与已读标记、复制楼层链接、Alt+点击看原图、外链新标签打开（纯本地运行，不发额外请求）
// @match        *://linux.do/*
// @run-at       document-idle
// @grant        none
// @author       mobaiit
// @updateURL    https://raw.githubusercontent.com/mobaiit/UserScript/master/LinuxDo-Enhanced.user.js
// @downloadURL  https://raw.githubusercontent.com/mobaiit/UserScript/master/LinuxDo-Enhanced.user.js
// @supportURL   https://github.com/mobaiit/UserScript/issues
// @license      GPL-3.0
// ==/UserScript==

(function () {
  'use strict';

  const FAV_KEY = 'ldoEnhance.favs.v1';
  const READ_KEY = 'ldoEnhance.read.v1';
  const OP_KEY = 'ldoEnhance.op.v1';
  const KW_KEY = 'ldoEnhance.keywords.v1';
  const QUICK_KEY = 'ldoEnhance.quickReplies.v1';
  const QUICK_MIN_LEN = 16; // 快捷短语至少16字，避免太短发不出去
  const DEFAULT_QUICK = [
    '谢谢佬友分享，内容很详细，我先收藏下来慢慢研究学习。',
    '学习了，这个思路对我很有帮助，感谢佬友无私分享经验。',
    '先收藏了，回头按照这个方法实际操作一遍看看效果如何。',
    '这个方案看起来不错，我准备在自己的环境里试一下再反馈。',
    '感谢整理，帖子写得很清楚，对新手非常友好，顶一下。',
  ];
  const READ_CAP = 500;
  const DEFAULT_KEYWORDS = ['开源', '福利', 'Muse'];

  let filterUser = null; // 当前「只看」过滤的用户名，null = 显示全部
  let panelCollapsed = false;
  try { panelCollapsed = localStorage.getItem('ldoEnhance.panelCollapsed') === '1'; } catch { /* ignore */ }
  let hideRead = false;
  try { hideRead = localStorage.getItem('ldoEnhance.hideRead') === '1'; } catch { /* ignore */ }
  let opUsername = null;
  let opTopicId = null;
  let lastUrl = location.href;

  /* ---------- storage ---------- */
  function readJSON(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(key) || 'null');
      return v && typeof v === 'object' ? v : fallback;
    } catch {
      return fallback;
    }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* full/blocked */ }
  }
  const getFavs = () => readJSON(FAV_KEY, {});
  const getReads = () => readJSON(READ_KEY, {});

  function getKeywords() {
    try {
      const raw = localStorage.getItem(KW_KEY);
      if (raw === null) return [...DEFAULT_KEYWORDS];
      const v = JSON.parse(raw);
      return Array.isArray(v) ? v.filter((s) => typeof s === 'string' && s.trim()) : [];
    } catch {
      return [...DEFAULT_KEYWORDS];
    }
  }

  function markRead(topicId) {
    if (!topicId) return;
    const reads = getReads();
    reads[topicId] = Date.now();
    const ids = Object.keys(reads);
    if (ids.length > READ_CAP) {
      ids.sort((a, b) => reads[a] - reads[b])
        .slice(0, ids.length - READ_CAP)
        .forEach((id) => delete reads[id]);
    }
    writeJSON(READ_KEY, reads);
  }

  /* ---------- topic helpers ---------- */
  function parseTopic(pathname = location.pathname) {
    const m = pathname.match(/^\/t\/(?:[^/]+\/)?(\d+)(?:\/(\d+))?\/?$/);
    return m ? { id: m[1], post: m[2] ? Number(m[2]) : null } : null;
  }
  function topicTitle() {
    const el = document.querySelector('#topic-title .fancy-title, #topic-title h1, h1 .fancy-title');
    const t = (el && el.textContent.trim()) || document.title.replace(/\s*-\s*LINUX DO.*$/i, '').trim();
    return t || '未命名帖子';
  }
  function postUsername(postEl) {
    const card = postEl.querySelector('[data-user-card]');
    if (card && card.dataset.userCard) return card.dataset.userCard;
    const name = postEl.querySelector('.names .username a, .username a');
    return name ? name.textContent.trim() : null;
  }
  function postNumber(postEl) {
    const m = (postEl.id || '').match(/^post_(\d+)$/);
    if (m) return Number(m[1]);
    const inner = postEl.querySelector('article[id^="post_"]');
    const m2 = inner && inner.id.match(/^post_(\d+)$/);
    return m2 ? Number(m2[1]) : null;
  }

  // 纯本地：只从已加载的 DOM 里认楼主，不向站点发任何额外请求。
  // 认到后记在本机，下次直接跳到中间楼层也能标记楼主。
  function resolveOP(topicId) {
    if (opTopicId === topicId && opUsername) return opUsername;
    const first = document.querySelector('#post_1');
    const fromDom = first && postUsername(first.closest('.topic-post') || first);
    if (fromDom) {
      opUsername = fromDom; opTopicId = topicId;
      const cache = readJSON(OP_KEY, {});
      if (cache[topicId] !== fromDom) {
        cache[topicId] = fromDom;
        const ids = Object.keys(cache);
        if (ids.length > READ_CAP) ids.slice(0, ids.length - READ_CAP).forEach((id) => delete cache[id]);
        writeJSON(OP_KEY, cache);
      }
      return opUsername;
    }
    const cached = readJSON(OP_KEY, {})[topicId];
    if (cached) {
      opUsername = cached; opTopicId = topicId;
      return opUsername;
    }
    return null;
  }

  /* ---------- toast ---------- */
  let toastTimer = null;
  function toast(msg) {
    let el = document.getElementById('ldo-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ldo-toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  /* ---------- styles ---------- */
  const style = document.createElement('style');
  style.textContent = `
    #ldo-panel{position:fixed;right:10px;top:50%;transform:translateY(-50%);z-index:99999;
      display:flex;flex-direction:column;gap:4px;align-items:stretch;width:84px;box-sizing:border-box;
      padding:8px 7px;border-radius:14px;font-size:12px;line-height:1;
      background:var(--secondary,#fff);color:var(--primary,#222);
      border:1px solid var(--primary-low,#ddd);box-shadow:0 4px 16px rgba(0,0,0,.16)}
    #ldo-panel button{border:0;background:transparent;color:inherit;cursor:pointer;width:100%;
      padding:7px 4px;border-radius:9px;font-size:12px;white-space:nowrap;text-align:center}
    #ldo-panel button:hover{background:var(--primary-very-low,#f0f0f0)}
    #ldo-panel button.on{background:#e8f5e9;color:#1b5e20;font-weight:600}
    #ldo-panel [data-act="toggle"]{color:var(--primary-medium,#888);padding:3px 4px}
    #ldo-panel.collapsed{width:auto}
    #ldo-panel.collapsed > :not([data-act="toggle"]){display:none !important}
    #ldo-panel input{width:100%;box-sizing:border-box;border:1px solid var(--primary-low,#ddd);border-radius:9px;
      padding:7px 4px;font-size:12px;background:transparent;color:inherit;outline:none;text-align:center}
    #ldo-favlist,#ldo-kwbox{position:fixed;right:104px;top:50%;transform:translateY(-50%);z-index:99999;width:320px;max-height:60vh;overflow:auto;
      padding:10px 12px;border-radius:12px;font-size:13px;display:none;
      background:var(--secondary,#fff);color:var(--primary,#222);
      border:1px solid var(--primary-low,#ddd);box-shadow:0 8px 28px rgba(0,0,0,.2)}
    #ldo-favlist.show,#ldo-kwbox.show{display:block}
    #ldo-favlist .row{display:flex;gap:8px;align-items:baseline;padding:5px 0}
    #ldo-favlist a{flex:1;color:inherit;text-decoration:none}
    #ldo-favlist a:hover{text-decoration:underline}
    #ldo-favlist .del{border:0;background:transparent;cursor:pointer;color:#999;font-size:14px}
    #ldo-kwbox textarea{width:100%;box-sizing:border-box;min-height:96px;resize:vertical;
      border:1px solid var(--primary-low,#ddd);border-radius:9px;padding:8px;
      font-size:13px;background:transparent;color:inherit;outline:none}
    #ldo-kwbox .hint{color:var(--primary-medium,#888);font-size:12px;margin:6px 0}
    #ldo-kwbox .ops{display:flex;gap:8px;justify-content:flex-end}
    #ldo-kwbox .ops button{border:1px solid var(--primary-low,#ddd);background:transparent;color:inherit;
      cursor:pointer;padding:6px 14px;border-radius:999px;font-size:12px}
    #ldo-kwbox .ops button.primary{background:#e8f5e9;color:#1b5e20;border-color:transparent;font-weight:600}
    #ldo-quickreply{position:fixed;right:104px;top:50%;transform:translateY(-50%);z-index:99999;width:300px;max-height:60vh;overflow:auto;
      padding:10px 12px;border-radius:12px;font-size:13px;display:none;
      background:var(--secondary,#fff);color:var(--primary,#222);
      border:1px solid var(--primary-low,#ddd);box-shadow:0 8px 28px rgba(0,0,0,.2)}
    #ldo-quickreply.show{display:block}
    #ldo-quickreply .phrase{display:block;width:100%;box-sizing:border-box;text-align:left;cursor:pointer;
      border:1px solid var(--primary-low,#ddd);background:transparent;color:inherit;
      padding:8px 10px;border-radius:9px;font-size:13px;margin:6px 0}
    #ldo-quickreply .phrase:hover{background:var(--primary-very-low,#f0f0f0)}
    #ldo-quickreply .hint{color:var(--primary-medium,#888);font-size:12px;margin:6px 0}
    #ldo-quickreply textarea{width:100%;box-sizing:border-box;min-height:96px;resize:vertical;display:none;
      border:1px solid var(--primary-low,#ddd);border-radius:9px;padding:8px;
      font-size:13px;background:transparent;color:inherit;outline:none}
    #ldo-quickreply.editing textarea{display:block}
    #ldo-quickreply .ops{display:flex;gap:8px;justify-content:flex-end;margin-top:6px}
    #ldo-quickreply .ops button{border:1px solid var(--primary-low,#ddd);background:transparent;color:inherit;
      cursor:pointer;padding:6px 14px;border-radius:999px;font-size:12px}
    #ldo-composer-quick{display:flex;flex-wrap:wrap;gap:6px;align-items:center;
      padding:6px 0 8px;font-size:12px}
    #ldo-composer-quick .label{color:var(--primary-medium,#888)}
    #ldo-composer-quick button{border:1px solid var(--primary-low,#ddd);background:transparent;
      color:inherit;cursor:pointer;padding:4px 10px;border-radius:999px;font-size:12px}
    #ldo-composer-quick button:hover{background:var(--primary-very-low,#f0f0f0)}
    #ldo-toast{position:fixed;left:50%;bottom:64px;transform:translateX(-50%) translateY(8px);z-index:100000;
      padding:8px 14px;border-radius:999px;font-size:13px;opacity:0;pointer-events:none;transition:.18s;
      background:rgba(20,20,20,.88);color:#fff}
    #ldo-toast.show{opacity:1;transform:translateX(-50%)}
    .ldo-badge{margin-left:6px;padding:1px 6px;border-radius:999px;font-size:11px;vertical-align:middle;
      background:#fff3cd;color:#7a5b00}
    .ldo-badge.read{background:var(--primary-very-low,#eee);color:var(--primary-medium,#888)}
    .ldo-read-title{opacity:.55}
    .ldo-kw{background:#ffe58a;color:inherit;padding:0 1px;border-radius:2px}
    .ldo-copy-floor{border:0;background:transparent;cursor:pointer;font-size:12px;
      color:var(--primary-medium,#888);padding:4px 6px}
    .ldo-copy-floor:hover{color:var(--primary,#222)}
    .ldo-hidden-by-op,.ldo-hidden-read{display:none !important}
    .ldo-op-post .topic-body{box-shadow:inset 3px 0 0 #e8a33d;background:rgba(232,163,61,.06)}
    .ldo-op-badge{margin-left:6px;padding:1px 6px;border-radius:999px;font-size:11px;vertical-align:middle;
      background:#e8a33d;color:#fff;font-weight:600}
  `;
  document.head.appendChild(style);

  /* ---------- panel ---------- */
  const panel = document.createElement('div');
  panel.id = 'ldo-panel';
  panel.innerHTML = `
    <button type="button" data-act="toggle" title="收起/展开工具条">收起 ›</button>
    <button type="button" data-act="op" title="只看楼主 (Alt+O)">只看楼主</button>
    <input type="text" data-role="user" placeholder="用户名" title="输入用户名，回车只看他">
    <button type="button" data-act="onlyUser">只看某人</button>
    <button type="button" data-act="clearFilter">显示全部</button>
    <button type="button" data-act="fav" title="本地收藏 (Alt+F)">☆ 收藏</button>
    <input type="number" data-role="jump" min="1" placeholder="楼层" title="输入楼层号回车跳转">
    <button type="button" data-act="jump">跳楼</button>
    <button type="button" data-act="first">到1楼</button>
    <button type="button" data-act="latest">到最新楼</button>
    <button type="button" data-act="quickReply" title="快捷回复1楼">快捷回复</button>
    <button type="button" data-act="hideRead">隐藏已读 关</button>
    <button type="button" data-act="keywords">关注词</button>
    <button type="button" data-act="favs">收藏夹</button>
    <button type="button" data-act="top" title="回到顶部 (Alt+T)">↑ 顶部</button>`;
  document.body.appendChild(panel);

  const favList = document.createElement('div');
  favList.id = 'ldo-favlist';
  document.body.appendChild(favList);

  const kwBox = document.createElement('div');
  kwBox.id = 'ldo-kwbox';
  kwBox.innerHTML = `
    <div style="font-weight:600;margin-bottom:6px">关注词</div>
    <textarea placeholder="每行一个关注词"></textarea>
    <div class="hint">帖子列表里，标题含关注词的会高亮显示。每行一个，也可以用逗号分隔；留空则不高亮。</div>
    <div class="ops">
      <button type="button" data-kw="cancel">取消</button>
      <button type="button" data-kw="save" class="primary">保存</button>
    </div>`;
  document.body.appendChild(kwBox);

  const quickBox = document.createElement('div');
  quickBox.id = 'ldo-quickreply';
  document.body.appendChild(quickBox);

  const btn = (act) => panel.querySelector(`[data-act="${act}"]`);
  const jumpInput = panel.querySelector('[data-role="jump"]');
  const userInput = panel.querySelector('[data-role="user"]');
  const kwTextarea = kwBox.querySelector('textarea');

  function setLabel(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }

  function renderPanel() {
    const topic = parseTopic();
    const favs = getFavs();
    panel.classList.toggle('collapsed', panelCollapsed);
    setLabel(btn('toggle'), panelCollapsed ? '‹' : '收起 ›');
    const topicOnly = ['op', 'onlyUser', 'fav', 'jump', 'first', 'latest', 'quickReply'];
    topicOnly.forEach((act) => { btn(act).style.display = topic ? '' : 'none'; });
    userInput.style.display = topic ? '' : 'none';
    jumpInput.style.display = topic ? '' : 'none';
    btn('clearFilter').style.display = topic && filterUser ? '' : 'none';
    btn('hideRead').style.display = topic ? 'none' : '';
    btn('keywords').style.display = topic ? 'none' : '';
    const filteringOP = !!(filterUser && opUsername && filterUser === opUsername);
    btn('op').classList.toggle('on', filteringOP);
    btn('onlyUser').classList.toggle('on', !!filterUser && !filteringOP);
    btn('hideRead').classList.toggle('on', hideRead);
    setLabel(btn('hideRead'), hideRead ? '隐藏已读 开' : '隐藏已读 关');
    const isFav = !!(topic && favs[topic.id]);
    setLabel(btn('fav'), isFav ? '★ 已收藏' : '☆ 收藏');
    btn('fav').classList.toggle('on', isFav);
    setLabel(btn('favs'), `收藏夹 (${Object.keys(favs).length})`);
  }

  function renderFavList() {
    const favs = getFavs();
    const ids = Object.keys(favs).sort((a, b) => favs[b].ts - favs[a].ts);
    favList.innerHTML = ids.length
      ? ids.map((id) => `<div class="row"><a href="${favs[id].url}">${escapeHtml(favs[id].title)}</a>
          <button type="button" class="del" data-del="${id}" title="移除">×</button></div>`).join('')
      : '<div style="color:#999">还没有收藏，在帖子里点 ☆ 收藏即可（只存在本机浏览器）</div>';
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  /* ---------- 只看楼主 / 某人 ---------- */
  function setFilter(user) {
    filterUser = user || null;
    if (filterUser) userInput.value = filterUser;
    applyFilter();
    renderPanel();
  }

  function toggleOnlyOP() {
    const topic = parseTopic();
    if (!topic) return;
    const op = resolveOP(topic.id);
    if (!op) { toast('没找到楼主信息，先回到 1 楼再试'); return; }
    if (filterUser === op) {
      setFilter(null);
      toast('已显示全部楼层');
    } else {
      setFilter(op);
      toast(`只看楼主：${op}`);
    }
  }

  function applyOnlyUserFromInput() {
    const name = userInput.value.trim().replace(/^@/, '');
    if (!name) { toast('先输入用户名，或点某层楼的「只看他」'); return; }
    setFilter(name);
    toast(`只看：${name}`);
  }

  function applyFilter() {
    document.querySelectorAll('.topic-post').forEach((post) => {
      if (!filterUser) { post.classList.remove('ldo-hidden-by-op'); return; }
      const user = postUsername(post);
      const num = postNumber(post);
      const keep = num === 1 || !user || user === filterUser;
      post.classList.toggle('ldo-hidden-by-op', !keep);
    });
  }

  // 楼主楼层标记：左侧橙条 + 用户名旁「楼主」徽标
  function markOPPosts() {
    const topic = parseTopic();
    if (!topic) return;
    const op = resolveOP(topic.id);
    document.querySelectorAll('.topic-post').forEach((post) => {
      const isOP = !!(op && postUsername(post) === op);
      post.classList.toggle('ldo-op-post', isOP);
      const badge = post.querySelector('.ldo-op-badge');
      if (isOP && !badge) {
        const nameEl = post.querySelector('.names .username, .username');
        if (nameEl) {
          const b = document.createElement('span');
          b.className = 'ldo-op-badge';
          b.textContent = '楼主';
          nameEl.after(b);
        }
      } else if (!isOP && badge) {
        badge.remove();
      }
    });
  }

  function toggleFav() {
    const topic = parseTopic();
    if (!topic) return;
    const favs = getFavs();
    if (favs[topic.id]) {
      delete favs[topic.id];
      toast('已取消收藏');
    } else {
      favs[topic.id] = {
        title: topicTitle(),
        url: `${location.origin}/t/${topic.id}`,
        ts: Date.now(),
      };
      toast('已收藏到本机收藏夹');
    }
    writeJSON(FAV_KEY, favs);
    renderPanel();
    renderFavList();
    markListTopics(true);
  }

  /* ---------- 跳楼 / 到最新楼 ---------- */
  function jumpToFloorNumber(n) {
    const topic = parseTopic();
    if (!topic || !Number.isInteger(n) || n < 1) return;
    const el = document.getElementById(`post_${n}`);
    if (el && !el.closest('.ldo-hidden-by-op')) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      // Discourse 按 /t/<slug>/<id>/<楼层> 定位，未加载的楼层走 URL 跳转
      const slug = location.pathname.split('/')[2];
      location.href = /^\d+$/.test(slug) ? `/t/${topic.id}/${n}` : `/t/${slug}/${topic.id}/${n}`;
    }
  }

  function jumpToFloor() {
    const n = Number(jumpInput.value);
    if (!Number.isInteger(n) || n < 1) { toast('输入一个楼层号'); return; }
    jumpToFloorNumber(n);
  }

  function latestFloorNumber() {
    let best = 0;
    // 时间轴上的「当前 / 总楼层」
    document.querySelectorAll('.topic-timeline, .timeline-container, .topic-map').forEach((el) => {
      const m = (el.textContent || '').match(/(\d+)\s*\/\s*(\d+)/);
      if (m) best = Math.max(best, Number(m[2]));
    });
    // 帖子统计里的回复数 + 1 楼
    document.querySelectorAll(
      '.topic-map .replies .number, .topic-map .number-of-replies, .posts-count'
    ).forEach((el) => {
      const n = parseInt((el.textContent || '').replace(/[^\d]/g, ''), 10);
      if (n) best = Math.max(best, n + 1);
    });
    return best || null;
  }

  function goLatest() {
    const topic = parseTopic();
    if (!topic) return;
    const n = latestFloorNumber();
    if (n) {
      toast(`到最新楼：${n} 楼`);
      jumpToFloorNumber(n);
    } else {
      // 拿不到总楼层时用一个足够大的楼层号，Discourse 会落到最后一楼附近
      jumpToFloorNumber(999999);
    }
  }

  /* ---------- 快捷回复1楼 ---------- */
  function getQuickPhrases() {
    try {
      const raw = localStorage.getItem(QUICK_KEY);
      if (raw === null) return [...DEFAULT_QUICK];
      const v = JSON.parse(raw);
      if (!Array.isArray(v)) return [];
      const valid = v.filter((x) => typeof x === 'string' && [...x.trim()].length >= QUICK_MIN_LEN);
      // 旧版存的短短语自动换成新版默认长短语；用户主动清空则保持为空
      return valid.length || !v.length ? valid : [...DEFAULT_QUICK];
    } catch {
      return [...DEFAULT_QUICK];
    }
  }

  function renderQuickBox() {
    const phrases = getQuickPhrases();
    quickBox.classList.remove('editing');
    quickBox.innerHTML = `
      <div style="font-weight:600">快捷回复</div>
      <div class="hint">点一条短语打开回复1楼的编辑框并填好内容，你确认后再手动发送；也可以空白回复。每条短语至少16字。</div>
      ${phrases.map((t) => `<button type="button" class="phrase" data-phrase="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('')}
      <button type="button" class="phrase" data-phrase="">空白回复</button>
      <textarea placeholder="每行一条快捷短语"></textarea>
      <div class="ops">
        <button type="button" data-qr="edit">编辑短语</button>
        <button type="button" data-qr="save" style="display:none">保存</button>
      </div>`;
  }

  function openQuickReply() {
    favList.classList.remove('show');
    kwBox.classList.remove('show');
    quickBox.classList.remove('show');
    // 直接用站内回复框（回复1楼），快捷短语会出现在站内编辑框上方
    openReplyToFirst('');
  }

  // 把快捷短语条注入站内回复编辑框上方，点短语填入编辑框，发送仍手动
  function ensureComposerQuickBar() {
    const ta = document.querySelector(
      '#reply-control textarea.d-editor-input, #reply-control textarea, .d-editor-textarea-wrapper textarea'
    );
    if (!ta || document.getElementById('ldo-composer-quick')) return;
    const host = ta.closest('#reply-control') || ta.parentElement;
    if (!host) return;
    const bar = document.createElement('div');
    bar.id = 'ldo-composer-quick';
    const phrases = getQuickPhrases();
    bar.innerHTML = `<span class="label">快捷回复</span>` +
      phrases.map((t) => `<button type="button" data-phrase="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('') +
      `<button type="button" data-qr-edit="1" title="编辑快捷短语">编辑</button>`;
    const editorWrap = ta.closest('.d-editor') || ta.closest('.d-editor-textarea-wrapper') || ta;
    editorWrap.parentElement.insertBefore(bar, editorWrap);
    bar.addEventListener('click', (e) => {
      const phraseBtn = e.target.closest && e.target.closest('[data-phrase]');
      if (phraseBtn) {
        const text = phraseBtn.dataset.phrase || '';
        const sep = ta.value && !ta.value.endsWith('\n') ? '\n' : '';
        ta.value = ta.value + sep + text;
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        ta.dispatchEvent(new Event('change', { bubbles: true }));
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(ta.value.length, ta.value.length);
        return;
      }
      if (e.target.dataset && e.target.dataset.qrEdit) {
        renderQuickBox();
        quickBox.classList.add('show', 'editing');
        const editTa = quickBox.querySelector('textarea');
        const saveBtn = quickBox.querySelector('[data-qr="save"]');
        editTa.value = getQuickPhrases().join('\n');
        if (saveBtn) saveBtn.style.display = '';
        editTa.focus();
      }
    });
  }

  function insertIntoComposer(text, onFail, maxTries) {
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      const ta = document.querySelector(
        '#reply-control textarea.d-editor-input, #reply-control textarea, .d-editor-textarea-wrapper textarea'
      );
      if (ta) {
        clearInterval(timer);
        if (text) {
          const sep = ta.value && !ta.value.endsWith('\n') ? '\n' : '';
          ta.value = ta.value + sep + text;
          ta.dispatchEvent(new Event('input', { bubbles: true }));
          ta.dispatchEvent(new Event('change', { bubbles: true }));
        }
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(ta.value.length, ta.value.length);
        ensureComposerQuickBar();
      } else if (tries > (maxTries || 25)) {
        clearInterval(timer);
        if (onFail) onFail();
        else toast('回复框没打开，确认已登录且帖子可回复');
      }
    }, 200);
  }

  // 帖子底部站内的「回复」按钮（回复主题/楼主），在任意楼层都能直接用
  function findTopicReplyButton() {
    const candidates = document.querySelectorAll(
      '#topic-footer-buttons button, .topic-footer-main-buttons button, ' +
      '#topic-footer-buttons .btn, .topic-footer-main-buttons .btn, ' +
      '.timeline-footer-controls button, .topic-timeline button'
    );
    for (const b of candidates) {
      const label = (b.textContent || '').trim();
      const title = b.getAttribute('title') || '';
      if (label === '回复' || b.classList.contains('create') ||
          (b.classList.contains('reply') && title.includes('回复'))) return b;
    }
    return null;
  }

  // 只负责打开回复框并填入短语，发送永远由你手动点
  function openReplyToFirst(text) {
    const topic = parseTopic();
    if (!topic) return;
    quickBox.classList.remove('show');
    const first = document.getElementById('post_1');
    // 1楼在 DOM 里但被 Discourse 虚拟列表「斗篷」了的时候，里面没有回复按钮，
    // 这种情况不能当作已加载。优先用底部站内「回复」按钮，任意楼层直接打开。
    const firstReplyBtn = first && first.querySelector(
      '.post-controls button.reply, button.reply, .post-controls button.create'
    );
    const replyBtn = firstReplyBtn || findTopicReplyButton();
    if (replyBtn) {
      replyBtn.click();
      insertIntoComposer(text || '');
      return;
    }
    // 按钮不在 DOM 里时，先试站内快捷键 r（回复主题），不用滚动页面
    const shortcutEvent = new KeyboardEvent('keydown', {
      key: 'r', code: 'KeyR', bubbles: true, cancelable: true,
    });
    Object.defineProperty(shortcutEvent, 'keyCode', { get: () => 82 });
    Object.defineProperty(shortcutEvent, 'which', { get: () => 82 });
    document.body.dispatchEvent(shortcutEvent);
    insertIntoComposer(text || '', () => {
      // 快捷键也没打开编辑框，最后才跳回1楼兜底
      try {
        sessionStorage.setItem('ldoEnhance.pendingReply1',
          JSON.stringify({ topicId: topic.id, text: text || '', ts: Date.now() }));
      } catch { /* ignore */ }
      jumpToFloorNumber(1);
    }, 6);
  }

  function checkPendingReply() {
    let pending = null;
    try {
      pending = JSON.parse(sessionStorage.getItem('ldoEnhance.pendingReply1') || 'null');
    } catch { /* ignore */ }
    if (!pending) return;
    const topic = parseTopic();
    if (!topic || pending.topicId !== topic.id || Date.now() - pending.ts > 30000) {
      try { sessionStorage.removeItem('ldoEnhance.pendingReply1'); } catch { /* ignore */ }
      return;
    }
    if (!document.getElementById('post_1')) return; // 还没加载到1楼，等下一次刷新
    try { sessionStorage.removeItem('ldoEnhance.pendingReply1'); } catch { /* ignore */ }
    openReplyToFirst(pending.text || '');
  }

  quickBox.addEventListener('click', (e) => {
    const phraseBtn = e.target.closest && e.target.closest('[data-phrase]');
    if (phraseBtn) {
      openReplyToFirst(phraseBtn.dataset.phrase || '');
      return;
    }
    const act = e.target.dataset && e.target.dataset.qr;
    const ta = quickBox.querySelector('textarea');
    const saveBtn = quickBox.querySelector('[data-qr="save"]');
    if (act === 'edit') {
      ta.value = getQuickPhrases().join('\n');
      quickBox.classList.add('editing');
      saveBtn.style.display = '';
      ta.focus({ preventScroll: true });
    } else if (act === 'save') {
      const list = [...new Set(ta.value.split('\n').map((x) => x.trim()).filter(Boolean))];
      const tooShort = list.filter((x) => [...x].length < QUICK_MIN_LEN);
      if (tooShort.length) {
        toast(`短语至少16字，这条太短：${tooShort[0]}`);
        return;
      }
      writeJSON(QUICK_KEY, list);
      renderQuickBox();
      const oldBar = document.getElementById('ldo-composer-quick');
      if (oldBar) oldBar.remove();
      ensureComposerQuickBar();
      toast(list.length ? `快捷短语已保存 ${list.length} 条` : '快捷短语已清空');
    }
  });

  /* ---------- 隐藏已读 / 关注词 ---------- */
  function toggleHideRead() {
    hideRead = !hideRead;
    try { localStorage.setItem('ldoEnhance.hideRead', hideRead ? '1' : '0'); } catch { /* ignore */ }
    const hidden = markListTopics(true);
    renderPanel();
    toast(hideRead ? `已隐藏 ${hidden} 篇已读帖子` : '已显示全部帖子');
  }

  function openKeywords() {
    kwTextarea.value = getKeywords().join('\n');
    favList.classList.remove('show');
    kwBox.classList.add('show');
    kwTextarea.focus();
  }

  function saveKeywords() {
    const list = [...new Set(
      kwTextarea.value.split(/[\n,，]/).map((s) => s.trim()).filter(Boolean)
    )];
    writeJSON(KW_KEY, list);
    kwBox.classList.remove('show');
    markListTopics(true);
    toast(list.length ? `关注词已保存：${list.join('、')}` : '关注词已清空');
  }

  kwBox.addEventListener('click', (e) => {
    const act = e.target.dataset && e.target.dataset.kw;
    if (act === 'save') saveKeywords();
    else if (act === 'cancel') kwBox.classList.remove('show');
  });

  panel.addEventListener('click', (e) => {
    const act = e.target.dataset && e.target.dataset.act;
    if (act === 'toggle') {
      panelCollapsed = !panelCollapsed;
      try { localStorage.setItem('ldoEnhance.panelCollapsed', panelCollapsed ? '1' : '0'); } catch { /* ignore */ }
      if (panelCollapsed) { favList.classList.remove('show'); kwBox.classList.remove('show'); quickBox.classList.remove('show'); }
      renderPanel();
    }
    else if (act === 'op') toggleOnlyOP();
    else if (act === 'onlyUser') applyOnlyUserFromInput();
    else if (act === 'clearFilter') { setFilter(null); toast('已显示全部楼层'); }
    else if (act === 'fav') toggleFav();
    else if (act === 'jump') jumpToFloor();
    else if (act === 'first') { jumpToFloorNumber(1); }
    else if (act === 'latest') goLatest();
    else if (act === 'quickReply') openQuickReply();
    else if (act === 'hideRead') toggleHideRead();
    else if (act === 'keywords') openKeywords();
    else if (act === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
    else if (act === 'favs') { kwBox.classList.remove('show'); renderFavList(); favList.classList.toggle('show'); }
  });
  jumpInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') jumpToFloor();
    e.stopPropagation();
  });
  userInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') applyOnlyUserFromInput();
    e.stopPropagation();
  });
  favList.addEventListener('click', (e) => {
    const id = e.target.dataset && e.target.dataset.del;
    if (!id) return;
    const favs = getFavs();
    delete favs[id];
    writeJSON(FAV_KEY, favs);
    renderFavList();
    renderPanel();
    markListTopics(true);
  });
  document.addEventListener('click', (e) => {
    if (!favList.contains(e.target) && !panel.contains(e.target)) {
      favList.classList.remove('show');
    }
    if (!kwBox.contains(e.target) && !panel.contains(e.target)) {
      kwBox.classList.remove('show');
    }
    if (!quickBox.contains(e.target) && !panel.contains(e.target)) {
      quickBox.classList.remove('show');
    }
  });

  document.addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key.toLowerCase();
    if (k === 'o') { e.preventDefault(); toggleOnlyOP(); }
    else if (k === 'f') { e.preventDefault(); toggleFav(); }
    else if (k === 't') { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  });

  /* ---------- per-post decoration ---------- */
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
      return ok;
    }
  }

  function decoratePosts() {
    const topic = parseTopic();
    if (!topic) return;
    document.querySelectorAll('article[id^="post_"]').forEach((article) => {
      if (article.dataset.ldoDecorated) return;
      const n = postNumber(article);
      if (!n) return;
      const bar = article.querySelector('.post-controls .actions, .post-controls, .topic-meta-data');
      if (!bar) return;
      article.dataset.ldoDecorated = '1';

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'ldo-copy-floor';
      copyBtn.textContent = '复制楼层链接';
      copyBtn.addEventListener('click', async () => {
        const url = `${location.origin}/t/${topic.id}/${n}`;
        toast(await copyText(url) ? `已复制 ${n} 楼链接` : url);
      });
      bar.appendChild(copyBtn);

      const user = postUsername(article);
      if (user) {
        const onlyBtn = document.createElement('button');
        onlyBtn.type = 'button';
        onlyBtn.className = 'ldo-copy-floor';
        onlyBtn.textContent = '只看他';
        onlyBtn.title = `只看 ${user} 的楼层`;
        onlyBtn.addEventListener('click', () => {
          if (filterUser === user) {
            setFilter(null);
            toast('已显示全部楼层');
          } else {
            setFilter(user);
            toast(`只看：${user}`);
          }
        });
        bar.appendChild(onlyBtn);
      }
    });
  }

  function enhanceContent() {
    document.querySelectorAll('.cooked a[href]').forEach((a) => {
      try {
        const u = new URL(a.href);
        if (u.hostname !== location.hostname && !a.dataset.ldoExt) {
          a.dataset.ldoExt = '1';
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
        }
      } catch { /* relative/invalid href */ }
    });
  }

  // Alt + 点击图片：新标签打开原图（普通点击仍走站内灯箱）
  document.addEventListener('click', (e) => {
    if (!e.altKey) return;
    const img = e.target.closest && e.target.closest('.cooked img');
    if (!img) return;
    e.preventDefault();
    e.stopPropagation();
    const lightbox = img.closest('a.lightbox');
    let src = img.dataset.largeSrc || (lightbox && lightbox.href) || '';
    if (!src && img.srcset) {
      const parts = img.srcset.split(',').map((s) => s.trim().split(/\s+/));
      parts.sort((a, b) => (parseInt(b[1]) || 0) - (parseInt(a[1]) || 0));
      src = parts[0] && parts[0][0];
    }
    window.open(src || img.src, '_blank', 'noopener');
  }, true);

  /* ---------- topic list: 已读/收藏标记 + 关注词高亮 + 隐藏已读 ---------- */
  function highlightTitle(a, keywords) {
    // 只处理纯文本标题（或已被我们高亮过的），避免破坏标题里的图标等元素
    const onlyMarks = [...a.children].every((c) => c.classList && c.classList.contains('ldo-kw'));
    if (a.children.length && !onlyMarks) return;
    const plain = a.textContent;
    if (!keywords.length) {
      if (onlyMarks && a.children.length) a.textContent = plain;
      return;
    }
    const pattern = keywords
      .slice()
      .sort((x, y) => y.length - x.length)
      .map((kw) => kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|');
    const re = new RegExp(`(${pattern})`, 'gi');
    if (!re.test(plain)) {
      if (onlyMarks && a.children.length) a.textContent = plain;
      return;
    }
    a.innerHTML = escapeHtml(plain).replace(
      new RegExp(`(${pattern})`, 'gi'),
      '<mark class="ldo-kw">$1</mark>'
    );
  }

  function markListTopics(force = false) {
    const favs = getFavs();
    const reads = getReads();
    const keywords = getKeywords();
    let hiddenCount = 0;
    document.querySelectorAll('a.title, a.raw-topic-link').forEach((a) => {
      let id = null;
      try {
        const m = new URL(a.href).pathname.match(/^\/t\/(?:[^/]+\/)?(\d+)(?:\/\d+)?\/?$/);
        id = m && m[1];
      } catch { /* ignore */ }
      if (!id) return;
      const state = favs[id] ? 'fav' : (reads[id] ? 'read' : '');
      const row = a.closest('tr.topic-list-item, tr, .topic-list-item, li');
      const shouldHide = !!(hideRead && reads[id]);
      if (row) row.classList.toggle('ldo-hidden-read', shouldHide);
      if (shouldHide) hiddenCount += 1;

      const key = `${state}|${hideRead ? 1 : 0}|${keywords.join('\u0001')}|${a.textContent}`;
      if (!force && a.dataset.ldoKey === key) return;
      a.dataset.ldoKey = key;
      a.classList.toggle('ldo-read-title', state === 'read');
      highlightTitle(a, keywords);
      const old = a.parentElement && a.parentElement.querySelector(':scope > .ldo-badge');
      if (old) old.remove();
      if (state && a.parentElement) {
        const badge = document.createElement('span');
        badge.className = `ldo-badge${state === 'read' ? ' read' : ''}`;
        badge.textContent = state === 'fav' ? '★ 已收藏' : '已读';
        a.after(badge);
      }
    });
    return hiddenCount;
  }

  /* ---------- SPA lifecycle ---------- */
  function refresh() {
    applyFilter();
    markOPPosts();
    decoratePosts();
    enhanceContent();
    markListTopics();
    renderPanel();
    ensureComposerQuickBar();
    checkPendingReply();
  }

  function onNavigate() {
    const topic = parseTopic();
    filterUser = null;
    userInput.value = '';
    if (!topic || opTopicId !== topic.id) { opUsername = null; opTopicId = null; }
    if (topic) markRead(topic.id);
    favList.classList.remove('show');
    kwBox.classList.remove('show');
    quickBox.classList.remove('show');
    refresh();
  }

  let debounce = null;
  const observer = new MutationObserver(() => {
    clearTimeout(debounce);
    debounce = setTimeout(refresh, 300);
  });
  observer.observe(document.body, { childList: true, subtree: true });

  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      onNavigate();
    }
  }, 500);

  onNavigate();
})();
