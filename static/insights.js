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
  const engine = byId('insightEngine');
  let evidence;
  let trial = 1;
  let replayTimer;
  let pending;
  let report;

  const healthQuestion = /\b(diagnos\w*|treat\w*|medic\w*|prescri\w*|disease|emergency|symptoms?|medical condition|arrhythmia|hypertension|bradycardia|tachycardia|heart attack|chest pain|blood pressure|dose|normal heart rate|doctor|patient|health risk)\b|রোগ|ওষুধ|চিকিৎসা|ডাক্তার|বুকে ব্যথা|হার্ট অ্যাটাক/i;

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

  function addMessage(role, heading, message) {
    chat.hidden = false;
    const item = document.createElement('div');
    item.className = 'insight-message';
    item.dataset.role = role;
    const title = document.createElement('span');
    title.textContent = heading;
    const body = document.createElement('p');
    body.textContent = message;
    item.append(title, body);
    chat.append(item);
    while (chat.children.length > 12) chat.firstElementChild.remove();
    chat.scrollTop = chat.scrollHeight;
  }

  function reportAnswer(row, question) {
    const value = (number, digits) => fixed(number, digits) ?? 'unavailable';
    if (/\b(break|pace|pacing|study habit|study tip|practical)\b|বিরতি|পড়ার|পড়ার/i.test(question)) {
      return {
        heading: 'Study prompt',
        text: 'Choose a stopping point in your next study block. After completing it, take a short break before starting the next task.',
      };
    }
    if (/\b(fusion|predict\w*|model|estimate|match|disagree\w*)\b|মডেল/i.test(question)) {
      const outcome = row.prediction == null ? 'No prediction was saved for this trial.' :
        `The recorded group was ${row.group}. The held-out model estimated ${row.prediction}.`;
      return { heading: 'Model evidence', text: outcome };
    }
    if (/\b(ecg|ppg|pulse|eda|gsr|sensor|rate)\b/i.test(question)) {
      return {
        heading: 'Sensor readings',
        text: `Mean ECG heart rate: ${value(row.channels.ecg.metrics[0])} bpm · Mean fingertip PPG pulse: ${value(row.channels.fppg.metrics[0])} bpm · Mean tonic EDA: ${value(row.channels.gsr.metrics[0], 3)} native units.`,
      };
    }
    const change = row.difference == null ? '' :
      ` Difference from the same participant’s 0-back mean: ${value(row.difference)} points.`;
    return {
      heading: 'MAUS report evidence',
      text: `The ${row.task} trial had an adjusted NASA-TLX rating of ${value(row.nasa)}. Participant’s 0-back mean: ${value(row.mean)}.${change}`,
    };
  }

  async function ask(question) {
    if (pending || !report || question.length < 2) return;
    addMessage('user', 'You', question);
    questionInput.value = '';
    if (healthQuestion.test(question)) {
      status.textContent = '';
      addMessage('report', 'Research scope', 'This MAUS report describes a research task. It cannot assess someone’s health or guide treatment.');
      return;
    }
    pauseReplay();
    const selected = report;
    const source = `Participant ${selected.participant} · Trial ${selected.trial}`;
    const grounding = reportAnswer(selected, question);
    addMessage('report', `${grounding.heading} · ${source}`, grounding.text);
    pending = true;
    send.disabled = true;
    engine.textContent = 'Generating';
    status.textContent = 'AI is preparing an explanation from the selected trial…';
    try {
      const response = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participant: selected.participant, trial: selected.trial, question }),
        signal: AbortSignal.timeout(22000),
      });
      const result = await response.json();
      if (response.ok && typeof result.answer === 'string' && result.answer.trim()) {
        addMessage('assistant', `AI explanation · ${source}`, result.answer.trim());
        engine.textContent = 'AI responded';
        status.textContent = '';
      } else if (result.code === 'UNGROUNDED') {
        engine.textContent = 'Report evidence';
        status.textContent = 'The AI reply did not pass the evidence check. The verified report evidence is shown above.';
      } else {
        throw new Error('Assistant unavailable');
      }
    } catch {
      engine.textContent = 'Report evidence';
      status.textContent = 'AI is temporarily unavailable. The verified report evidence is shown above.';
    } finally {
      pending = false;
      send.disabled = false;
    }
  }

  for (const button of document.querySelectorAll('[data-insight-prompt]')) {
    button.addEventListener('click', () => { void ask(button.dataset.insightPrompt); });
  }

  byId('insightForm').addEventListener('submit', (event) => {
    event.preventDefault();
    void ask(questionInput.value.trim());
  });

  return {
    open(payload, subjects) {
      evidence = payload;
      if (!participant.options.length) {
        participant.replaceChildren(...subjects.map((subject) => new Option(subject, subject)));
        participant.disabled = replay.disabled = exportReport.disabled = send.disabled = false;
      }
      drawTimeline();
    },
    pauseReplay,
  };
})();
