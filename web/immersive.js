(() => {
  'use strict';
  const S = window.Sec;
  if (!S || S.immersiveReady) return;
  S.immersiveReady = true;

  const { state, el, WEEKDAYS, pad2, formatDateKey, shiftDateKey, toMin, esc,
    formatDelta, getGreeting, ipc, itemsForDate } = S;

  let localVoiceAudio = null;
  let immTransitionTimer = null;

  function playLocalXiaohe(isEnd) {
    try {
      if (localVoiceAudio) { localVoiceAudio.pause(); localVoiceAudio = null; }
      const audio = new Audio(isEnd ? 'assets/alert_end.mp3' : 'assets/alert_start.mp3');
      localVoiceAudio = audio;
      audio.play().catch(() => {});
    } catch (_) {}
  }

  function bumpImmersiveActivity() {
    if (!state.immersive) return;
    el.immersiveShell.classList.remove('imm-idle');
    clearTimeout(state.immIdleTimer);
    state.immIdleTimer = setTimeout(() => {
      if (state.immersive && !state.activeAlert) {
        el.immersiveShell.classList.add('imm-idle');
      }
    }, 2200);
  }

  function setImmersivePure(pure) {
    state.immPureMode = Boolean(pure);
    el.immersiveShell.classList.toggle('imm-pure-mode', state.immPureMode);
    el.immPureToggleLabel.textContent = state.immPureMode ? '显示雷达' : '纯净桌钟';
    el.immPureNextLine.classList.toggle('hidden', !state.immPureMode);
  }

  function setImmersiveMode(enable) {
    const next = Boolean(enable);
    clearTimeout(immTransitionTimer);
    if (next) {
      state.immersive = true;
      renderImmersiveRadar();
      document.body.classList.add('immersive-mode');
      el.immersiveShell.setAttribute('aria-hidden', 'false');
      ipc('fullscreen:1');
      immTransitionTimer = setTimeout(() => {
        el.immersiveShell.classList.add('imm-visible');
        bumpImmersiveActivity();
      }, 30);
    } else {
      state.immersive = false;
      clearTimeout(state.immIdleTimer);
      el.immersiveShell.classList.remove('imm-visible', 'imm-idle');
      immTransitionTimer = setTimeout(() => {
        ipc('fullscreen:0');
        document.body.classList.remove('immersive-mode');
        el.immersiveShell.setAttribute('aria-hidden', 'true');
      }, 155);
    }
  }

  function renderImmersiveRadar() {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const wsStr = state.config.workStart || '08:30';
    const weStr = state.config.workEnd || '18:00';
    const wsMin = toMin(wsStr);
    const weMin = Math.max(wsMin + 60, toMin(weStr));

    el.immWorkStartLbl.textContent = wsStr;
    el.immWorkEndLbl.textContent = weStr;
    const clampedPct = Math.max(0, Math.min(100, ((nowMin - wsMin) / (weMin - wsMin)) * 100));
    el.immWorkdayFill.style.width = `${clampedPct.toFixed(1)}%`;
    el.immWorkdayDot.style.left = `${clampedPct.toFixed(1)}%`;

    if (nowMin < wsMin) {
      el.immWorkdayState.textContent = `距上班还有 ${formatDelta(wsMin - nowMin).replace('后', '')}`;
    } else if (nowMin >= weMin) {
      el.immWorkdayState.textContent = '已过下班时间 · 辛苦了';
    } else {
      const rem = weMin - nowMin;
      const remStr = rem >= 60 ? `${Math.floor(rem / 60)}h ${rem % 60}m` : `${rem}m`;
      el.immWorkdayState.textContent = `工作时段 ${Math.round(clampedPct)}% · 距下班 ${remStr}`;
    }

    const todayItems = itemsForDate(state.today).slice().sort((a, b) => a.start.localeCompare(b.start));
    const actives = todayItems.filter((i) => i.status === 'active');
    const doneCnt = todayItems.filter((i) => i.status === 'done').length;
    const total = todayItems.length;
    const pct = total === 0 ? 0 : Math.round((doneCnt / total) * 100);

    el.immNowCount.textContent = actives.length > 0 ? `${actives.length} 项` : '';
    el.immNowList.innerHTML = actives.length === 0
      ? `<div class="imm-empty-line">当前无正在进行的任务，节奏很从容</div>`
      : actives.map((it) => {
        const rem = toMin(it.end) - nowMin;
        const remText = rem > 0 ? `剩 ${rem >= 60 ? `${Math.floor(rem / 60)}h ${rem % 60}m` : `${rem}m`}` : '已超计划时段';
        return `<div class="imm-now-item">
          <div class="imm-now-info">
            <div class="imm-now-title">${esc(it.title)}</div>
            <div class="imm-now-meta tabular-nums">${esc(it.start)} - ${esc(it.end)}${it.project ? ` · ${esc(it.project)}` : ''} · ${remText}</div>
          </div>
          <button type="button" class="imm-quick-done" data-imm-done="${esc(it.id)}">完成</button>
        </div>`;
      }).join('');

    const nextItem = todayItems.find((i) => i.status === 'pending' && toMin(i.end) >= nowMin) || null;
    if (nextItem) {
      const diffMin = toMin(nextItem.start) - nowMin;
      const cdText = diffMin > 0 ? formatDelta(diffMin) : '已到开始时间';
      el.immNextCountdown.textContent = cdText;
      el.immNextCountdown.classList.toggle('is-soon', diffMin <= 15);
      el.immNextBody.innerHTML = `<div class="imm-next-row">
        <div class="imm-next-info">
          <div class="imm-next-title">${esc(nextItem.title)}</div>
          <div class="imm-next-meta tabular-nums">${esc(nextItem.start)} - ${esc(nextItem.end)}${nextItem.project ? ` · ${esc(nextItem.project)}` : ''}</div>
        </div>
        <div class="imm-next-acts">
          <button type="button" class="imm-quick-btn" data-imm-start="${esc(nextItem.id)}">开始</button>
          <button type="button" class="imm-quick-btn" data-imm-snooze="${esc(nextItem.id)}">+10m</button>
          <button type="button" class="imm-quick-done" data-imm-done="${esc(nextItem.id)}">完成</button>
        </div>
      </div>`;
      el.immPureNextLine.innerHTML = `<span class="imm-pure-badge">${esc(cdText)}</span><span class="tabular-nums">${esc(nextItem.start)}</span><span>${esc(nextItem.title)}</span>`;
    } else {
      el.immNextCountdown.textContent = '';
      el.immNextCountdown.classList.remove('is-soon');
      const tom = itemsForDate(state.tomorrow).filter((i) => i.status !== 'done').sort((a, b) => a.start.localeCompare(b.start))[0];
      el.immNextBody.innerHTML = tom
        ? `<div class="imm-empty-line">今日后续节点已清完 · 明日首项 ${esc(tom.start)} ${esc(tom.title)}</div>`
        : `<div class="imm-empty-line">今日排期已全部清空，好好休息</div>`;
      el.immPureNextLine.innerHTML = tom
        ? `<span class="imm-pure-badge">今日已清</span><span>明日 ${esc(tom.start)} · ${esc(tom.title)}</span>`
        : `<span class="imm-pure-badge">轻松时刻</span><span>今日无待办节点</span>`;
    }

    el.immSummaryNums.textContent = actives.length > 0 ? `${doneCnt}/${total} · ${actives.length} 进行中 · ${pct}%` : `${doneCnt}/${total} · ${pct}%`;
    el.immSummaryFill.style.width = `${pct}%`;

    const missed = todayItems.filter((i) => i.status === 'pending' && toMin(i.end) < nowMin);
    if (missed.length > 0) {
      const first = missed[0];
      el.immMissedHint.innerHTML = `<span class="imm-missed-text">待确认 · ${esc(first.start)} ${esc(first.title)}${missed.length > 1 ? ` 等 ${missed.length} 项` : ''}</span>
        <button type="button" class="imm-missed-done" data-imm-done="${esc(first.id)}">已办妥</button>`;
      el.immMissedHint.classList.remove('hidden');
    } else {
      el.immMissedHint.classList.add('hidden');
    }
  }

  function updateClock() {
    const now = new Date();
    const hh = pad2(now.getHours()), mm = pad2(now.getMinutes()), ss = pad2(now.getSeconds());
    const dateLine = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 · ${WEEKDAYS[now.getDay()]}`;
    const greeting = getGreeting(now.getHours());

    el.clockHM.textContent = `${hh}:${mm}`;
    el.clockSec.textContent = `:${ss}`;
    el.clockDateLine.textContent = dateLine;
    el.clockGreeting.textContent = greeting;
    el.immHour.textContent = hh;
    el.immMinute.textContent = mm;
    el.immSecond.textContent = ss;
    el.immDateLine.textContent = dateLine;
    el.immGreeting.textContent = greeting;

    const curToday = formatDateKey(now);
    if (curToday !== state.today) {
      const wasToday = state.selectedDate === state.today;
      state.today = curToday;
      state.tomorrow = shiftDateKey(curToday, 1);
      state.after = shiftDateKey(curToday, 2);
      if (wasToday) state.selectedDate = curToday;
      if (S.renderAll) S.renderAll();
    } else if (now.getSeconds() === 0) {
      if (state.viewMode === 'timeline' && S.renderMainContent) S.renderMainContent();
      if (state.immersive) renderImmersiveRadar();
    }
  }

  function presentAlert(item, isEnd) {
    const nextPending = itemsForDate(state.today).find((i) => i.id !== item.id && i.status === 'pending' && i.start >= item.end);
    state.activeAlert = { item, isEnd: Boolean(isEnd), nextItem: nextPending || null };

    const badgeTxt = isEnd ? '结束时间已到' : '开始时间已到';
    const metaTxt = isEnd && nextPending
      ? `${item.start} - ${item.end} · 下一项：${nextPending.title} (${nextPending.start})`
      : `${item.start} - ${item.end}${item.project ? ' · ' + item.project : ''}${item.note ? ' · ' + item.note : ''}`;
    const primaryTxt = isEnd ? (nextPending ? '完成并开启下一项' : '标记完成') : '开始执行';
    const hideDone = isEnd && !nextPending;

    [
      [el.alertBadge, el.alertTitle, el.alertMeta, el.alertPrimaryBtn, el.alertDoneBtn, el.alertStrip],
      [el.immAlertBadge, el.immAlertTitle, el.immAlertMeta, el.immAlertPrimaryBtn, el.immAlertDoneBtn, el.immAlertDock],
    ].forEach(([b, t, m, p, d, box]) => {
      b.textContent = badgeTxt; t.textContent = item.title; m.textContent = metaTxt;
      p.textContent = primaryTxt; d.classList.toggle('hidden', hideDone); box.classList.remove('hidden');
    });
    el.immersiveShell.classList.remove('imm-idle');

    if (state.config.voiceAlert && state.config.voiceStyle === 'xiaohe') playLocalXiaohe(Boolean(isEnd));
  }

  function dismissAlert() {
    state.activeAlert = null;
    if (state.alertQueue.length > 0) {
      const next = state.alertQueue.shift();
      presentAlert(next.item, next.isEnd);
    } else {
      el.alertStrip.classList.add('hidden');
      el.immAlertDock.classList.add('hidden');
      if (state.immersive) bumpImmersiveActivity();
    }
  }

  S.playLocalXiaohe = playLocalXiaohe;
  S.bumpImmersiveActivity = bumpImmersiveActivity;
  S.setImmersivePure = setImmersivePure;
  S.setImmersiveMode = setImmersiveMode;
  S.renderImmersiveRadar = renderImmersiveRadar;
  S.updateClock = updateClock;
  S.presentAlert = presentAlert;
  S.dismissAlert = dismissAlert;
})();
