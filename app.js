(() => {
  'use strict';

  // 云环境配置来自 config.js（未提交到仓库）。
  // 复制 config.example.js 为 config.js，填入你自己的值。
  const publicConfig = window.APP_CONFIG || {};

  const app = document.querySelector('#app');
  const toastRegion = document.querySelector('#toast-region');
  const splash = document.querySelector('#splash');
  let splashReleased = false;

  function releaseSplash() {
    if (splashReleased || !splash) return;
    splashReleased = true;
    splash.classList.add('is-out');
    window.setTimeout(() => splash.remove(), 520);
  }

  function storedCols() {
    try {
      const saved = Number(localStorage.getItem('menu.cols'));
      return [2, 3, 4].includes(saved) ? saved : 2;
    } catch { return 2; }
  }

  function dateKey(value) {
    if (!value) return '';
    if (typeof value === 'string') return value.slice(0, 10);
    const d = new Date(value);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  const state = {
    session: null,
    membership: null,
    space: null,
    members: [],
    menu: [],
    orders: [],
    view: 'home',
    cols: storedCols(),
    calMonth: null,
    calDay: null,
    category: '全部',
    search: '',
    orderTab: 'pending',
    cart: new Map(),
    onboardingMode: 'create',
    syncing: false,
    syncedAt: null,
  };

  let cloud;
  let pendingOtp = null;
  let resendTimer = null;
  let confirmCallback = null;
  let dataRequest = null;

  const paths = {
    bowl: '<path d="M4 11h16c0 5-3 8-8 8s-8-3-8-8Z"/><path d="M2 11h20M8 21h8M8 7c0-2 2-2 2-4M14 8c0-2 2-2 2-4"/>',
    cup: '<path d="M5 4h12v7a6 6 0 0 1-12 0V4Z"/><path d="M17 6h2a3 3 0 0 1 0 6h-2M8 21h8M12 17v4"/>',
    heart: '<path d="M20.8 5.7a5.5 5.5 0 0 0-7.8 0L12 6.8l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 22l8.8-8.5a5.5 5.5 0 0 0 0-7.8Z"/>',
    home: '<path d="m3 11 9-8 9 8"/><path d="M5 10v10h14V10M9 20v-6h6v6"/>',
    gift: '<path d="M3 8h18v4H3zM5 12h14v9H5zM12 8v13"/><path d="M12 8H7.5A2.5 2.5 0 1 1 10 5.5L12 8Zm0 0h4.5A2.5 2.5 0 1 0 14 5.5L12 8Z"/>',
    spark: '<path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3Z"/><path d="m19 16 .8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    arrow: '<path d="M5 12h14M14 7l5 5-5 5"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    download: '<path d="M12 3v12m0 0 4-4m-4 4-4-4M4 17v3h16v-3"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3A1.7 1.7 0 0 0 10 3v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z"/>',
    logout: '<path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9"/>',
    receipt: '<path d="M5 3h14v19l-3-2-4 2-4-2-3 2V3Z"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/><path d="M8 14h2M14 14h2M8 18h2"/>',
    users: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2M16 5a3 3 0 0 1 0 6M18 13a5 5 0 0 1 3 5v2"/>',
    note: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v5h5M9 12h6M9 16h4"/>',
  };

  function icon(name, className = '') {
    return `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.spark}</svg>`;
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
  }

  function unwrap(result) {
    if (result.error) throw result.error;
    return result.data;
  }

  function errorMessage(error) {
    const message = error?.message || String(error || '操作没有完成，请稍后重试');
    if (/network|fetch|网络/i.test(message)) return '网络连接不稳定，请检查网络后重试';
    if (/42501|permission|not allowed|权限/i.test(message)) return '当前账号没有执行此操作的权限';
    if (/unauthenticated|invalid_grant|登录/i.test(message)) return message;
    return message;
  }

  function toast(message, type = 'normal') {
    const node = document.createElement('div');
    node.className = `toast ${type === 'error' ? 'error' : ''}`;
    node.textContent = message;
    toastRegion.appendChild(node);
    window.setTimeout(() => node.remove(), 3200);
  }

  function setBusy(form, busy, label = '处理中') {
    const submit = form?.querySelector('[type="submit"]');
    if (!submit) return;
    if (busy) {
      submit.dataset.originalText = submit.textContent;
      submit.textContent = label;
      submit.disabled = true;
    } else {
      submit.textContent = submit.dataset.originalText || submit.textContent;
      submit.disabled = false;
    }
  }

  function hydrateIcons(root = document) {
    root.querySelectorAll('[data-icon]:not([data-hydrated])').forEach(node => {
      const label = node.textContent;
      node.innerHTML = `${icon(node.dataset.icon)}${escapeHtml(label)}`;
      node.dataset.hydrated = 'true';
    });
  }

  function myMembership() {
    return state.members.find(member => member.owner_id === state.session?.user?.id) || state.membership;
  }

  function displayName() {
    return myMembership()?.nickname || state.session?.user?.name || '我';
  }

  function formatFullDate() {
    return new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })
      .format(new Date())
      .replace(/(日|号)(星期|周)/, '$1 $2');
  }

  function formatShortDate(value) {
    const date = new Date(`${value}T12:00:00`);
    return `${date.getMonth() + 1}.${String(date.getDate()).padStart(2, '0')}`;
  }

  function formatTime(value) {
    if (!value) return '';
    return new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
  }

  function orderItemsText(order) {
    return (order.items || []).map(item => `${item.title} ×${item.qty || 1}`).join('、');
  }

  function activeOrders() {
    return state.orders.filter(order => ['pending', 'accepted', 'preparing'].includes(order.status));
  }

  function statusLabel(status) {
    return ({ pending: '等待回应', accepted: '已接单', preparing: '正在准备', completed: '已完成', declined: '已婉拒', cancelled: '已撤销' })[status] || status;
  }

  function isXhsHost(hostname) {
    const host = String(hostname || '').toLowerCase();
    return host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com') || host === 'xhslink.com' || host.endsWith('.xhslink.com');
  }

  function normalizeXhsUrl(raw) {
    const value = String(raw ?? '').trim();
    if (!value) return null;
    const candidate = /^https?:\/\//i.test(value)
      ? value
      : /^(?:www\.)?(?:xiaohongshu\.com|xhslink\.com)\//i.test(value) ? `https://${value}` : value;
    const match = candidate.match(/https?:\/\/[^\s，。；、！？）》】"'<>]+/i);
    if (!match) throw new Error('没有识别到链接，请粘贴小红书笔记地址');
    let url;
    try { url = new URL(match[0]); } catch { throw new Error('链接格式不完整，请重新粘贴'); }
    if (!isXhsHost(url.hostname)) throw new Error('目前只支持小红书笔记链接');
    url.protocol = 'https:';
    url.hash = '';
    return url.toString();
  }

  function safeNoteUrl(value) {
    try {
      const url = new URL(String(value));
      return url.protocol === 'https:' && isXhsHost(url.hostname) ? url.href : '';
    } catch { return ''; }
  }

  function noteLabel(item) {
    return ['饭食', '饮品'].includes(item.category) ? '看做法笔记' : '看参考笔记';
  }

  function shortNoteLabel(item) {
    return ['饭食', '饮品'].includes(item.category) ? '做法' : '笔记';
  }

  function noteLink(item, className = '') {
    const href = safeNoteUrl(item.note_url);
    if (!href) return '';
    return `<a class="note-link ${className}" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${icon('note')}<span>${noteLabel(item)}</span><span class="note-link-arrow" aria-hidden="true">↗</span></a>`;
  }

  function orderNoteLinks(order) {
    const items = (order.items || []).filter(item => safeNoteUrl(item.note_url));
    if (!items.length) return '';
    return `<div class="order-note-links">${items.map(item => `<a href="${escapeHtml(safeNoteUrl(item.note_url))}" target="_blank" rel="noopener noreferrer">${icon('note')}<span>${escapeHtml(item.title)} · ${shortNoteLabel(item)}</span></a>`).join('')}</div>`;
  }

  function brandLockup() {
    return `<div class="brand-lockup"><div class="brand-mark" aria-hidden="true"><span></span><span></span></div><div><h2>私藏点单</h2><p>PRIVATE MENU</p></div></div>`;
  }

  function renderFatal(message) {
    app.innerHTML = `<main class="boot-screen"><div class="brand-mark"><span></span><span></span></div><p class="eyebrow">CONNECTION PAUSED</p><h1>暂时打不开</h1><p class="muted">${escapeHtml(message)}</p><button class="button primary" data-action="reload">重新打开</button></main>`;
  }

  function renderLogin(message = '') {
    state.space = null;
    state.membership = null;
    app.innerHTML = `
      <main class="login-layout">
        <section class="login-editorial">
          ${brandLockup()}
          <div class="login-copy">
            <p class="eyebrow">A MENU FOR TWO</p>
            <h1>把想一起做的事，<br>写进<em>同一张菜单</em></h1>
            <p>饭菜、饮品、约会、家务和小小的心愿。你点单，我回应；也可以换过来。</p>
          </div>
          <div class="menu-specimen" aria-hidden="true">
            <div class="specimen-top"><span>TONIGHT'S SELECTION</span><span>NO. 001</span></div>
            <div class="specimen-row"><div><strong>慢炖番茄牛腩</strong><small>饭食 · 45 分钟</small></div><span>一份</span></div>
            <div class="specimen-row"><div><strong>散步去买花</strong><small>约会 · 晚饭后</small></div><span>一起</span></div>
            <div class="specimen-row"><div><strong>周末短途出逃</strong><small>心愿 · 等一个晴天</small></div><span>待定</span></div>
          </div>
        </section>
        <section class="login-panel">
          <div class="login-card">
            <p class="eyebrow">WELCOME BACK</p>
            <h2>回到你们的小馆</h2>
            <p class="muted">手机号验证码即可进入，新账号会自动注册。</p>
            <form id="phone-form" class="login-form">
              <label>手机号<input id="phone-input" name="phone" type="tel" inputmode="numeric" autocomplete="tel" maxlength="11" required placeholder="11 位手机号"></label>
              <label>验证码
                <div class="code-row"><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required placeholder="短信验证码"><button id="send-code" class="button secondary" type="button">获取验证码</button></div>
              </label>
              <p id="login-error" class="form-error">${escapeHtml(message)}</p>
              <button class="button primary wide" type="submit">登录 / 注册 ${icon('arrow')}</button>
            </form>
            <div class="divider">或者</div>
            <button class="button secondary wechat-button wide" data-action="wechat-login">使用微信登录</button>
            <p class="privacy-note">${icon('lock')}<span>没有公开广场和陌生人推荐。登录后还需创建或加入双人空间，才能看到菜单与记录。</span></p>
          </div>
        </section>
      </main>`;
  }

  function renderOnboarding() {
    const create = state.onboardingMode === 'create';
    app.innerHTML = `
      <main class="onboarding-shell">
        <section class="onboarding-card">
          ${brandLockup()}
          <h1>${create ? '开一间两个人的小馆' : '回到熟悉的餐桌'}</h1>
          <p class="muted">${create ? '起一个名字，再生成一枚 48 小时有效的邀请码。' : '输入对方给你的 6 位邀请码。一个空间最多两个人。'}</p>
          <div class="segmented">
            <button class="${create ? 'active' : ''}" data-action="onboarding-mode" data-mode="create">创建空间</button>
            <button class="${!create ? 'active' : ''}" data-action="onboarding-mode" data-mode="join">加入空间</button>
          </div>
          <form id="${create ? 'create-space-form' : 'join-space-form'}" class="onboarding-form">
            <label>你的昵称<input name="nickname" maxlength="12" required placeholder="对方会看到的称呼"></label>
            ${create
              ? '<label>空间名称<input name="spaceName" maxlength="24" required value="我们的小馆"></label>'
              : '<label>邀请码<input class="invite-input" name="inviteCode" maxlength="6" required autocapitalize="characters" placeholder="6 位字母或数字"></label>'}
            <p id="onboarding-error" class="form-error"></p>
            <button class="button primary wide" type="submit">${create ? '创建并生成邀请码' : '加入这间小馆'} ${icon('arrow')}</button>
          </form>
          <button class="button ghost" data-action="sign-out">退出当前账号</button>
        </section>
      </main>`;
  }

  function navItems(mobile = false) {
    const items = [
      ['home', 'home', '今晚'],
      ['menu', 'bowl', '菜单'],
      ['calendar', 'calendar', '日历'],
      ['orders', 'receipt', '订单'],
      ['memories', 'heart', '回忆'],
    ];
    if (!mobile) items.push(['settings', 'settings', '我们']);
    return items.map(([route, iconName, label]) => {
      const badge = route === 'orders' && activeOrders().length ? `<span class="nav-badge">${activeOrders().length}</span>` : '';
      return `<button class="nav-button ${state.view === route ? 'active' : ''}" data-route="${route}">${icon(iconName)}<span>${label}</span>${badge}</button>`;
    }).join('');
  }

  function avatarPair() {
    return `<div class="avatar-pair">${state.members.map(member => `<span class="avatar" title="${escapeHtml(member.nickname)}">${escapeHtml(member.nickname.slice(0, 1))}</span>`).join('')}${state.members.length < 2 ? '<span class="avatar" title="等待对方加入">+</span>' : ''}</div>`;
  }

  function renderApp() {
    if (!state.space) return renderOnboarding();
    const content = ({ home: renderHome, menu: renderMenu, calendar: renderCalendar, orders: renderOrders, memories: renderMemories, settings: renderSettings }[state.view] || renderHome)();
    app.innerHTML = `
      <div class="app-shell">
        <aside class="sidebar">
          ${brandLockup()}
          <nav class="side-nav" aria-label="主导航">${navItems()}</nav>
          <div class="sidebar-bottom">
            <div class="couple-mini"><p>${escapeHtml(state.space.name)}</p><small>${state.members.length === 2 ? '两个人，都在这儿' : '还差一个人入席'}</small></div>
            <div class="sync-state"><span class="sync-dot"></span>${state.syncedAt ? `云端已同步 · ${state.syncedAt}` : '等待同步'}</div>
          </div>
        </aside>
        <main class="main-area">
          <header class="topbar">
            <div class="mobile-brand"><h2>私藏点单</h2><p>PRIVATE MENU</p></div>
            <div class="topbar-date">${formatFullDate()} · ${escapeHtml(state.space.name)}</div>
            <div class="topbar-actions">${avatarPair()}<button class="icon-button" data-route="settings" aria-label="我们的空间">${icon('settings')}</button></div>
          </header>
          ${content}
        </main>
      </div>
      <nav class="mobile-nav" aria-label="移动端导航">${navItems(true)}</nav>
      ${state.cart.size ? `<button class="floating-cart" data-action="open-cart">查看这一单 <span>${[...state.cart.values()].reduce((sum, qty) => sum + qty, 0)}</span></button>` : ''}`;
  }

  function monthMeta() {
    const base = state.calMonth ? new Date(state.calMonth.y, state.calMonth.m, 1) : new Date();
    return { year: base.getFullYear(), month: base.getMonth() };
  }

  function ordersByDay() {
    const map = new Map();
    state.orders.forEach(order => {
      const key = dateKey(order.schedule_date);
      if (!key) return;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(order);
    });
    return map;
  }

  function dayKeyOf(year, month, day) {
    return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  function miniCalendar() {
    const { year, month } = monthMeta();
    const byDay = ordersByDay();
    const first = new Date(year, month, 1);
    const lead = (first.getDay() + 6) % 7;
    const total = new Date(year, month + 1, 0).getDate();
    const cells = ['一', '二', '三', '四', '五', '六', '日'].map(d => `<span class="head">${d}</span>`);
    for (let i = 0; i < lead; i += 1) cells.push('<span class="blank"></span>');
    for (let d = 1; d <= total; d += 1) {
      const list = byDay.get(dayKeyOf(year, month, d)) || [];
      const done = list.some(order => order.status === 'completed');
      cells.push(`<span class="${done ? 'done' : list.length ? 'has' : ''}">${d}</span>`);
    }
    return cells.join('');
  }

  function renderHome() {
    const current = activeOrders()[0];
    const completed = state.orders.filter(order => order.status === 'completed');
    const rated = completed.filter(order => order.rating);
    const pending = state.orders.filter(order => order.status === 'pending').length;
    const average = rated.length ? (rated.reduce((sum, order) => sum + order.rating, 0) / rated.length).toFixed(1) : '—';
    const heroTitle = current ? escapeHtml(orderItemsText(current)) : '今晚，想一起<br>做点什么？';
    const heroNote = current
      ? `${escapeHtml(current.owner_name || 'TA')} 点在 ${escapeHtml(current.time_slot)}${current.note ? `。${escapeHtml(current.note)}` : '。'}`
      : '从一道饭、一杯喝的，到一次散步。把“随便”换成一张可以回应的菜单。';
    const stats = [
      ['菜单收录', state.menu.length, '道'],
      ['已经完成', completed.length, '单'],
      ['等待回应', pending, '单'],
      ['平均评分', average, ''],
    ];
    return `<section class="page">
      <div class="page-heading"><div><p class="eyebrow">JUST THE TWO OF US</p><h1>${escapeHtml(displayName())}，今天想吃什么</h1><p>${formatFullDate()} · ${escapeHtml(state.space.name)}</p></div></div>
      <div class="widget-toolbar">
        <p class="widget-label" style="margin:0">我的桌面</p>
        <div class="cols-switch" role="group" aria-label="每行显示几格">
          ${[2, 3, 4].map(n => `<button class="${state.cols === n ? 'active' : ''}" data-action="set-cols" data-cols="${n}" aria-label="每行 ${n} 格" aria-pressed="${state.cols === n}"><span class="cols-dots">${'<i></i>'.repeat(n)}</span></button>`).join('')}
        </div>
      </div>
      <div class="widgets" data-cols="${state.cols}">
        <article class="widget widget-hero">
          <p class="widget-label">${current ? `NOW SERVING · ${statusLabel(current.status)}` : 'TABLE FOR TWO'}</p>
          <h2>${heroTitle}</h2>
          <p>${heroNote}</p>
          <button class="button small" data-route="${current ? 'orders' : 'menu'}">${current ? '看这一单' : '去挑几样'} ${icon('arrow')}</button>
        </article>
        ${stats.map(([label, value, unit]) => `<article class="widget widget-flat"><p class="widget-label">${label}</p><p class="widget-figure">${value}${unit ? `<small>${unit}</small>` : ''}</p></article>`).join('')}
        <article class="widget widget-cal">
          <p class="widget-label">这个月</p>
          <div class="mini-cal">${miniCalendar()}</div>
          <button class="text-button" data-route="calendar">打开日历 →</button>
        </article>
        <article class="widget widget-memory">
          <p class="widget-label">最近留下的一单</p>
          ${completed.length ? completed.slice(0, 2).map(order => `<div class="memory-line"><span>${formatShortDate(order.schedule_date)}</span><strong>${escapeHtml(orderItemsText(order))}</strong></div>`).join('') : '<p class="widget-note">第一单完成后，会留在这里。</p>'}
        </article>
      </div>
    </section>`;
  }

  function filteredMenu() {
    const query = state.search.trim().toLowerCase();
    return state.menu.filter(item => (state.category === '全部' || item.category === state.category) && (!query || `${item.title} ${item.description || ''}`.toLowerCase().includes(query)));
  }

  function toneFor(iconName) {
    return ({ bowl: 'wine', cup: 'blue', heart: 'wine', home: 'brass', gift: 'blue', spark: 'brass' })[iconName] || 'brass';
  }

  function renderMenuCard(item) {
    const own = item.owner_id === state.session.user.id;
    return `<article class="menu-card ${item.is_available ? '' : 'unavailable'}">
      <div class="menu-art" data-tone="${toneFor(item.icon)}"><span class="menu-category">${escapeHtml(item.category)}</span>${icon(item.icon)}</div>
      <div class="menu-body">
        <h3>${escapeHtml(item.title)}</h3>
        <p class="menu-description">${escapeHtml(item.description || '没有多余说明，留给你们自己定义。')}</p>
        ${noteLink(item)}
        <div class="menu-meta"><span>${escapeHtml(item.owner_name || '我们')} 收录</span><span>${escapeHtml(item.duration || '时间随意')}</span></div>
        <div class="menu-actions"><button class="button ${item.is_available ? 'secondary' : 'ghost'} small" data-action="add-cart" data-id="${item.id}" ${item.is_available ? '' : 'disabled'}>${item.is_available ? `${icon('plus')} 点这个` : '今天暂不接单'}</button></div>
        ${own ? `<div class="menu-owner-actions"><button class="link-button" data-action="toggle-item" data-id="${item.id}">${item.is_available ? '设为今日售罄' : '恢复可点'}</button><button class="link-button" data-action="edit-note" data-id="${item.id}">${safeNoteUrl(item.note_url) ? '改笔记链接' : '补小红书笔记'}</button><button class="link-button" data-action="delete-item" data-id="${item.id}">从菜单删除</button></div>` : ''}
      </div>
    </article>`;
  }

  function renderMenu() {
    const priority = ['饭食', '饮品', '约会', '家务', '心愿', '其他'];
    const present = new Set(state.menu.map(item => item.category));
    const categories = ['全部', ...priority.filter(name => present.has(name)), ...[...present].filter(name => !priority.includes(name))];
    const items = filteredMenu();
    return `<section class="page">
      <div class="page-heading"><div><p class="eyebrow">OUR PRIVATE MENU</p><h1>我们的菜单</h1><p>两个人都可以收录，也可以随时下架。</p></div><button class="button primary" data-action="add-item">${icon('plus')}<span class="button-label">添一道</span></button></div>
      <div class="menu-toolbar"><div class="filter-chips">${categories.map(category => `<button class="chip ${state.category === category ? 'active' : ''}" data-action="filter-category" data-category="${escapeHtml(category)}">${escapeHtml(category)}</button>`).join('')}</div><div class="search-box">${icon('search')}<input id="menu-search" value="${escapeHtml(state.search)}" placeholder="搜一道心意" aria-label="搜索菜单"></div></div>
      ${items.length ? `<div class="menu-grid">${items.map(renderMenuCard).join('')}</div>` : `<div class="empty-state">${icon('bowl')}<h3>${state.menu.length ? '没有找到这一项' : '菜单还是空的'}</h3><p>${state.menu.length ? '换个分类或关键词试试。' : '添一道饭、一个约会想法，或任何想一起完成的事。'}</p></div>`}
    </section>`;
  }

  function canCancel(order) {
    return order.owner_id === state.session.user.id && order.status === 'pending' && Date.now() - new Date(order.created_at).getTime() <= 5 * 60 * 1000;
  }

  function renderOrderActions(order) {
    const own = order.owner_id === state.session.user.id;
    const actions = [];
    if (!own && order.status === 'pending') {
      actions.push('<button class="button primary small" data-action="order-action" data-op="accept" data-id="' + order.id + '">接下这一单</button>');
      actions.push('<button class="button ghost small" data-action="order-action" data-op="decline" data-id="' + order.id + '">婉拒</button>');
    }
    if (canCancel(order)) actions.push(`<button class="button ghost small" data-action="order-action" data-op="cancel" data-id="${order.id}">5 分钟内撤销</button>`);
    if (order.status === 'accepted') actions.push(`<button class="button ghost small" data-action="order-action" data-op="preparing" data-id="${order.id}">开始准备</button>`);
    if (['accepted', 'preparing'].includes(order.status)) actions.push(`<button class="button primary small" data-action="order-action" data-op="complete" data-id="${order.id}">完成这一单</button>`);
    if (own && order.status === 'completed' && !order.rating) actions.push(`<button class="button secondary small" data-action="order-action" data-op="rate" data-id="${order.id}">评分并记下</button>`);
    if (order.status === 'completed') actions.push(`<button class="button ghost small" data-action="repeat-order" data-id="${order.id}">再点一次</button>`);
    if (!actions.length) return '';
    return `<div class="order-actions">${actions.join('')}</div>`;
  }

  function renderOrderCard(order) {
    return `<article class="order-card">
      <div class="order-main">
        <div class="order-side">
          <div class="order-date"><strong>${formatShortDate(order.schedule_date)}</strong><span>${escapeHtml(order.time_slot)}</span></div>
          <span class="status-pill ${order.status}">${statusLabel(order.status)}</span>
        </div>
        <div class="order-content"><h3>${escapeHtml(orderItemsText(order))}</h3><span class="order-by">${escapeHtml(order.owner_name || '我们')} 点单 · ${formatTime(order.created_at)}</span>${orderNoteLinks(order)}${order.note ? `<p class="order-note">点单留言：${escapeHtml(order.note)}</p>` : ''}${order.response_note ? `<p class="order-response">回应：${escapeHtml(order.response_note)}</p>` : ''}${order.completion_note ? `<p class="order-response">完成小记：${escapeHtml(order.completion_note)}</p>` : ''}${order.rating ? `<p class="rating-stars" aria-label="${order.rating} 星">${'★'.repeat(order.rating)}${'☆'.repeat(5 - order.rating)}</p>` : ''}</div>
      </div>${renderOrderActions(order)}
    </article>`;
  }

  function renderOrders() {
    const groups = {
      pending: state.orders.filter(order => order.status === 'pending'),
      active: state.orders.filter(order => ['accepted', 'preparing'].includes(order.status)),
      closed: state.orders.filter(order => ['completed', 'declined', 'cancelled'].includes(order.status)),
    };
    const tabs = [['pending', '待回应'], ['active', '进行中'], ['closed', '已结束']];
    const orders = groups[state.orderTab] || groups.pending;
    return `<section class="page"><div class="page-heading"><div><p class="eyebrow">ORDERS & RESPONSES</p><h1>订单与回应</h1><p>接单不是义务，婉拒也可以留一句话。</p></div><button class="button primary" data-route="menu">${icon('plus')}<span class="button-label">新点一单</span></button></div>
      <div class="order-tabs">${tabs.map(([key, label]) => `<button class="order-tab ${state.orderTab === key ? 'active' : ''}" data-action="order-tab" data-tab="${key}">${label} ${groups[key].length}</button>`).join('')}</div>
      ${orders.length ? `<div class="orders-list">${orders.map(renderOrderCard).join('')}</div>` : `<div class="empty-state">${icon('receipt')}<h3>这里暂时是空的</h3><p>有新的点单和回应时，会出现在这里。</p></div>`}</section>`;
  }

  function formatSelectedDay(key) {
    const [y, m, d] = key.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()];
    return `${m} 月 ${d} 日 · ${week}${key === dateKey(new Date()) ? ' · 今天' : ''}`;
  }

  function renderCalendar() {
    const { year, month } = monthMeta();
    const todayKey = dateKey(new Date());
    const byDay = ordersByDay();
    const first = new Date(year, month, 1);
    const lead = (first.getDay() + 6) % 7;
    const total = new Date(year, month + 1, 0).getDate();
    const selected = state.calDay || todayKey;
    const cells = [];
    for (let i = 0; i < lead; i += 1) cells.push('<span class="day-cell blank"></span>');
    for (let d = 1; d <= total; d += 1) {
      const key = dayKeyOf(year, month, d);
      const list = byDay.get(key) || [];
      const done = list.some(order => order.status === 'completed');
      const classes = ['day-cell', list.length ? 'has' : '', done ? 'done' : '', key === todayKey ? 'today' : '', key === selected ? 'selected' : ''].filter(Boolean).join(' ');
      cells.push(`<button class="${classes}" data-action="cal-day" data-date="${key}" aria-label="${month + 1} 月 ${d} 日${list.length ? `，${list.length} 单` : ''}">${d}${list.length ? '<span class="dot"></span>' : ''}</button>`);
    }
    const dayOrders = byDay.get(selected) || [];
    return `<section class="page">
      <div class="page-heading"><div><p class="eyebrow">OUR DAYS</p><h1>日历记录</h1><p>哪天一起吃过什么，都留在这里。</p></div></div>
      <div class="calendar-card">
        <div class="calendar-head">
          <h2>${year} 年 ${month + 1} 月</h2>
          <div class="month-nav">
            <button class="icon-button" data-action="cal-prev" aria-label="上个月">‹</button>
            <button class="icon-button" data-action="cal-next" aria-label="下个月">›</button>
          </div>
        </div>
        <div class="calendar-weekdays">${['一', '二', '三', '四', '五', '六', '日'].map(day => `<span>${day}</span>`).join('')}</div>
        <div class="calendar-grid">${cells.join('')}</div>
        <div class="calendar-legend"><span><i style="background:var(--surface-soft)"></i>有安排</span><span><i style="background:var(--peach)"></i>已完成</span><span><i style="border:1.5px solid var(--orange)"></i>今天</span></div>
      </div>
      <div class="calendar-day-list"><h3>${formatSelectedDay(selected)}</h3>
        ${dayOrders.length ? `<div class="orders-list">${dayOrders.map(renderOrderCard).join('')}</div>` : `<div class="empty-state">${icon('calendar')}<h3>这一天还是空的</h3><p>去菜单挑一样，把它填上。</p></div>`}
      </div>
    </section>`;
  }

  function topDish(completed) {
    const counts = new Map();
    completed.forEach(order => (order.items || []).forEach(item => counts.set(item.title, (counts.get(item.title) || 0) + (item.qty || 1))));
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '尚未产生';
  }

  function renderMemories() {
    const completed = state.orders.filter(order => order.status === 'completed');
    const rated = completed.filter(order => order.rating);
    const average = rated.length ? (rated.reduce((sum, order) => sum + order.rating, 0) / rated.length).toFixed(1) : '—';
    return `<section class="page"><div class="page-heading"><div><p class="eyebrow">OUR LITTLE ARCHIVE</p><h1>一起完成的事</h1><p>订单会过去，完成过的那一刻留下来。</p></div></div>
      <div class="memory-stats"><div class="memory-stat"><span>一起完成</span><strong>${completed.length} 单</strong></div><div class="memory-stat"><span>最常出现</span><strong>${escapeHtml(topDish(completed))}</strong></div><div class="memory-stat"><span>平均评分</span><strong>${average}</strong></div></div>
      ${completed.length ? `<div class="timeline">${completed.map(order => `<article class="memory-card"><div class="memory-top"><span class="memory-date">${formatShortDate(order.schedule_date)} · ${escapeHtml(order.time_slot)}</span>${order.rating ? `<span class="rating-stars">${'★'.repeat(order.rating)}${'☆'.repeat(5 - order.rating)}</span>` : ''}</div><h3>${escapeHtml(orderItemsText(order))}</h3><p class="memory-note">${escapeHtml(order.completion_note || order.note || '这一单没有留下文字，但已经认真完成。')}</p><button class="text-button" data-action="repeat-order" data-id="${order.id}">按这份菜单再点一次</button></article>`).join('')}</div>` : `<div class="empty-state">${icon('heart')}<h3>回忆还在等第一单</h3><p>完成后可以评分并留下小记，也会出现在这里。</p></div>`}</section>`;
  }

  function renderSettings() {
    const expired = new Date(state.space.invite_expires_at) < new Date();
    const canRefreshInvite = state.membership?.role === 'host' && state.members.length < 2;
    return `<section class="page"><div class="page-heading"><div><p class="eyebrow">JUST THE TWO OF US</p><h1>${escapeHtml(state.space.name)}</h1><p>空间创建于 ${formatTime(state.space.created_at)}</p></div></div>
      <div class="settings-grid">
        <section class="settings-card"><h3>入席的人</h3>${state.members.map(member => `<div class="member-row"><span class="avatar">${escapeHtml(member.nickname.slice(0, 1))}</span><div><strong>${escapeHtml(member.nickname)}</strong><small>${member.role === 'host' ? '空间创建人' : '受邀加入'} · ${formatTime(member.created_at)}</small></div></div>`).join('')}${state.members.length < 2 ? '<p>对方加入后，菜单、订单和回忆会自动同步。</p>' : '<p>两个人都已入席。</p>'}</section>
        <section class="settings-card"><h3>私密邀请</h3><p>邀请码仅用于加入这个空间，${expired ? '当前邀请码已过期，请更新后再分享。' : '每次生成后 48 小时内有效。'}</p><div class="invite-code"><strong>${escapeHtml(state.space.invite_code)}</strong><button class="icon-button" data-action="copy-invite" aria-label="复制邀请码" ${expired ? 'disabled' : ''}>${icon('copy')}</button></div>${canRefreshInvite ? `<div class="settings-actions"><button class="button ghost" data-action="refresh-invite">${expired ? '生成新邀请码' : '更新邀请码'}</button></div>` : ''}</section>
        <section class="settings-card"><h3>你的数据</h3><p>可以导出空间资料、菜单与全部订单，留存为 JSON 文件。云端数据按双人空间隔离。</p><div class="settings-actions"><button class="button secondary" data-action="export-data">${icon('download')} 导出记录</button><button class="button ghost" data-action="refresh">重新同步</button></div></section>
        <section class="settings-card"><h3>当前账号</h3><p>以 ${escapeHtml(displayName())} 的身份在这个空间里。退出不会删除任何菜单或记录。</p><button class="button ghost" data-action="sign-out">${icon('logout')} 退出登录</button></section>
      </div></section>`;
  }

  async function sendPhoneCode() {
    const input = document.querySelector('#phone-input');
    const button = document.querySelector('#send-code');
    const error = document.querySelector('#login-error');
    const phone = input.value.trim();
    if (!/^1\d{10}$/.test(phone)) {
      error.textContent = '请输入正确的 11 位手机号';
      input.focus();
      return;
    }
    error.textContent = '';
    button.disabled = true;
    button.textContent = '发送中';
    try {
      const sent = await cloud.auth.sendOtp({ phone });
      if (sent.error) throw sent.error;
      pendingOtp = { phone, verificationId: sent.data.verificationId, isExistingUser: sent.data.isExistingUser };
      toast('验证码已发送，请注意查收');
      let seconds = 60;
      button.textContent = `${seconds}s 后重发`;
      clearInterval(resendTimer);
      resendTimer = setInterval(() => {
        seconds -= 1;
        if (!document.body.contains(button) || seconds <= 0) {
          clearInterval(resendTimer);
          if (document.body.contains(button)) { button.disabled = false; button.textContent = '重新获取'; }
        } else button.textContent = `${seconds}s 后重发`;
      }, 1000);
    } catch (err) {
      error.textContent = errorMessage(err);
      button.disabled = false;
      button.textContent = '获取验证码';
    }
  }

  async function submitPhoneLogin(form) {
    const data = new FormData(form);
    const phone = data.get('phone').trim();
    const token = data.get('code').trim();
    const error = document.querySelector('#login-error');
    if (!pendingOtp || pendingOtp.phone !== phone) {
      error.textContent = '请先获取当前手机号的验证码';
      return;
    }
    if (!/^\d{4,8}$/.test(token)) {
      error.textContent = '请输入短信中的验证码';
      return;
    }
    setBusy(form, true, '正在进入');
    error.textContent = '';
    try {
      const completed = await cloud.auth.verifyOtp({ phone: pendingOtp.phone, verificationId: pendingOtp.verificationId, isExistingUser: pendingOtp.isExistingUser, token });
      if (completed.error) throw completed.error;
      if (!completed.data) throw new Error('登录没有完成，请重试');
      pendingOtp = null;
      await onSignedIn(completed.data);
    } catch (err) {
      error.textContent = errorMessage(err);
      setBusy(form, false);
    }
  }

  async function loginWithWechat() {
    if (!/^https:$/.test(location.protocol) || /localhost|127\.0\.0\.1/.test(location.hostname)) {
      toast('微信登录需在正式发布后使用，现在可先用手机号验证码', 'error');
      return;
    }
    try {
      const result = await cloud.auth.signInWithOAuth({ provider: 'wechat', redirectTo: location.origin });
      if (result.error) throw result.error;
      if (!result.data?.url) throw new Error('没有取得微信登录地址，请稍后重试');
      location.assign(result.data.url);
    } catch (err) {
      const error = document.querySelector('#login-error');
      if (error) error.textContent = errorMessage(err);
      else toast(errorMessage(err), 'error');
    }
  }

  async function restoreAuth() {
    const url = new URL(location.href);
    if (url.searchParams.has('code') || url.searchParams.has('error')) {
      const provider = url.searchParams.get('provider');
      if (provider !== 'wechat') return renderLogin('授权回调缺少有效的登录方式，请重新登录');
      if (typeof cloud.auth.handleWechatWebCallback !== 'function') return renderLogin('登录组件版本不匹配，请刷新后重试');
      const result = await cloud.auth.handleWechatWebCallback();
      if (result.error) return renderLogin(errorMessage(result.error));
      if (result.data) {
        ['code', 'state', 'provider'].forEach(key => url.searchParams.delete(key));
        history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
        return onSignedIn(result.data);
      }
    }
    const result = await cloud.auth.getSession();
    if (result.error) return renderLogin(errorMessage(result.error));
    if (result.data) return onSignedIn(result.data);
    renderLogin();
  }

  async function onSignedIn(session) {
    state.session = session;
    await loadSpace();
  }

  async function loadSpace() {
    app.innerHTML = '<div class="boot-screen"><div class="spinner"></div><p class="muted">正在找到你们的小馆</p></div>';
    try {
      const membership = unwrap(await cloud.database.from('space_members').select('space_id,nickname,role,created_at').eq('owner_id', state.session.user.id).order('created_at').limit(1).maybeSingle());
      if (!membership) {
        state.space = null;
        state.membership = null;
        return renderOnboarding();
      }
      state.membership = membership;
      const space = unwrap(await cloud.database.from('spaces').select('*').eq('id', membership.space_id).single());
      if (!space) throw new Error('没有找到对应空间，请重新登录后再试');
      state.space = space;
      await loadData(true);
      renderApp();
    } catch (err) {
      renderFatal(errorMessage(err));
    }
  }

  async function loadData(force = false) {
    if (!state.space) return;
    if (dataRequest) {
      await dataRequest;
      return force ? loadData(true) : undefined;
    }
    const request = (async () => {
      state.syncing = true;
      try {
        const [members, menu, orders] = await Promise.all([
          cloud.database.from('space_members').select('*').eq('space_id', state.space.id).order('created_at'),
          cloud.database.from('menu_items').select('*').eq('space_id', state.space.id).order('created_at', { ascending: false }),
          cloud.database.from('orders').select('*').eq('space_id', state.space.id).order('created_at', { ascending: false }).limit(100),
        ]);
        state.members = unwrap(members);
        state.menu = unwrap(menu);
        state.orders = unwrap(orders);
        state.syncedAt = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
      } finally {
        state.syncing = false;
      }
    })();
    dataRequest = request;
    try {
      await request;
    } finally {
      if (dataRequest === request) dataRequest = null;
    }
  }

  async function createSpace(form) {
    const data = new FormData(form);
    const spaceName = data.get('spaceName').trim();
    const nickname = data.get('nickname').trim();
    setBusy(form, true, '正在开小馆');
    let spaceId = null;
    try {
      spaceId = unwrap(await cloud.database.rpc('create_couple_space', { space_name: spaceName, member_nickname: nickname }));
      const samples = [
        ['慢炖番茄牛腩', '饭食', '软烂一点，汤汁留着拌饭。', '45 分钟', 'bowl'],
        ['冰滴乌龙', '饮品', '少冰，饭后一起慢慢喝。', '10 分钟', 'cup'],
        ['散步去买花', '约会', '不赶路，顺便挑一束本周的花。', '40 分钟', 'heart'],
        ['把阳台收拾好', '家务', '一起整理，再给绿植换个位置。', '25 分钟', 'home'],
        ['周末短途出逃', '心愿', '选一个都没去过的地方。', '一个周末', 'spark'],
        ['一张拍立得', '心愿', '不摆拍，记录今天真实的样子。', '15 分钟', 'gift'],
      ].map(([title, category, description, duration, iconName]) => ({ space_id: spaceId, title, category, description, duration, icon: iconName, owner_name: nickname }));
      unwrap(await cloud.database.from('menu_items').insert(samples).select());
      toast('小馆已开好，并放入 6 个可删除的示例');
      await loadSpace();
    } catch (err) {
      if (spaceId) {
        await loadSpace();
        toast('空间已创建；示例菜单未完整保存，可手动添加', 'error');
        return;
      }
      document.querySelector('#onboarding-error').textContent = errorMessage(err);
      setBusy(form, false);
    }
  }

  async function joinSpace(form) {
    const data = new FormData(form);
    const invite = data.get('inviteCode').trim().toUpperCase();
    const nickname = data.get('nickname').trim();
    setBusy(form, true, '正在入席');
    try {
      unwrap(await cloud.database.rpc('join_couple_space', { invite, member_nickname: nickname }));
      toast('已经入席，菜单正在同步');
      await loadSpace();
    } catch (err) {
      document.querySelector('#onboarding-error').textContent = errorMessage(err);
      setBusy(form, false);
    }
  }

  function addToCart(id) {
    const item = state.menu.find(entry => entry.id === Number(id));
    if (!item?.is_available) return toast('这一项今天暂不接单', 'error');
    if (!state.cart.has(item.id) && state.cart.size >= 6) return toast('一单最多选择 6 样', 'error');
    state.cart.set(item.id, Math.min((state.cart.get(item.id) || 0) + 1, 9));
    renderApp();
    toast(`已加入：${item.title}`);
  }

  function renderCartItems() {
    const container = document.querySelector('#cart-items');
    const entries = [...state.cart.entries()].map(([id, qty]) => ({ item: state.menu.find(entry => entry.id === id), qty })).filter(entry => entry.item);
    container.innerHTML = entries.length ? entries.map(({ item, qty }) => `<div class="cart-row">${icon(item.icon)}<div><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.category)} · ${escapeHtml(item.duration || '时间随意')}</small>${noteLink(item, 'compact')}</div><div class="quantity"><button type="button" data-cart-dec="${item.id}" aria-label="减少">−</button><span>${qty}</span><button type="button" data-cart-inc="${item.id}" aria-label="增加">+</button></div></div>`).join('') : '<p class="muted">这一单还是空的。</p>';
    document.querySelector('#order-owner').value = displayName();
  }

  function openCart() {
    if (!state.cart.size) return;
    renderCartItems();
    document.querySelector('#cart-dialog').showModal();
  }

  async function submitOrder(form) {
    const entries = [...state.cart.entries()].map(([id, qty]) => ({ item: state.menu.find(entry => entry.id === id), qty })).filter(entry => entry.item);
    if (!entries.length) return toast('请先选择至少一项', 'error');
    const data = new FormData(form);
    const timeSlot = data.get('timeSlot');
    const date = new Date();
    if (String(timeSlot).startsWith('明')) date.setDate(date.getDate() + 1);
    const scheduleDate = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const payload = {
      space_id: state.space.id,
      owner_name: displayName(),
      items: entries.map(({ item, qty }) => ({ id: item.id, title: item.title, icon: item.icon, category: item.category, note_url: safeNoteUrl(item.note_url) || null, qty })),
      schedule_date: scheduleDate,
      time_slot: timeSlot,
      note: data.get('note').trim() || null,
    };
    setBusy(form, true, '正在递出');
    try {
      const created = unwrap(await cloud.database.from('orders').insert(payload).select());
      if (!created?.length) throw new Error('订单没有保存成功，请重试');
      state.cart.clear();
      document.querySelector('#cart-dialog').close();
      form.reset();
      state.view = 'orders';
      state.orderTab = 'pending';
      await loadData(true);
      renderApp();
      toast('这一单已经递给对方');
    } catch (err) {
      toast(errorMessage(err), 'error');
      setBusy(form, false);
    }
  }

  async function createMenuItem(form) {
    const data = new FormData(form);
    let noteUrl;
    try { noteUrl = normalizeXhsUrl(data.get('noteUrl')); }
    catch (err) { toast(errorMessage(err), 'error'); form.elements.noteUrl.focus(); return; }
    const payload = {
      space_id: state.space.id,
      title: data.get('title').trim(),
      category: data.get('category'),
      description: data.get('description').trim() || null,
      duration: data.get('duration').trim() || null,
      icon: data.get('icon'),
      note_url: noteUrl,
      owner_name: displayName(),
    };
    setBusy(form, true, '正在收录');
    try {
      const created = unwrap(await cloud.database.from('menu_items').insert(payload).select());
      if (!created?.length) throw new Error('菜单没有保存成功，请重试');
      document.querySelector('#item-dialog').close();
      form.reset();
      await loadData(true);
      renderApp();
      toast('已经放进你们的菜单');
    } catch (err) {
      toast(errorMessage(err), 'error');
      setBusy(form, false);
    }
  }

  function openNoteDialog(item) {
    const dialog = document.querySelector('#note-dialog');
    const form = document.querySelector('#note-form');
    form.reset();
    form.elements.itemId.value = item.id;
    form.elements.noteUrl.value = safeNoteUrl(item.note_url);
    document.querySelector('#note-dialog-item').textContent = `${item.title} · ${item.category}`;
    dialog.showModal();
    form.elements.noteUrl.focus();
  }

  async function saveMenuNote(form) {
    const data = new FormData(form);
    let noteUrl;
    try { noteUrl = normalizeXhsUrl(data.get('noteUrl')); }
    catch (err) { toast(errorMessage(err), 'error'); form.elements.noteUrl.focus(); return; }
    setBusy(form, true, '正在保存');
    try {
      const updated = unwrap(await cloud.database.from('menu_items').update({ note_url: noteUrl }).eq('id', Number(data.get('itemId'))).select());
      if (!updated?.length) throw new Error('笔记没有保存成功，只能修改自己收录的项目');
      document.querySelector('#note-dialog').close();
      await loadData(true);
      renderApp();
      toast(noteUrl ? '笔记链接已保存' : '已移除笔记链接');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(form, false);
    }
  }

  async function updateOrder(id, action, successMessage, options = {}) {
    try {
      unwrap(await cloud.database.rpc('act_on_order', {
        target_order_id: id,
        operation: action,
        note: options.note || null,
        stars: options.stars || null,
      }));
      await loadData(true);
      renderApp();
      if (successMessage) toast(successMessage);
      return true;
    } catch (err) {
      toast(errorMessage(err), 'error');
      return false;
    }
  }

  function openResponseDialog(order, action) {
    const dialog = document.querySelector('#response-dialog');
    const form = document.querySelector('#response-form');
    form.reset();
    form.elements.orderId.value = order.id;
    form.elements.action.value = action;
    const title = document.querySelector('#response-title');
    const noteLabel = document.querySelector('#response-note-label');
    const textarea = form.elements.responseNote;
    const rating = document.querySelector('#rating-field');
    rating.classList.toggle('hidden', action !== 'rate');
    if (action === 'decline') {
      title.textContent = '婉拒这一单';
      noteLabel.firstChild.textContent = '给对方留句话';
      textarea.placeholder = '比如：今天有点累，我们换成周末好吗？';
      textarea.required = true;
    } else if (action === 'complete') {
      title.textContent = '这一单完成了';
      noteLabel.firstChild.textContent = '留一句完成小记';
      textarea.placeholder = '比如：牛腩炖得刚刚好，下次再多一点汤汁。';
      textarea.required = false;
    } else {
      title.textContent = '记下这次体验';
      noteLabel.firstChild.textContent = '写一句回忆';
      textarea.placeholder = '这一单里，有什么想留住的细节？';
      textarea.required = false;
    }
    dialog.showModal();
  }

  async function submitResponse(form) {
    const data = new FormData(form);
    const id = Number(data.get('orderId'));
    const action = data.get('action');
    const note = data.get('responseNote').trim();
    if (action === 'decline' && !note) return toast('婉拒时记得留一句话', 'error');
    const messages = {
      decline: '已经回应对方',
      complete: '这一单已经收进回忆',
      rate: '评分和小记已保存',
    };
    setBusy(form, true, '正在保存');
    const ok = await updateOrder(id, action, messages[action], {
      note,
      stars: action === 'rate' ? Number(data.get('rating')) : null,
    });
    if (ok) {
      document.querySelector('#response-dialog').close();
      form.reset();
    }
    setBusy(form, false);
  }

  function askConfirm(title, copy, callback) {
    document.querySelector('#confirm-title').textContent = title;
    document.querySelector('#confirm-copy').textContent = copy;
    confirmCallback = callback;
    document.querySelector('#confirm-dialog').showModal();
  }

  async function repeatOrder(id) {
    const previous = state.orders.find(order => order.id === Number(id));
    if (!previous) return;
    const today = new Date();
    const scheduleDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    try {
      const created = unwrap(await cloud.database.from('orders').insert({ space_id: state.space.id, owner_name: displayName(), items: previous.items, schedule_date: scheduleDate, time_slot: '今晚', note: `复刻 ${formatShortDate(previous.schedule_date)} 的那一单` }).select());
      if (!created?.length) throw new Error('没有创建成功，请重试');
      state.view = 'orders';
      state.orderTab = 'pending';
      await loadData(true);
      renderApp();
      toast('已按历史菜单生成新订单');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  function exportData() {
    const content = JSON.stringify({ exportedAt: new Date().toISOString(), space: state.space, members: state.members, menu: state.menu, orders: state.orders }, null, 2);
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `私藏点单-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('记录已导出');
  }

  async function signOut() {
    try {
      const result = await cloud.auth.signOut();
      if (result.error) throw result.error;
    } catch (err) {
      toast(errorMessage(err), 'error');
      return;
    }
    state.session = null;
    state.space = null;
    state.membership = null;
    state.members = [];
    state.menu = [];
    state.orders = [];
    state.cart.clear();
    pendingOtp = null;
    renderLogin();
  }

  document.addEventListener('submit', event => {
    event.preventDefault();
    const form = event.target;
    if (form.id === 'phone-form') submitPhoneLogin(form);
    if (form.id === 'create-space-form') createSpace(form);
    if (form.id === 'join-space-form') joinSpace(form);
    if (form.id === 'item-form') createMenuItem(form);
    if (form.id === 'note-form') saveMenuNote(form);
    if (form.id === 'order-form') submitOrder(form);
    if (form.id === 'response-form') submitResponse(form);
  });

  document.addEventListener('input', event => {
    if (event.target.id === 'phone-input') document.querySelector('#login-error').textContent = '';
    if (event.target.id === 'menu-search') {
      state.search = event.target.value;
      const cursor = event.target.selectionStart;
      renderApp();
      const search = document.querySelector('#menu-search');
      search.focus();
      search.setSelectionRange(cursor, cursor);
    }
  });

  document.addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (!button) return;
    const close = button.dataset.close;
    if (close) return document.querySelector(`#${close}`).close();
    if (button.id === 'send-code') return sendPhoneCode();
    if (button.id === 'confirm-action') {
      const callback = confirmCallback;
      confirmCallback = null;
      document.querySelector('#confirm-dialog').close();
      if (callback) await callback();
      return;
    }
    if (button.dataset.cartInc) {
      const id = Number(button.dataset.cartInc);
      state.cart.set(id, Math.min((state.cart.get(id) || 0) + 1, 9));
      return renderCartItems();
    }
    if (button.dataset.cartDec) {
      const id = Number(button.dataset.cartDec);
      const next = (state.cart.get(id) || 1) - 1;
      if (next <= 0) state.cart.delete(id); else state.cart.set(id, next);
      renderCartItems();
      if (!state.cart.size) { document.querySelector('#cart-dialog').close(); renderApp(); }
      return;
    }
    const route = button.dataset.route;
    if (route) {
      state.view = route;
      renderApp();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const action = button.dataset.action;
    if (!action) return;
    if (action === 'reload') return location.reload();
    if (action === 'wechat-login') return loginWithWechat();
    if (action === 'sign-out') return signOut();
    if (action === 'onboarding-mode') { state.onboardingMode = button.dataset.mode; return renderOnboarding(); }
    if (action === 'add-item') return document.querySelector('#item-dialog').showModal();
    if (action === 'add-cart') return addToCart(button.dataset.id);
    if (action === 'open-cart') return openCart();
    if (action === 'filter-category') { state.category = button.dataset.category; return renderApp(); }
    if (action === 'order-tab') { state.orderTab = button.dataset.tab; return renderApp(); }
    if (action === 'set-cols') {
      state.cols = Number(button.dataset.cols);
      try { localStorage.setItem('menu.cols', String(state.cols)); } catch { /* private mode */ }
      return renderApp();
    }
    if (action === 'cal-prev' || action === 'cal-next') {
      const { year, month } = monthMeta();
      const next = new Date(year, month + (action === 'cal-prev' ? -1 : 1), 1);
      state.calMonth = { y: next.getFullYear(), m: next.getMonth() };
      state.calDay = null;
      return renderApp();
    }
    if (action === 'cal-day') { state.calDay = button.dataset.date; return renderApp(); }
    if (action === 'copy-invite') {
      try { await navigator.clipboard.writeText(state.space.invite_code); toast('邀请码已复制'); }
      catch { toast(`请手动复制邀请码：${state.space.invite_code}`); }
      return;
    }
    if (action === 'refresh-invite') {
      button.disabled = true;
      try {
        unwrap(await cloud.database.rpc('refresh_invite_code', { target_space_id: state.space.id }));
        await loadSpace();
        toast('新邀请码已生成，48 小时内有效');
      } catch (err) {
        toast(errorMessage(err), 'error');
        button.disabled = false;
      }
      return;
    }
    if (action === 'export-data') return exportData();
    if (action === 'refresh') {
      try { await loadData(true); renderApp(); toast('已同步最新记录'); }
      catch (err) { toast(errorMessage(err), 'error'); }
      return;
    }
    if (action === 'toggle-item') {
      const item = state.menu.find(entry => entry.id === Number(button.dataset.id));
      if (!item) return;
      try {
        const updated = unwrap(await cloud.database.from('menu_items').update({ is_available: !item.is_available }).eq('id', item.id).select());
        if (!updated?.length) throw new Error('状态未更新，只能修改自己收录的项目');
        await loadData(true); renderApp(); toast(item.is_available ? '已设为今日售罄' : '已恢复可点');
      } catch (err) { toast(errorMessage(err), 'error'); }
      return;
    }
    if (action === 'edit-note') {
      const item = state.menu.find(entry => entry.id === Number(button.dataset.id));
      if (item) openNoteDialog(item);
      return;
    }
    if (action === 'delete-item') {
      const item = state.menu.find(entry => entry.id === Number(button.dataset.id));
      if (!item) return;
      return askConfirm('从菜单删除？', `将删除“${item.title}”。历史订单中的名称和数量不会受影响。`, async () => {
        try {
          const removed = unwrap(await cloud.database.from('menu_items').delete().eq('id', item.id).select());
          if (!removed?.length) throw new Error('没有删除，可能已被移除或当前账号无权限');
          state.cart.delete(item.id);
          await loadData(true); renderApp(); toast('已从菜单删除，历史记录仍保留');
        } catch (err) { toast(errorMessage(err), 'error'); }
      });
    }
    if (action === 'repeat-order') return repeatOrder(button.dataset.id);
    if (action === 'order-action') {
      const id = Number(button.dataset.id);
      const order = state.orders.find(entry => entry.id === id);
      if (!order) return;
      const op = button.dataset.op;
      if (op === 'accept') return updateOrder(id, 'accept', '已接下这一单');
      if (op === 'preparing') return updateOrder(id, 'preparing', '状态已更新为正在准备');
      if (op === 'decline' || op === 'complete' || op === 'rate') return openResponseDialog(order, op);
      if (op === 'cancel') return askConfirm('撤销这一单？', '仅在提交后的 5 分钟内可以撤销，撤销后订单会留在已结束列表。', () => updateOrder(id, 'cancel', '这一单已撤销'));
    }
  });

  setInterval(async () => {
    if (!state.session || !state.space || document.hidden || document.querySelector('dialog[open]') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
    try { await loadData(); renderApp(); } catch { /* Keep the current view and retry on the next interval. */ }
  }, 20000);

  async function init() {
    const startedAt = performance.now();
    window.setTimeout(releaseSplash, 4200);
    hydrateIcons();
    if (!publicConfig.endpoint || !publicConfig.publishableKey) {
      renderFatal('还没有配置云环境。把 config.example.js 复制为 config.js，填入你自己的 endpoint 与 publishableKey。');
      releaseSplash();
      return;
    }
    if (!window.WorkBuddyCloud) {
      renderFatal('云端组件没有加载成功，请检查网络后重试');
      releaseSplash();
      return;
    }
    cloud = WorkBuddyCloud.createWorkBuddyCloud({
      endpoint: publicConfig.endpoint,
      oauthRelayBaseUrl: publicConfig.oauthRelayBaseUrl,
      publishableKey: publicConfig.publishableKey,
    });
    try { await restoreAuth(); }
    catch (err) { renderLogin(errorMessage(err)); }
    window.setTimeout(releaseSplash, Math.max(0, 1000 - (performance.now() - startedAt)));
  }

  init();
})();
