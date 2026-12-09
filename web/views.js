(() => {
  'use strict';
  const S = window.Sec;
  if (!S || S.viewsReady) return;
  S.viewsReady = true;

  const { state, el, WEEKDAYS, PRIORITY_WEIGHT, PRIORITY_LABELS, pad2, parseDateKey, toMin, esc,
    toUiPriority, ipc, sendJson, iconForTag, itemsForDate, overdueItems, isMissedToday,
    getRelativeLabel, getAllProjectTags, showToast } = S;

  function syncComposerVisibility() {
    const isTl = state.viewMode === 'timeline';
    const isOverdue = state.smartFilter === 'overdue';
    el.taskComposer.classList.toggle('hidden', isTl || isOverdue);
    el.toggleComposerBtn.classList.toggle('hidden', !isTl);
    el.moveAllOverdueBtn.classList.toggle('hidden', !isOverdue || overdueItems().length === 0);
  }

  function syncComposerControls() {
    el.priorityTriggerBtn.className = `tool-pill priority-btn priority-${state.composerPriority}`;
    el.priorityTriggerLabel.textContent = PRIORITY_LABELS[state.composerPriority] || '重要';
    el.priorityMenu.querySelectorAll('.popover-opt').forEach((o) => {
      o.classList.toggle('active', o.dataset.priority === state.composerPriority);
    });
    el.tagTriggerIcon.innerHTML = iconForTag(state.composerTag);
    el.tagTriggerLabel.textContent = state.composerTag;
  }

  function renderSidebarCategories() {
    const dayItems = itemsForDate(state.selectedDate);
    const tags = getAllProjectTags();
    let navHtml = `<li><button type="button" class="nav-item${state.categoryFilter === 'all' ? ' active' : ''}" data-category="all">
      <span class="nav-item-left"><svg class="icon nav-icon cat-all" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"></rect><rect x="14" y="3" width="7" height="7" rx="1.5"></rect><rect x="14" y="14" width="7" height="7" rx="1.5"></rect><rect x="3" y="14" width="7" height="7" rx="1.5"></rect></svg><span class="nav-label">全部项目</span></span>
      <span class="nav-count tabular-nums">${dayItems.length || ''}</span></button></li>`;

    let menuHtml = '';
    for (const tag of tags) {
      const cnt = dayItems.filter((i) => (i.project || '其他') === tag).length;
      if (cnt > 0 || state.categoryFilter === tag) {
        navHtml += `<li><button type="button" class="nav-item${state.categoryFilter === tag ? ' active' : ''}" data-category="${esc(tag)}">
          <span class="nav-item-left">${iconForTag(tag)}<span class="nav-label">${esc(tag)}</span></span>
          <span class="nav-count tabular-nums">${cnt || ''}</span></button></li>`;
      }
      menuHtml += `<button type="button" class="popover-opt${state.composerTag === tag ? ' active' : ''}" data-tag="${esc(tag)}" role="menuitem">${iconForTag(tag)}<span>${esc(tag)}</span></button>`;
    }
    el.categoryList.innerHTML = navHtml;
    el.tagMenu.innerHTML = menuHtml;
    syncComposerControls();
  }

  function renderSidebarSmartNav() {
    const dayItems = itemsForDate(state.selectedDate);
    const overCnt = overdueItems().length;
    el.overdueNavRow.classList.toggle('hidden', overCnt === 0);
    if (overCnt === 0 && state.smartFilter === 'overdue') state.smartFilter = 'all';

    const counts = {
      overdue: overCnt,
      today: itemsForDate(state.today).filter((t) => t.status !== 'done').length,
      tomorrow: itemsForDate(state.tomorrow).filter((t) => t.status !== 'done').length,
      after: itemsForDate(state.after).filter((t) => t.status !== 'done').length,
      active: dayItems.filter((t) => t.status === 'active').length,
      high: dayItems.filter((t) => t.priority === 'urgent' && t.status !== 'done').length,
      done: dayItems.filter((t) => t.status === 'done').length,
    };
    Object.entries(counts).forEach(([k, v]) => {
      const badge = el.smartViewList.querySelector(`[data-smart-count="${k}"]`);
      if (badge) badge.textContent = v > 0 ? String(v) : '';
    });
    el.smartViewList.querySelectorAll('.nav-item').forEach((btn) => {
      const k = btn.dataset.smart;
      const active = state.smartFilter === 'all'
        ? ((k === 'today' && state.selectedDate === state.today)
          || (k === 'tomorrow' && state.selectedDate === state.tomorrow)
          || (k === 'after' && state.selectedDate === state.after))
        : (k === state.smartFilter);
      btn.classList.toggle('active', active);
    });
  }

  function renderCalendar() {
    const { viewYear, viewMonth } = state;
    el.calendarMonthLabel.textContent = `${viewYear}年 ${viewMonth}月`;
    const startOffset = (new Date(viewYear, viewMonth - 1, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();
    const prevMonthDays = new Date(viewYear, viewMonth - 1, 0).getDate();
    const totalCells = startOffset + daysInMonth > 35 ? 42 : 35;

    const frag = document.createDocumentFragment();
    for (let i = 0; i < totalCells; i++) {
      let cy = viewYear, cm = viewMonth, dayNum = i - startOffset + 1, isOther = false;
      if (dayNum <= 0) {
        isOther = true; dayNum += prevMonthDays; cm -= 1;
        if (cm === 0) { cm = 12; cy -= 1; }
      } else if (dayNum > daysInMonth) {
        isOther = true; dayNum -= daysInMonth; cm += 1;
        if (cm === 13) { cm = 1; cy += 1; }
      }
      const dateKey = `${cy}-${pad2(cm)}-${pad2(dayNum)}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cal-day${isOther ? ' other-month' : ''}${dateKey === state.today ? ' is-today' : ''}${dateKey === state.selectedDate ? ' is-selected' : ''}`;
      btn.dataset.date = dateKey;
      btn.textContent = String(dayNum);

      const dItems = itemsForDate(dateKey);
      if (dItems.length > 0) {
        const done = dItems.filter((t) => t.status === 'done').length;
        const hasUrgent = dItems.some((t) => t.status !== 'done' && t.priority === 'urgent');
        const dot = document.createElement('span');
        dot.className = `cal-dot ${done >= dItems.length ? 'dot-done' : (hasUrgent ? 'dot-high' : 'dot-normal')}`;
        btn.appendChild(dot);
      }
      frag.appendChild(btn);
    }
    el.calendarGrid.innerHTML = '';
    el.calendarGrid.appendChild(frag);
  }

  function renderHeaderAndStats() {
    const d = parseDateKey(state.selectedDate);
    const rel = getRelativeLabel(state.selectedDate);
    const isOverdue = state.smartFilter === 'overdue';
    el.selectedDateTitle.textContent = isOverdue ? '逾期未完' : `${d.getMonth() + 1}月${d.getDate()}日`;
    el.selectedWeekday.textContent = isOverdue ? '跨天遗留待处理' : WEEKDAYS[d.getDay()];
    el.relativeBadge.textContent = isOverdue ? `${overdueItems().length} 项` : rel;
    el.relativeBadge.classList.toggle('hidden', !isOverdue && !rel);

    const chips = [];
    if (state.smartFilter === 'active') chips.push('正在进行');
    if (state.smartFilter === 'high') chips.push('紧急重要');
    if (state.smartFilter === 'done') chips.push('已完成');
    if (state.categoryFilter !== 'all') chips.push(state.categoryFilter);
    el.activeFilterChip.textContent = chips.join(' · ');
    el.activeFilterChip.classList.toggle('hidden', chips.length === 0);
    syncComposerVisibility();

    const dayItems = itemsForDate(state.selectedDate);
    const total = dayItems.length;
    const done = dayItems.filter((t) => t.status === 'done').length;
    const activeCnt = dayItems.filter((t) => t.status === 'active').length;
    const pct = total === 0 ? 0 : Math.round((done / total) * 100);

    el.statsTitle.textContent = state.selectedDate === state.today ? '今日完成度' : '当日完成度';
    el.statsPercent.textContent = `${pct}%`;
    el.statsDetail.textContent = activeCnt > 0 ? `${done}/${total} · ${activeCnt} 进行中` : `${done} / ${total} 项`;
    el.statsBarFill.style.width = `${pct}%`;
    el.statsBarFill.classList.toggle('all-done', total > 0 && done === total);

    // 顶栏下一节点轻提示胶囊
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    const nextToday = itemsForDate(state.today)
      .filter((i) => i.status === 'pending' && toMin(i.end) >= nowMin)
      .sort((a, b) => a.start.localeCompare(b.start))[0];
    if (el.heroNextPill) {
      if (nextToday) {
        const diff = toMin(nextToday.start) - nowMin;
        const when = diff > 0 ? S.formatDelta(diff) : '已到点';
        el.heroNextPill.dataset.taskId = nextToday.id;
        el.heroNextPill.innerHTML = `<span class="hero-next-tag tabular-nums">${esc(when)}</span><span class="tabular-nums">${esc(nextToday.start)}</span><span class="hero-next-title">${esc(nextToday.title)}</span>`;
        el.heroNextPill.classList.remove('hidden');
      } else {
        delete el.heroNextPill.dataset.taskId;
        el.heroNextPill.classList.add('hidden');
      }
    }
  }

  function createTaskElement(item) {
    const isDone = item.status === 'done';
    const isActive = item.status === 'active';
    const missed = isMissedToday(item);
    const row = document.createElement('div');
    row.className = `task-item priority-${toUiPriority(item.priority)}${isDone ? ' is-done' : ''}${isActive ? ' is-active-task' : ''}${missed ? ' is-missed-task' : ''}`;

    const checkBtn = document.createElement('button');
    checkBtn.type = 'button';
    checkBtn.className = 'task-check';
    checkBtn.title = isDone ? '恢复为待办' : '标记完成';
    checkBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
    checkBtn.addEventListener('click', () => {
      ipc(isDone ? `pending:${item.id}` : `complete:${item.id}`);
      showToast(isDone ? '已恢复为待办' : '已标记完成', { undo: true });
    });

    const body = document.createElement('div');
    body.className = 'task-body';
    const titleCol = document.createElement('div');
    titleCol.className = 'task-title-col';
    titleCol.innerHTML = `<div class="task-title">${esc(item.title)}</div>${item.note ? `<div class="task-note-sub">${esc(item.note)}</div>` : ''}`;
    row.addEventListener('dblclick', (e) => { if (!e.target.closest('button') && S.openEditTaskModal) S.openEditTaskModal(item.id); });

    const meta = document.createElement('div');
    meta.className = 'task-meta';
    if (isActive && state.selectedDate === state.today) {
      const rem = toMin(item.end) - (new Date().getHours() * 60 + new Date().getMinutes());
      meta.innerHTML += `<span class="meta-pill meta-active-live tabular-nums">${rem > 0 ? `进行中 · 剩 ${rem}m` : '进行中 · 自动顺延'}</span>`;
    } else if (missed) {
      meta.innerHTML += `<span class="meta-pill meta-missed">待确认</span>`;
    }
    if (item.project) meta.innerHTML += `<span class="meta-pill">${iconForTag(item.project)}<span>${esc(item.project)}</span></span>`;
    if (state.smartFilter === 'overdue' && item.date < state.today) {
      meta.innerHTML += `<span class="meta-pill meta-overdue-date tabular-nums">${esc(item.date.slice(5))}</span>`;
    }
    if (item.start) {
      meta.innerHTML += `<span class="meta-pill meta-time tabular-nums">${esc(item.end ? `${item.start} - ${item.end}` : item.start)}</span>`;
    }
    body.append(titleCol, meta);

    const actions = document.createElement('div');
    actions.className = 'task-actions';
    if (state.smartFilter === 'overdue' && !isDone) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'row-quick-btn'; b.textContent = '移到今天';
      b.addEventListener('click', () => { sendJson({ op: 'patch', id: item.id, date: state.today, status: 'pending' }); showToast(`已移到今天`, { undo: true }); });
      actions.appendChild(b);
    } else if (!isDone) {
      const run = document.createElement('button');
      run.type = 'button'; run.className = `row-quick-btn${isActive ? ' is-running' : ''}`; run.textContent = isActive ? '暂停' : '执行';
      run.addEventListener('click', () => ipc(isActive ? `pending:${item.id}` : `start:${item.id}`));
      const snz = document.createElement('button');
      snz.type = 'button'; snz.className = 'row-quick-btn'; snz.textContent = '+10m';
      snz.addEventListener('click', () => { ipc(`snooze:${item.id}:10`); showToast('已顺延 10 分钟', { undo: true }); });
      actions.append(run, snz);
    }

    const editBtn = document.createElement('button');
    editBtn.type = 'button'; editBtn.className = 'task-action-btn'; editBtn.title = '编辑详情';
    editBtn.innerHTML = `<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>`;
    editBtn.addEventListener('click', () => S.openEditTaskModal && S.openEditTaskModal(item.id));
    actions.appendChild(editBtn);

    row.append(checkBtn, body, actions);
    return row;
  }

  function renderMainContent() {
    if (state.viewMode === 'timeline') {
      const dayItems = itemsForDate(state.selectedDate).filter((i) => state.categoryFilter === 'all' || (i.project || '其他') === state.categoryFilter);
      if (window.SecretaryTimeline) window.SecretaryTimeline.render(el.timelineCanvas, dayItems, state.selectedDate, state.today, state.config);
      return;
    }

    const source = state.smartFilter === 'overdue' ? overdueItems() : itemsForDate(state.selectedDate);
    const visible = source.filter((item) => {
      if (state.smartFilter === 'active' && item.status !== 'active') return false;
      if (state.smartFilter === 'high' && item.priority !== 'urgent') return false;
      if (state.smartFilter === 'done' && item.status !== 'done') return false;
      return state.categoryFilter === 'all' || (item.project || '其他') === state.categoryFilter;
    }).sort((a, b) => {
      if ((a.status === 'done') !== (b.status === 'done')) return a.status === 'done' ? 1 : -1;
      if ((a.status === 'active') !== (b.status === 'active')) return a.status === 'active' ? -1 : 1;
      return a.start !== b.start ? a.start.localeCompare(b.start)
        : (PRIORITY_WEIGHT[toUiPriority(a.priority)] ?? 1) - (PRIORITY_WEIGHT[toUiPriority(b.priority)] ?? 1);
    });

    el.taskGroups.innerHTML = '';
    if (visible.length === 0) {
      el.emptyState.classList.remove('hidden');
      const hasAny = itemsForDate(state.selectedDate).length > 0;
      el.emptyTitle.textContent = hasAny ? '当前筛选下暂无任务' : (state.selectedDate === state.today ? '今天还没有安排任务' : '这一天还没有安排任务');
      el.emptyDesc.textContent = hasAny ? '可切换左侧其他视图或选择「全部项目」查看完整日程' : '在上方输入框写下计划回车创建，或直接告诉私人秘书帮你排期';
      return;
    }
    el.emptyState.classList.add('hidden');

    const frag = document.createDocumentFragment();
    const addSec = (label, arr) => {
      if (!arr.length) return;
      const sec = document.createElement('div');
      sec.className = 'task-group';
      sec.innerHTML = `<div class="group-header"><div class="group-title-static"><span>${label}</span><span class="group-count-pill tabular-nums">${arr.length}</span></div></div>`;
      const list = document.createElement('div'); list.className = 'group-list';
      arr.forEach((t) => list.appendChild(createTaskElement(t)));
      sec.appendChild(list); frag.appendChild(sec);
    };
    addSec('正在进行', visible.filter((t) => t.status === 'active'));
    addSec('待完成', visible.filter((t) => t.status === 'pending'));

    const doneList = visible.filter((t) => t.status === 'done');
    if (doneList.length > 0) {
      const sec = document.createElement('div'); sec.className = 'task-group';
      const collapsed = state.smartFilter === 'done' ? false : state.completedCollapsed;
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = `group-toggle-btn${collapsed ? ' is-collapsed' : ''}`;
      btn.innerHTML = `<svg class="icon-xs group-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg><span>已完成</span><span class="group-count-pill tabular-nums">${doneList.length}</span>`;
      btn.addEventListener('click', () => { state.completedCollapsed = !state.completedCollapsed; renderMainContent(); });
      const head = document.createElement('div'); head.className = 'group-header'; head.appendChild(btn);
      const list = document.createElement('div'); list.className = `group-list${collapsed ? ' hidden' : ''}`;
      doneList.forEach((t) => list.appendChild(createTaskElement(t)));
      sec.append(head, list); frag.appendChild(sec);
    }
    el.taskGroups.appendChild(frag);
  }

  S.syncComposerVisibility = syncComposerVisibility;
  S.syncComposerControls = syncComposerControls;
  S.renderAll = function () {
    renderHeaderAndStats();
    renderSidebarSmartNav();
    renderSidebarCategories();
    renderCalendar();
    renderMainContent();
    if (state.immersive && S.renderImmersiveRadar) S.renderImmersiveRadar();
  };
  S.renderMainContent = renderMainContent;
  S.renderCalendar = renderCalendar;
})();
