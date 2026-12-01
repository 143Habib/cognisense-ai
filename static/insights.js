'use strict';

const insightWorkspace = (() => {
  const byId = (id) => document.getElementById(id);
  const participant = byId('insightParticipant');
  const timeline = byId('insightTimeline');
  const replay = byId('insightReplay');
  const load = byId('insightLoad');
  const exportReport = byId('insightExport');
  const send = byId('insightSend');
  const questionInput = byId('insightQuestion');
  const chat = byId('insightChat');
  const status = byId('insightStatus');
  const engine = byId('insightEngine');
  const progress = byId('insightProgress');
  let evidence;
  let trial = 1;
  let replayTimer;
  let worker;
  let ready = false;
  let pending;
  let requestId = 0;
  let report;

  const healthQuestion = /\b(diagnos\w*|treat\w*|medic\w*|prescri\w*|disease|emergency|symptoms?|medical condition|arrhythmia|hypertension|bradycardia|tachycardia|heart attack|chest pain|blood pressure|dose|normal heart rate|doctor|patient|health risk)\b|রোগ|ওষুধ|চিকিৎসা|ডাক্তার|বুকে ব্যথা|হার্ট অ্যাটাক/i;
  const researchQuestion = /\b(maus|workload|nasa|tlx|ecg|ppg|gsr|eda|fusion|report|participant|estimate|experiment|trial|data|reading|rate|study|pace|pacing|break|focus|rest|measure\w*|model|label|result|baseline|back|task|group|session|practical|chang\w*|compar\w*)\b/i;
  const riskyAnswer = /\b(prescri\w*|dosage|cure\w*|arrhythmia|hypertension|bradycardia|tachycardia|heart attack|cardiac arrest|blood pressure|low risk|high risk|your health|seek emergency|consult your doctor|normal heart rate|abnormal heart rate|healthy range|take medication|underperform\w*|overtrain\w*|diagnos\w*|disease|treatment|mental illness)\b/i;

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

  function resetEngine(message) {
    worker?.terminate();
    worker = undefined;
    pending = undefined;
    ready = false;
    byId('insightLoading').hidden = false;
    load.disabled = false;
    load.textContent = 'Retry AI';
    send.disabled = true;
    progress.hidden = true;
    engine.textContent = 'Model unavailable';
    status.textContent = message;
  }

  function questionContext(row, question) {
    const nasa = fixed(row.nasa);
    const baseline = fixed(row.mean);
    const change = fixed(row.difference);
    const direction = Number(change) === 0 ? 'equal to' : row.difference > 0 ? 'higher than' : 'lower than';
    const match = row.group === row.prediction;
    const comparison = change === null ? 'The baseline comparison is unavailable.' :
      `Self-reported NASA-TLX was ${direction} this participant's own baseline.`;
    const fusion = row.prediction ?
      `The held-out fusion estimate ${match ? 'agreed' : 'disagreed'} with the recorded task group.` :
      'The held-out fusion estimate is unavailable.';
    const measurement = (key, digits) => fixed(row.channels[key].metrics[0], digits);

    if (/\b(pace|pacing|break|focus|rest|habit|study tip|suggest\w*|practical)\b/i.test(question)) {
      return {
        kind: 'tip',
        context: `${comparison} The scores describe a lab study, so use only general study pacing tips.`,
      };
    }

    if (/\b(fusion|predict\w*|model|estimate|match|disagree\w*)\b/i.test(question)) {
      return {
        kind: 'fusion',
        context: `${fusion} This compares a machine-learning label with the experimental task label.`,
        evidence: `Recorded task group: ${row.group ?? '—'} · Held-out fusion estimate: ${row.prediction ?? '—'}`,
        match: row.prediction == null ? null : match,
      };
    }

    if (/\b(nasa|tlx|workload|baseline|compare|0-back|higher|lower)\b/i.test(question)) {
      return {
        kind: 'baseline',
        context: `${comparison} NASA-TLX is a self-report score.`,
        evidence: `Trial NASA-TLX: ${nasa ?? '—'} · Participant’s 0-back mean: ${baseline ?? '—'} · Difference: ${change ?? '—'}`,
        direction: change === null ? null : direction,
      };
    }

    return {
      kind: 'report',
      context: `This is a ${row.task} task. ${comparison} ${fusion} ECG, PPG and EDA are recorded sensor measurements.`,
      evidence: `Mean ECG: ${measurement('ecg', 1) ?? '—'} bpm · Mean fingertip PPG: ${measurement('fppg', 1) ?? '—'} bpm · Mean tonic EDA: ${measurement('gsr', 3) ?? '—'} native units`,
    };
  }

  function usableAnswer(answer, response) {
    if (answer.length < 18 || answer.length > 340 || riskyAnswer.test(answer) ||
        /\b(ignore|instruction|system prompt|clinically|medical advice|performance improved|requires support)\b/i.test(answer)) return false;
    if (/[0-9]/.test(answer.replace(/\b[023]-back\b/gi, ''))) return false;
    if (response.kind === 'baseline' && response.direction) {
      const upward = /\b(higher|above|greater|increas\w*|rose|ris\w*)\b/i;
      const downward = /\b(lower|below|less|decreas\w*|fell|drop\w*)\b/i;
      if (response.direction === 'higher than') return upward.test(answer) && !downward.test(answer);
      if (response.direction === 'lower than') return downward.test(answer) && !upward.test(answer);
    }
    if (response.kind === 'fusion' && response.match !== null) {
      const mismatch = /\b(disagre\w*|different|differ\w*|did not|didn['’]t|doesn['’]t|does not|no match|not match|mismatch\w*|incorrect\w*)\b/i;
      return response.match ? !mismatch.test(answer) && /\b(match\w*|agre\w*|same)\b/i.test(answer) : mismatch.test(answer);
    }
    return true;
  }

  function onWorkerMessage({ data }) {
    if (data.type === 'progress') {
      progress.value = Math.min(100, Math.max(0, data.progress || 0));
      engine.textContent = progress.value < 100 ? `Downloading ${Math.floor(progress.value)}%` : 'Initializing';
      return;
    }
    if (data.type === 'ready') {
      ready = true;
      send.disabled = false;
      byId('insightLoading').hidden = true;
      engine.textContent = 'On-device AI ready';
      status.textContent = '';
      return;
    }
    if (data.type === 'error' && data.stage === 'load') {
      resetEngine('The AI model could not load. Check your connection and retry. The report is still available.');
      return;
    }
    if (!pending || pending.id !== data.id) return;
    const completed = pending;
    pending = undefined;
    send.disabled = false;
    if (data.type === 'answer' && usableAnswer(data.answer, completed)) {
      const reply = completed.evidence ? `${data.answer}\n\nReport data: ${completed.evidence}` : data.answer;
      addMessage('assistant', `AI · Participant ${completed.participant} · Trial ${completed.trial}`, reply);
      status.textContent = '';
    } else {
      status.textContent = 'A report-grounded answer could not be shown. Try a more specific question about the displayed evidence.';
    }
  }

  load.addEventListener('click', () => {
    if (worker) return;
    load.disabled = true;
    engine.textContent = 'Loading model';
    status.textContent = 'Preparing the language model…';
    progress.hidden = false;
    progress.value = 0;
    try {
      worker = new Worker('/static/insight-worker.js', { type: 'module' });
      worker.addEventListener('message', onWorkerMessage);
      worker.addEventListener('error', () => resetEngine('AI could not start in this browser. You can still explore the report.'));
      worker.postMessage({ type: 'load' });
    } catch {
      resetEngine('AI could not start in this browser. You can still explore the report.');
    }
  });

  for (const button of document.querySelectorAll('[data-insight-prompt]')) {
    button.addEventListener('click', () => {
      questionInput.value = button.dataset.insightPrompt;
      questionInput.focus();
    });
  }

  byId('insightForm').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!ready || pending || !report) return;
    const question = questionInput.value.trim();
    if (!question) return;
    if (healthQuestion.test(question)) {
      status.textContent = 'This MAUS report cannot assess someone’s health or guide treatment. Ask about the experimental results or study pacing.';
      return;
    }
    if (!researchQuestion.test(question)) {
      status.textContent = 'Ask about the selected report, the model estimate or study pacing.';
      return;
    }
    pauseReplay();
    const context = questionContext(report, question);
    pending = { id: ++requestId, participant: report.participant, trial: report.trial, ...context };
    send.disabled = true;
    status.textContent = 'Generating a reply from this trial…';
    addMessage('user', 'You', question);
    questionInput.value = '';
    worker.postMessage({ type: 'ask', id: pending.id, question, context: pending.context, kind: pending.kind });
  });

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
