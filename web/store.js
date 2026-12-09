(() => {
  'use strict';
  if (window.Sec) return;

  const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const PRIORITY_WEIGHT = { high: 0, medium: 1, low: 2 };
  const PRIORITY_LABELS = { high: '紧急', medium: '重要', low: '日常' };
  const THEME_ORDER = ['light', 'dark', 'warm'];
  const PRESET_TAGS = ['工作', '生活', '学习', '其他'];

  const CATEGORY_ICONS = {
    '工作': `<svg class="icon-xs cat-work" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="14" rx="2.5"></rect><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"></path></svg>`,
    '生活': `<svg class="icon-xs cat-life" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M17 8h1a4 4 0 1 1 0 8h-1"></path><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"></path></svg>`,
    '学习': `<svg class="icon-xs cat-study" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg>`,
    '其他': `<svg class="icon-xs cat-other" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"></path></svg>`,
  };

  const THEME_ICONS = {
    light: `<circle cx="12" cy="12" r="4"></circle><path d="M12 2v2"></path><path d="M12 20v2"></path><path d="m4.93 4.93 1.41 1.41"></path><path d="m17.66 17.66 1.41 1.41"></path><path d="M2 12h2"></path><path d="M20 12h2"></path>`,
    dark: `<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>`,
    warm: `<path d="M17 8h1a4 4 0 1 1 0 8h-1"></path><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"></path><line x1="6" y1="2" x2="6" y2="4"></line><line x1="10" y1="2" x2="10" y2="4"></line>`,
  };

  const pad2 = (n) => String(n).padStart(2, '0');
  const formatDateKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const parseDateKey = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const shiftDateKey = (base, days) => { const d = parseDateKey(base); d.setDate(d.getDate() + days); return formatDateKey(d); };
  const toMin = (hhmm) => { const p = String(hhmm || '00:00').split(':').map(Number); return (p[0] || 0) * 60 + (p[1] || 0); };
  const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toUiPriority = (p) => (p === 'urgent' ? 'high' : (p === 'important' ? 'medium' : 'low'));
  const toBackendPriority = (p) => (p === 'high' ? 'urgent' : (p === 'medium' ? 'important' : 'normal'));
  const ipc = (msg) => { if (window.ipc && window.ipc.postMessage) window.ipc.postMessage(msg); };
  const sendJson = (obj) => ipc(JSON.stringify(obj));

  function formatDelta(mins) {
    if (mins <= 0) return '即将开始';
    if (mins < 60) return `${mins} 分钟后`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m === 0 ? `${h} 小时后` : `${h} 小时 ${m} 分后`;
  }

  function getGreeting(hour) {
    if (hour < 6) return '夜深专注中';
    if (hour < 11) return '早上好';
    if (hour < 14) return '中午好';
    if (hour < 18) return '下午好';
    return '晚上好';
  }

  function iconForTag(tag) {
    if (CATEGORY_ICONS[tag]) return CATEGORY_ICONS[tag];
    if (/学习|成长|面试/.test(tag)) return CATEGORY_ICONS['学习'];
    if (/生活|休闲|娱乐/.test(tag)) return CATEGORY_ICONS['生活'];
    return CATEGORY_ICONS['工作'];
  }

  const nowInit = new Date();
  const todayInit = formatDateKey(nowInit);

  const state = {
    bootAppliedView: false,
    today: todayInit,
    tomorrow: shiftDateKey(todayInit, 1),
    after: shiftDateKey(todayInit, 2),
    selectedDate: todayInit,
    viewYear: nowInit.getFullYear(),
    viewMonth: nowInit.getMonth() + 1,
    allItems: [],
    config: {
      theme: 'dark', defaultView: 'remember', lastView: 'timeline',
      voiceAlert: true, voiceStyle: 'xiaohe',
      workStart: '08:30', workEnd: '18:00', lunchStart: '12:00', lunchEnd: '14:00',
    },
    viewMode: 'timeline',
    savedViewBeforeFilter: null,
    timelineComposerOpen: false,
    editingTaskId: null,
    editingPriority: 'important',
    smartFilter: 'all',
    categoryFilter: 'all',
    completedCollapsed: false,
    composerPriority: 'medium',
    composerTag: '游艺机项目',
    pinned: false,
    immersive: false,
    immPureMode: false,
    immIdleTimer: null,
    activeAlert: null,
    alertQueue: [],
  };

  const $ = (id) => document.getElementById(id);
  const ids = [
    'syncStatusWrap', 'syncDot', 'syncStatusText', 'overdueNavRow', 'smartViewList', 'categoryList',
    'calendarMonthLabel', 'calendarGrid', 'calTodayBtn', 'calPrevBtn', 'calNextBtn',
    'clockHM', 'clockSec', 'clockDateLine', 'clockGreeting', 'heroNextPill', 'statsTitle', 'statsPercent', 'statsDetail', 'statsBarFill',
    'alertStrip', 'alertBadge', 'alertTitle', 'alertMeta', 'alertPrimaryBtn', 'alertSnoozeBtn', 'alertDoneBtn', 'alertCloseBtn',
    'pinWindowBtn', 'enterFullscreenBtn', 'openSettingsBtn', 'hideWindowBtn',
    'workspaceBody', 'selectedDateTitle', 'selectedWeekday', 'relativeBadge', 'activeFilterChip',
    'moveAllOverdueBtn', 'toggleComposerBtn', 'taskComposer', 'taskTitleInput',
    'priorityTriggerBtn', 'priorityTriggerLabel', 'priorityMenu', 'tagTriggerBtn', 'tagTriggerIcon', 'tagTriggerLabel', 'tagMenu',
    'taskTimeInput', 'taskEndTimeInput', 'taskScrollArea', 'taskGroups', 'emptyState', 'emptyTitle', 'emptyDesc',
    'timelineSection', 'timelineCanvas',
    'immersiveShell', 'immTopbar', 'immPureToggleBtn', 'immPureToggleLabel', 'immThemeCycleBtn', 'immThemeIcon', 'exitFullscreenBtn',
    'immStage', 'immGreeting', 'immDateLine', 'immHour', 'immMinute', 'immSecond',
    'immWorkStartLbl', 'immWorkEndLbl', 'immWorkdayState', 'immWorkdayFill', 'immWorkdayDot',
    'immPureNextLine', 'immRadarCol', 'immNowCount', 'immNowList', 'immNextCountdown', 'immNextBody',
    'immSummaryNums', 'immSummaryFill', 'immMissedHint',
    'immAlertDock', 'immAlertBadge', 'immAlertTitle', 'immAlertMeta', 'immAlertPrimaryBtn', 'immAlertSnoozeBtn', 'immAlertDoneBtn', 'immAlertCloseBtn',
    'settingsModal', 'closeSettingsBtn', 'doneSettingsBtn', 'quitAppBtn',
    'settingDefaultView', 'settingTheme', 'settingVoiceSwitch', 'settingVoiceStyle', 'testAlertBtn',
    'settingWorkStart', 'settingWorkEnd', 'settingLunchStart', 'settingLunchEnd',
    'editTaskModal', 'editTaskForm', 'closeEditModalBtn', 'cancelEditTaskBtn', 'deleteEditTaskBtn',
    'editTitle', 'editDate', 'editStart', 'editEnd', 'editProject', 'editProjectList', 'editPriorityGroup', 'editNote', 'editTaskModalTitle',
    'editDateChips', 'editTimeChips',
    'shortcutsModal', 'closeShortcutsBtn', 'resizeHandle', 'toastContainer',
  ];
  const el = { viewModeBtns: document.querySelectorAll('.view-mode-btn') };
  ids.forEach((id) => { el[id] = $(id); });

  const itemsForDate = (dateStr) => state.allItems.filter((i) => i.date === dateStr);
  const overdueItems = () => state.allItems
    .filter((i) => i.date < state.today && i.status !== 'done')
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  const isMissedToday = (item) => {
    if (item.date !== state.today || item.status !== 'pending') return false;
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    return toMin(item.end) < nowMin;
  };

  function getRelativeLabel(dateStr) {
    const diff = Math.round((parseDateKey(dateStr) - parseDateKey(state.today)) / 86400000);
    return diff === 0 ? '今天' : (diff === 1 ? '明天' : (diff === 2 ? '后天' : (diff === -1 ? '昨天' : '')));
  }

  function getAllProjectTags() {
    const out = [];
    for (const item of state.allItems) {
      const p = (item.project || '').trim();
      if (p && !out.includes(p)) out.push(p);
    }
    for (const preset of PRESET_TAGS) if (!out.includes(preset)) out.push(preset);
    return out;
  }

  function showToast(msg, opts = {}) {
    const isError = typeof opts === 'boolean' ? opts : Boolean(opts.isError);
    const allowUndo = typeof opts === 'object' && Boolean(opts.undo);
    const node = document.createElement('div');
    node.className = `toast${isError ? ' toast-error' : ''}`;
    const span = document.createElement('span');
    span.textContent = msg;
    node.appendChild(span);
    if (allowUndo) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-undo-btn';
      btn.textContent = '撤销';
      btn.addEventListener('click', () => { ipc('undo'); node.remove(); showToast('已撤销上一步操作'); });
      node.appendChild(btn);
    }
    el.toastContainer.appendChild(node);
    setTimeout(() => {
      node.style.opacity = '0';
      node.style.transform = 'translateY(6px)';
      node.style.transition = 'all 0.2s ease';
      setTimeout(() => node.remove(), 220);
    }, allowUndo ? 3600 : 2200);
  }

  window.Sec = {
    WEEKDAYS, PRIORITY_WEIGHT, PRIORITY_LABELS, THEME_ORDER, THEME_ICONS,
    pad2, formatDateKey, parseDateKey, shiftDateKey, toMin, esc, formatDelta, getGreeting,
    toUiPriority, toBackendPriority, ipc, sendJson, iconForTag,
    state, el, itemsForDate, overdueItems, isMissedToday, getRelativeLabel, getAllProjectTags, showToast,
  };
})();
