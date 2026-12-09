(() => {
  'use strict';
  if (window.__SEC_APP_BOOTED__) return;
  window.__SEC_APP_BOOTED__ = true;

  const S = window.Sec;
  const { state, el, THEME_ORDER, THEME_ICONS, pad2, parseDateKey, shiftDateKey, toMin, esc,
    toBackendPriority, ipc, sendJson, overdueItems, getAllProjectTags, showToast } = S;

  function syncSettingsModalUI() {
    el.settingDefaultView.querySelectorAll('.seg-opt').forEach((b) => b.classList.toggle('active', b.dataset.val === state.config.defaultView));
    el.settingTheme.querySelectorAll('.seg-opt').forEach((b) => b.classList.toggle('active', b.dataset.val === state.config.theme));
    el.settingVoiceSwitch.classList.toggle('is-on', Boolean(state.config.voiceAlert));
    el.settingVoiceSwitch.setAttribute('aria-checked', String(Boolean(state.config.voiceAlert)));
    el.settingVoiceStyle.querySelectorAll('.seg-opt').forEach((b) => b.classList.toggle('active', b.dataset.val === (state.config.voiceStyle || 'xiaohe')));
    el.settingWorkStart.value = state.config.workStart || '08:30';
    el.settingWorkEnd.value = state.config.workEnd || '18:00';
    el.settingLunchStart.value = state.config.lunchStart || '12:00';
    el.settingLunchEnd.value = state.config.lunchEnd || '14:00';
  }

  function applyTheme(theme, persist = false) {
    const valid = THEME_ORDER.includes(theme) ? theme : 'dark';
    state.config.theme = valid;
    document.documentElement.setAttribute('data-theme', valid);
    if (el.immThemeIcon) el.immThemeIcon.innerHTML = THEME_ICONS[valid];
    syncSettingsModalUI();
    if (persist) sendJson({ op: 'settings', theme: valid });
  }

  function setViewMode(mode, persist = false) {
    const valid = mode === 'timeline' ? 'timeline' : 'list';
    state.viewMode = valid;
    el.viewModeBtns.forEach((b) => b.classList.toggle('active', b.dataset.viewMode === valid));
    const isTl = valid === 'timeline';
    el.taskScrollArea.classList.toggle('hidden', isTl);
    el.timelineSection.classList.toggle('hidden', !isTl);
    el.workspaceBody.classList.toggle('is-timeline-mode', isTl);
    S.syncComposerVisibility();
    S.renderMainContent();
    if (persist) {
      state.config.lastView = valid;
      sendJson({ op: 'settings', lastView: valid });
    }
  }

  function openEditTaskModal(id, presetStart = '', presetEnd = '') {
    const isNew = !id;
    const item = isNew ? null : state.allItems.find((i) => i.id === id);
    if (!isNew && !item) return;
    state.editingTaskId = isNew ? null : item.id;
    state.editingPriority = isNew ? 'important' : (item.priority || 'normal');
    el.editTaskModalTitle.textContent = isNew ? '新建日程任务' : '编辑任务详情';
    el.deleteEditTaskBtn.classList.toggle('hidden', isNew);
    el.editTitle.value = isNew ? '' : (item.title || '');
    el.editDate.value = isNew ? state.selectedDate : (item.date || state.selectedDate);
    el.editStart.value = isNew ? (presetStart || '09:00') : (item.start || '09:00');
    el.editEnd.value = isNew ? (presetEnd || '09:30') : (item.end || '09:30');
    el.editProject.value = isNew ? (state.categoryFilter !== 'all' ? state.categoryFilter : (state.composerTag || '工作')) : (item.project || '');
    el.editNote.value = isNew ? '' : (item.note || '');
    el.editProjectList.innerHTML = getAllProjectTags().map((t) => `<option value="${esc(t)}"></option>`).join('');
    el.editPriorityGroup.querySelectorAll('.seg-opt').forEach((b) => b.classList.toggle('active', b.dataset.val === state.editingPriority));
    el.editTaskModal.classList.remove('hidden');
    el.editTitle.focus();
  }
  S.openEditTaskModal = openEditTaskModal;

  const closeEditTaskModal = () => { state.editingTaskId = null; el.editTaskModal.classList.add('hidden'); };
  const closeSettings = () => el.settingsModal.classList.add('hidden');

  function selectDate(dateStr) {
    const d = parseDateKey(dateStr);
    state.selectedDate = dateStr;
    state.viewYear = d.getFullYear();
    state.viewMonth = d.getMonth() + 1;
    S.renderAll();
  }

  function shiftMonth(delta) {
    let m = state.viewMonth + delta, y = state.viewYear;
    if (m < 1) { m = 12; y -= 1; } else if (m > 12) { m = 1; y += 1; }
    state.viewYear = y; state.viewMonth = m;
    S.renderCalendar();
  }

  // Rust 后端全局入口
  window.__setSyncState = (info) => {
    if (!info || !el.syncDot || !el.syncStatusText) return;
    el.syncDot.classList.toggle('is-warn', !info.ok);
    el.syncStatusText.textContent = info.ok ? `知行已同步 · ${info.lastSync || ''}` : '知行目录未连接';
  };

  window.__setSchedule = (data) => {
    if (!data) return;
    state.allItems = Array.isArray(data.items) ? data.items : [];
    state.config = {
      theme: data.theme || 'dark', defaultView: data.defaultView || 'remember',
      lastView: data.lastView || 'timeline', voiceAlert: data.voiceAlert !== false,
      voiceStyle: data.voiceStyle || 'xiaohe', workStart: data.workStart || '08:30',
      workEnd: data.workEnd || '18:00', lunchStart: data.lunchStart || '12:00', lunchEnd: data.lunchEnd || '14:00',
    };
    applyTheme(state.config.theme, false);
    if (!state.bootAppliedView) {
      state.bootAppliedView = true;
      setViewMode(state.config.defaultView === 'remember' ? (state.config.lastView || 'timeline') : state.config.defaultView, false);
    }
    if (state.activeAlert && state.activeAlert.item.id !== '__test__') {
      const latest = state.allItems.find((i) => i.id === state.activeAlert.item.id);
      if (!latest || latest.status === 'done' || (!state.activeAlert.isEnd && latest.status === 'active')) S.dismissAlert();
    }
    syncSettingsModalUI();
    S.renderAll();
  };

  window.__triggerAlert = (item, isEnd) => {
    if (!item) return;
    if (state.activeAlert && state.activeAlert.item.id !== item.id) {
      state.alertQueue.push({ item, isEnd: Boolean(isEnd) });
      return;
    }
    S.presentAlert(item, isEnd);
  };

  function bindEvents() {
    if (window.SecretaryTimeline) {
      window.SecretaryTimeline.bindHoverAndClicks(
        el.timelineCanvas,
        (cmd) => {
          ipc(cmd);
          if (cmd.startsWith('complete:')) showToast('已标记完成', { undo: true });
          else if (cmd.startsWith('snooze:')) showToast('已顺延 10 分钟', { undo: true });
        },
        (id) => openEditTaskModal(id),
        (startStr, endStr) => openEditTaskModal(null, startStr, endStr),
        (id, start, end) => {
          sendJson({ op: 'patch', id, start, end });
          showToast(`已调整时间 ${start}–${end}`, { undo: true });
        }
      );
    }

    el.toggleComposerBtn.addEventListener('click', () => {
      const now = new Date();
      const sMin = Math.round((now.getHours() * 60 + now.getMinutes()) / 15) * 15;
      const eMin = Math.min(23 * 60 + 59, sMin + 30);
      openEditTaskModal(null, `${pad2(Math.floor(sMin / 60))}:${pad2(sMin % 60)}`, `${pad2(Math.floor(eMin / 60))}:${pad2(eMin % 60)}`);
    });

    el.moveAllOverdueBtn.addEventListener('click', () => {
      const list = overdueItems();
      list.forEach((it) => sendJson({ op: 'patch', id: it.id, date: state.today, status: 'pending' }));
      state.smartFilter = 'all';
      selectDate(state.today);
      showToast(`已将 ${list.length} 项逾期任务移到今天`, { undo: true });
    });

    // 窗口与视图控制
    window.addEventListener('resize', () => { if (state.viewMode === 'timeline') S.renderMainContent(); });
    document.querySelectorAll('[data-drag-zone="true"]').forEach((zone) => {
      zone.addEventListener('mousedown', (e) => {
        if (e.button === 0 && !e.target.closest('button, input, label, a, .popover-menu, .alert-strip')) ipc('drag');
      });
    });
    el.pinWindowBtn.addEventListener('click', () => {
      state.pinned = !state.pinned;
      el.pinWindowBtn.classList.toggle('is-pinned', state.pinned);
      ipc(state.pinned ? 'pin:1' : 'pin:0');
      showToast(state.pinned ? '已置顶窗口（保持在最前）' : '已取消窗口置顶');
    });
    el.heroNextPill.addEventListener('click', () => {
      const tid = el.heroNextPill.dataset.taskId;
      if (tid) openEditTaskModal(tid);
    });
    el.hideWindowBtn.addEventListener('click', () => ipc('hide'));
    if (el.resizeHandle) {
      let drag = null;
      let rafId = 0;
      el.resizeHandle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || state.immersive) return;
        e.preventDefault();
        el.resizeHandle.setPointerCapture(e.pointerId);
        const sw = window.innerWidth;
        const sh = window.innerHeight;
        drag = { sx: e.screenX, sy: e.screenY, sw, sh, ratio: sw / Math.max(1, sh) };
      });
      el.resizeHandle.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const dx = e.screenX - drag.sx;
        const dy = e.screenY - drag.sy;
        const maxW = Math.min(2400, Math.round(screen.availWidth * 0.96));
        const maxH = Math.min(1600, Math.round(screen.availHeight * 0.94));
        let candW = Math.abs(dx) >= Math.abs(dy) ? drag.sw + dx : (drag.sh + dy) * drag.ratio;
        candW = Math.max(900, Math.min(maxW, Math.round(candW)));
        let candH = Math.round(candW / drag.ratio);
        if (candH > maxH) {
          candH = maxH;
          candW = Math.max(900, Math.round(candH * drag.ratio));
        }
        if (candH < 600) {
          candH = 600;
          candW = Math.min(maxW, Math.round(candH * drag.ratio));
        }
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => { ipc(`resize:${candW}:${candH}`); });
      });
      const stopDrag = (e) => {
        if (!drag) return;
        drag = null;
        if (el.resizeHandle.hasPointerCapture(e.pointerId)) el.resizeHandle.releasePointerCapture(e.pointerId);
      };
      el.resizeHandle.addEventListener('pointerup', stopDrag);
      el.resizeHandle.addEventListener('pointercancel', stopDrag);
    }
    el.viewModeBtns.forEach((b) => b.addEventListener('click', () => { state.savedViewBeforeFilter = null; setViewMode(b.dataset.viewMode, true); }));

    // 全屏专注时钟
    el.enterFullscreenBtn.addEventListener('click', () => S.setImmersiveMode(true));
    el.exitFullscreenBtn.addEventListener('click', () => S.setImmersiveMode(false));
    el.immPureToggleBtn.addEventListener('click', () => { S.setImmersivePure(!state.immPureMode); S.bumpImmersiveActivity(); });
    el.immThemeCycleBtn.addEventListener('click', () => {
      applyTheme(THEME_ORDER[(THEME_ORDER.indexOf(state.config.theme) + 1) % THEME_ORDER.length], true);
      S.bumpImmersiveActivity();
    });
    el.immersiveShell.addEventListener('mousemove', S.bumpImmersiveActivity);
    el.immersiveShell.addEventListener('click', (e) => {
      const d = e.target.closest('[data-imm-done]'); if (d) { ipc(`complete:${d.dataset.immDone}`); showToast('已标记完成', { undo: true }); return; }
      const s = e.target.closest('[data-imm-start]'); if (s) { ipc(`start:${s.dataset.immStart}`); return; }
      const z = e.target.closest('[data-imm-snooze]'); if (z) { ipc(`snooze:${z.dataset.immSnooze}:10`); showToast('已顺延 10 分钟', { undo: true }); }
    });

    // 强提醒动作（主界面 + 全屏共享）
    const onPrimary = () => {
      if (!state.activeAlert) return;
      const { item, isEnd, nextItem } = state.activeAlert;
      if (item.id !== '__test__') {
        if (isEnd) { ipc(`complete:${item.id}`); if (nextItem) ipc(`start:${nextItem.id}`); }
        else ipc(`start:${item.id}`);
      }
      S.dismissAlert();
    };
    const onSnooze = () => { if (state.activeAlert && state.activeAlert.item.id !== '__test__') ipc(`snooze:${state.activeAlert.item.id}:10`); S.dismissAlert(); };
    const onDone = () => { if (state.activeAlert && state.activeAlert.item.id !== '__test__') ipc(`complete:${state.activeAlert.item.id}`); S.dismissAlert(); };
    [el.alertPrimaryBtn, el.immAlertPrimaryBtn].forEach((b) => b.addEventListener('click', onPrimary));
    [el.alertSnoozeBtn, el.immAlertSnoozeBtn].forEach((b) => b.addEventListener('click', onSnooze));
    [el.alertDoneBtn, el.immAlertDoneBtn].forEach((b) => b.addEventListener('click', onDone));
    [el.alertCloseBtn, el.immAlertCloseBtn].forEach((b) => b.addEventListener('click', S.dismissAlert));

    // 侧边栏与月历
    el.smartViewList.addEventListener('click', (e) => {
      const btn = e.target.closest('.nav-item'); if (!btn) return;
      const smart = btn.dataset.smart;
      if (smart === 'today' || smart === 'tomorrow' || smart === 'after') {
        state.smartFilter = 'all';
        if (state.savedViewBeforeFilter) { const r = state.savedViewBeforeFilter; state.savedViewBeforeFilter = null; setViewMode(r, false); }
        selectDate(smart === 'today' ? state.today : (smart === 'tomorrow' ? state.tomorrow : state.after));
      } else {
        state.smartFilter = state.smartFilter === smart ? 'all' : smart;
        if (state.smartFilter !== 'all' && state.viewMode === 'timeline') { state.savedViewBeforeFilter = 'timeline'; setViewMode('list', false); }
        else if (state.smartFilter === 'all' && state.savedViewBeforeFilter) { const r = state.savedViewBeforeFilter; state.savedViewBeforeFilter = null; setViewMode(r, false); }
        S.renderAll();
      }
    });
    el.categoryList.addEventListener('click', (e) => {
      const btn = e.target.closest('.nav-item'); if (!btn) return;
      state.categoryFilter = btn.dataset.category;
      if (state.categoryFilter !== 'all') state.composerTag = state.categoryFilter;
      S.renderAll();
    });
    el.calPrevBtn.addEventListener('click', () => shiftMonth(-1));
    el.calNextBtn.addEventListener('click', () => shiftMonth(1));
    el.calTodayBtn.addEventListener('click', () => { state.smartFilter = 'all'; selectDate(state.today); });
    el.calendarGrid.addEventListener('click', (e) => { const b = e.target.closest('.cal-day'); if (b && b.dataset.date) selectDate(b.dataset.date); });

    // 快速创建条 & 弹窗
    const closePopovers = () => { el.priorityMenu.classList.add('hidden'); el.tagMenu.classList.add('hidden'); };
    el.priorityTriggerBtn.addEventListener('click', (e) => { e.stopPropagation(); const o = el.priorityMenu.classList.contains('hidden'); closePopovers(); if (o) el.priorityMenu.classList.remove('hidden'); });
    el.priorityMenu.addEventListener('click', (e) => { const o = e.target.closest('.popover-opt'); if (o) { state.composerPriority = o.dataset.priority; S.syncComposerControls(); closePopovers(); } });
    el.tagTriggerBtn.addEventListener('click', (e) => { e.stopPropagation(); const o = el.tagMenu.classList.contains('hidden'); closePopovers(); if (o) el.tagMenu.classList.remove('hidden'); });
    el.tagMenu.addEventListener('click', (e) => { const o = e.target.closest('.popover-opt'); if (o) { state.composerTag = o.dataset.tag; S.syncComposerControls(); closePopovers(); } });
    document.addEventListener('click', (e) => { if (!e.target.closest('.popover-anchor')) closePopovers(); });

    el.taskComposer.addEventListener('submit', (e) => {
      e.preventDefault();
      const title = el.taskTitleInput.value.trim(); if (!title) return el.taskTitleInput.focus();
      sendJson({ op: 'add', date: state.selectedDate, title, priority: toBackendPriority(state.composerPriority), project: state.composerTag || '工作', start: el.taskTimeInput.value || '', end: el.taskEndTimeInput.value || '' });
      el.taskTitleInput.value = ''; el.taskTimeInput.value = ''; el.taskEndTimeInput.value = '';
      showToast('已添加到日程并同步知行', { undo: true });
    });

    el.closeEditModalBtn.addEventListener('click', closeEditTaskModal);
    el.cancelEditTaskBtn.addEventListener('click', closeEditTaskModal);
    el.editTaskModal.addEventListener('click', (e) => { if (e.target === el.editTaskModal) closeEditTaskModal(); });
    el.editPriorityGroup.addEventListener('click', (e) => {
      const b = e.target.closest('.seg-opt'); if (!b) return;
      state.editingPriority = b.dataset.val;
      el.editPriorityGroup.querySelectorAll('.seg-opt').forEach((x) => x.classList.toggle('active', x.dataset.val === state.editingPriority));
    });
    el.editDateChips.addEventListener('click', (e) => {
      const b = e.target.closest('[data-day-offset]'); if (!b) return;
      el.editDate.value = shiftDateKey(state.today, Number(b.dataset.dayOffset));
    });
    el.editTimeChips.addEventListener('click', (e) => {
      const b = e.target.closest('[data-shift-min]'); if (!b) return;
      const delta = Number(b.dataset.shiftMin) || 30;
      const s = Math.min(23 * 60 + 44, toMin(el.editStart.value || '09:00') + delta);
      const en = Math.min(23 * 60 + 59, Math.max(s + 15, toMin(el.editEnd.value || '09:30') + delta));
      el.editStart.value = `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`;
      el.editEnd.value = `${pad2(Math.floor(en / 60))}:${pad2(en % 60)}`;
    });
    el.editTaskForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const title = el.editTitle.value.trim(); if (!title) return el.editTitle.focus();
      const body = { title, date: el.editDate.value || state.selectedDate, start: el.editStart.value || '09:00', end: el.editEnd.value || '09:30', project: el.editProject.value.trim() || '日常', priority: state.editingPriority, note: el.editNote.value.trim() };
      sendJson(state.editingTaskId ? { op: 'patch', id: state.editingTaskId, ...body } : { op: 'add', ...body });
      showToast(state.editingTaskId ? '已保存修改并同步知行' : '已新建任务并同步知行', { undo: true });
      closeEditTaskModal();
    });
    el.deleteEditTaskBtn.addEventListener('click', () => {
      if (!state.editingTaskId) return;
      sendJson({ op: 'delete', id: state.editingTaskId });
      closeEditTaskModal();
      showToast('已删除任务', { undo: true });
    });

    // 设置与快捷键弹窗
    el.openSettingsBtn.addEventListener('click', () => { syncSettingsModalUI(); el.settingsModal.classList.remove('hidden'); });
    el.closeSettingsBtn.addEventListener('click', closeSettings);
    el.doneSettingsBtn.addEventListener('click', closeSettings);
    el.settingsModal.addEventListener('click', (e) => { if (e.target === el.settingsModal) closeSettings(); });
    el.settingDefaultView.addEventListener('click', (e) => { const b = e.target.closest('.seg-opt'); if (!b) return; state.config.defaultView = b.dataset.val; sendJson({ op: 'settings', defaultView: b.dataset.val }); if (b.dataset.val !== 'remember') setViewMode(b.dataset.val, true); syncSettingsModalUI(); });
    el.settingTheme.addEventListener('click', (e) => { const b = e.target.closest('.seg-opt'); if (b) applyTheme(b.dataset.val, true); });
    el.settingVoiceSwitch.addEventListener('click', () => { state.config.voiceAlert = !state.config.voiceAlert; sendJson({ op: 'settings', voiceAlert: state.config.voiceAlert }); syncSettingsModalUI(); });
    el.settingVoiceStyle.addEventListener('click', (e) => {
      const b = e.target.closest('.seg-opt'); if (!b) return;
      state.config.voiceStyle = b.dataset.val; sendJson({ op: 'settings', voiceStyle: b.dataset.val }); syncSettingsModalUI();
      if (b.dataset.val === 'xiaohe') S.playLocalXiaohe(false); else if (b.dataset.val !== 'mute') ipc(`preview_voice:${b.dataset.val}`);
    });
    el.testAlertBtn.addEventListener('click', () => { closeSettings(); ipc('test_alert'); });
    [el.settingWorkStart, el.settingWorkEnd, el.settingLunchStart, el.settingLunchEnd].forEach((inp) => inp.addEventListener('change', () => {
      sendJson({ op: 'settings', workStart: el.settingWorkStart.value || '08:30', workEnd: el.settingWorkEnd.value || '18:00', lunchStart: el.settingLunchStart.value || '12:00', lunchEnd: el.settingLunchEnd.value || '14:00' });
    }));
    el.quitAppBtn.addEventListener('click', () => ipc('quit'));
    el.closeShortcutsBtn.addEventListener('click', () => el.shortcutsModal.classList.add('hidden'));
    el.shortcutsModal.addEventListener('click', (e) => { if (e.target === el.shortcutsModal) el.shortcutsModal.classList.add('hidden'); });

    document.addEventListener('keydown', (e) => {
      const isEditing = ['INPUT', 'TEXTAREA'].includes((document.activeElement && document.activeElement.tagName) || '');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !isEditing) { e.preventDefault(); ipc('undo'); showToast('已撤销上一步操作'); return; }
      if (!isEditing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === '?' || (e.shiftKey && e.key === '/')) { e.preventDefault(); el.shortcutsModal.classList.toggle('hidden'); return; }
        if (e.key.toLowerCase() === 'f') { e.preventDefault(); S.setImmersiveMode(!state.immersive); return; }
        if (e.code === 'Space' && state.immersive) { e.preventDefault(); S.setImmersivePure(!state.immPureMode); S.bumpImmersiveActivity(); return; }
        if (!state.immersive && e.key.toLowerCase() === 't') { e.preventDefault(); state.savedViewBeforeFilter = null; setViewMode(state.viewMode === 'list' ? 'timeline' : 'list', true); return; }
        if (!state.immersive && e.key.toLowerCase() === 'n') { e.preventDefault(); if (state.viewMode === 'timeline') el.toggleComposerBtn.click(); else el.taskTitleInput.focus(); return; }
        if (!state.immersive && el.editTaskModal.classList.contains('hidden') && el.settingsModal.classList.contains('hidden')) {
          if (e.key === 'ArrowLeft') { e.preventDefault(); state.smartFilter = 'all'; selectDate(shiftDateKey(state.selectedDate, -1)); return; }
          if (e.key === 'ArrowRight') { e.preventDefault(); state.smartFilter = 'all'; selectDate(shiftDateKey(state.selectedDate, 1)); return; }
          if (e.key === '0') { e.preventDefault(); state.smartFilter = 'all'; selectDate(state.today); return; }
        }
      }
      if (e.key === 'Escape') {
        if (el.timelineCanvas && el.timelineCanvas._tlDragging) return;
        if (!el.shortcutsModal.classList.contains('hidden')) return el.shortcutsModal.classList.add('hidden');
        if (!el.editTaskModal.classList.contains('hidden')) return closeEditTaskModal();
        if (!el.settingsModal.classList.contains('hidden')) return closeSettings();
        closePopovers();
        if (state.immersive) return S.setImmersiveMode(false);
        if (!isEditing) ipc('hide');
      }
    });
  }

  bindEvents();
  S.updateClock();
  setInterval(S.updateClock, 1000);
  S.renderAll();
  ipc('ready');
})();
