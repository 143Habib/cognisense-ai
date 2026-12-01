'use strict';

const insightWorkspace = (() => {
  const byId = (id) => document.getElementById(id);
  const participant = byId('insightParticipant');
  const timeline = byId('insightTimeline');
  const replay = byId('insightReplay');
  const exportReport = byId('insightExport');
  const send = byId('insightSend');
  const questionInput = byId('insightQuestion');
  const chat = byId('insightChat');
  const status = byId('insightStatus');
  const modeButtons = [...document.querySelectorAll('[data-insight-mode]')];
  const conversations = new Map();
  let mode = 'personal';
  let evidence;
  let trial = 1;
  let replayTimer;
  let pending;
  let report;

  function currentConversation() {
    const key = mode === 'maus' && report ? `${report.participant}/${report.trial}` : mode;
    if (!conversations.has(key)) conversations.set(key, []);
    return conversations.get(key);
  }

  function fixed(value, digits = 1) {
    return Number.isFinite(value) ? value.toFixed(digits) : null;
  }

  function showValue(id, value, unit = '') {
    byId(id).textContent = value == null ? '—' : [value, unit].filter(Boolean).join(' ');
  }

  function recordedTrials() {
    return Object.entries(evidence.trials)
      .filter(([key]) => key.startsWith(participant.value + '/'))
      .map(([key, row]) => ({ ...row, trial: Number(key.split('/')[1]) }))
      .sort((a, b) => a.trial - b.trial);
  }

  function showReport() {
    const trials = recordedTrials();
    const current = trials.find((row) => row.trial === trial) ?? trials[0];
    if (!current) return;
    trial = current.trial;
    const baseline = trials.filter((row) => row.task === '0-back' && Number.isFinite(row.nasa));
    const mean = baseline.length ? baseline.reduce((total, row) => total + row.nasa, 0) / baseline.length : null;
    const difference = mean === null || !Number.isFinite(current.nasa) ? null : current.nasa - mean;
    report = { ...current, participant: participant.value, mean, difference };

    byId('insightRecord').textContent = `Participant ${participant.value} · Trial ${trial} · ${current.task}`;
    if (mode === 'maus') {
      showContext();
      renderChat();
    }
    showValue('insightNasa', fixed(current.nasa));
    showValue('insightPpg', fixed(current.channels.fppg.metrics[0]), 'bpm');
    showValue('insightEcg', fixed(current.channels.ecg.metrics[0]), 'bpm');
    showValue('insightEda', fixed(current.channels.gsr.metrics[0], 3));
    const change = fixed(difference);
    byId('insightNasaContext').textContent = change == null ? 'Self-reported workload' :
      `${difference > 0 && Number(change) > 0 ? '+' : ''}${change} vs same participant’s 0-back mean`;
    byId('insightActual').textContent = current.group ?? '—';
    byId('insightPredicted').textContent = current.prediction ?? '—';
    byId('insightAgreement').textContent = current.prediction ?
      (current.group === current.prediction ? 'The fusion estimate matched the experimental group.' :
        'The fusion estimate differed from the experimental group.') :
      'No held-out prediction is available for this trial.';
    for (const button of timeline.querySelectorAll('button')) {
      if (Number(button.dataset.trial) === trial) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    }
  }

  function drawTimeline() {
    timeline.replaceChildren(...recordedTrials().map((row) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.trial = row.trial;
      button.setAttribute('aria-label', `Trial ${row.trial}, ${row.task}`);
      const number = document.createElement('strong');
      number.textContent = String(row.trial).padStart(2, '0');
      button.append(number, row.task);
      item.append(button);
      return item;
    }));
    showReport();
  }

  function pauseReplay() {
    if (replayTimer === undefined) return;
    clearInterval(replayTimer);
    replayTimer = undefined;
    replay.textContent = 'Replay session';
  }

  replay.addEventListener('click', () => {
    if (replayTimer !== undefined) {
      pauseReplay();
      return;
    }
    const trials = recordedTrials();
    if (!trials.length) return;
    let index = 0;
    replay.textContent = 'Pause replay';
    trial = trials[index].trial;
    showReport();
    replayTimer = setInterval(() => {
      if (++index === trials.length) {
        pauseReplay();
        return;
      }
      trial = trials[index].trial;
      showReport();
    }, 2000);
  });

  timeline.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-trial]');
    if (!button) return;
    pauseReplay();
    trial = Number(button.dataset.trial);
    showReport();
  });

  exportReport.addEventListener('click', () => {
    if (!report) return;
    const rows = [
      ['Source', 'Recorded MAUS research dataset'],
      ['Participant', report.participant],
      ['Trial', report.trial],
      ['N-back task', report.task],
      ['Adjusted NASA-TLX', fixed(report.nasa)],
      ['Participant 0-back mean', fixed(report.mean)],
      ['Difference from 0-back mean', fixed(report.difference)],
      ['Mean fingertip PPG pulse (bpm)', fixed(report.channels.fppg.metrics[0])],
      ['Mean ECG heart rate (bpm)', fixed(report.channels.ecg.metrics[0])],
      ['Mean tonic EDA (native units)', fixed(report.channels.gsr.metrics[0], 3)],
      ['Experimental group', report.group],
      ['Held-out fusion estimate', report.prediction],
    ];
    const csv = rows.map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `MAUS-${report.participant}-trial-${report.trial}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  });

  participant.addEventListener('change', () => {
    pauseReplay();
    trial = 1;
    drawTimeline();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseReplay(); });

  function showContext() {
    const text = mode === 'personal' ? 'Based on what you share. A wearable is not connected.' :
      report ? `Recorded MAUS participant ${report.participant} · Trial ${report.trial} · ${report.task}` :
        'Choose a recorded MAUS trial.';
    byId('insightContextText').textContent = text;
    for (const button of modeButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.insightMode === mode));
    }
  }

  function renderChat() {
    const turns = currentConversation();
    chat.replaceChildren();
    if (!turns.length) {
      const greeting = document.createElement('div');
      greeting.className = 'insight-chat-empty';
      const title = document.createElement('strong');
      title.textContent = mode === 'personal' ? 'What’s on your mind?' : 'What would you like to know about this trial?';
      const detail = document.createElement('p');
      detail.textContent = mode === 'personal' ? 'কী নিয়ে চাপ লাগছে, কী কাজ বাকি, বা কোথা থেকে শুরু করবে—নিজের ভাষায় বলো।' :
        'এটা MAUS-এর রেকর্ড করা গবেষণা ডেটা। চাইলে ফলটা নিয়ে বাংলাতেও কথা বলতে পারো।';
      greeting.append(title, detail);
      chat.append(greeting);
    }
    for (const turn of turns) {
      const item = document.createElement('div');
      item.className = 'insight-message';
      item.dataset.role = turn.role;
      const title = document.createElement('span');
      title.textContent = turn.role === 'user' ? 'You' : 'CogniSense';
      const body = document.createElement('p');
      body.textContent = turn.content;
      item.append(title, body);
      chat.append(item);
    }
    chat.scrollTop = chat.scrollHeight;
  }

  function setPending(value) {
    pending = value;
    send.disabled = Boolean(value);
    byId('insightNewChat').disabled = Boolean(value);
    for (const button of modeButtons) button.disabled = Boolean(value);
    if (mode === 'maus') {
      participant.disabled = replay.disabled = Boolean(value);
      for (const button of timeline.querySelectorAll('button')) button.disabled = Boolean(value);
    }
  }

  async function ask(question) {
    if (pending || !question) return;
    if (mode === 'maus' && !report) {
      status.textContent = 'Choose a recorded trial to use this context.';
      return;
    }
    pauseReplay();
    const turns = currentConversation();
    const message = { role: 'user', content: question };
    turns.push(message);
    renderChat();
    questionInput.value = '';
    status.textContent = 'CogniSense is preparing a reply… The first answer can take longer.';
    setPending(true);
    try {
      const response = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode, language: byId('insightLanguage').value,
          ...(mode === 'maus' ? { participant: report.participant, trial: report.trial } : {}),
          messages: turns.slice(-9),
        }),
        signal: AbortSignal.timeout(82000),
      });
      const result = await response.json();
      if (!response.ok || typeof result.answer !== 'string' || !result.answer.trim()) {
        throw new Error(result.code || 'UNAVAILABLE');
      }
      turns.push({ role: 'assistant', content: result.answer.trim() });
      if (turns.length > 24) turns.splice(0, turns.length - 24);
      renderChat();
      status.textContent = '';
    } catch (error) {
      turns.pop();
      renderChat();
      questionInput.value = question;
      const errors = {
        BUSY: 'The AI service is busy. Your message is still here.',
      };
      status.textContent = errors[error.message] || 'The AI could not answer right now. Your message is still here. Try again.';

    } finally {
      setPending(false);
    }
  }

  for (const button of modeButtons) {
    button.addEventListener('click', () => {
      mode = button.dataset.insightMode;
      status.textContent = '';
      showContext();
      renderChat();
    });
  }

  byId('insightNewChat').addEventListener('click', () => {
    currentConversation().length = 0;
    status.textContent = '';
    questionInput.value = '';
    renderChat();
    questionInput.focus();
  });

  byId('insightForm').addEventListener('submit', (event) => {
    event.preventDefault();
    void ask(questionInput.value.trim());
  });

  questionInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      byId('insightForm').requestSubmit();
    }
  });

  showContext();
  renderChat();

  return {
    open(payload, subjects) {
      evidence = payload;
      if (!participant.options.length) {
        participant.replaceChildren(...subjects.map((subject) => new Option(subject, subject)));
        participant.disabled = replay.disabled = exportReport.disabled = false;
      }
      drawTimeline();
    },
    pauseReplay,
  };
})();
