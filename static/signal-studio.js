'use strict';

const signalStudio = (() => {
  const find = (name) => document.getElementById(name);
  const root = find('signalHosted');
  const participant = find('studioParticipant');
  const metric = find('studioMetric');
  const trials = find('studioTrials');
  const buttons = [...root.querySelectorAll('[data-studio-channel]')];
  const names = { ecg: 'ECG', fppg: 'Fingertip PPG', wppg: 'Wrist PPG', gsr: 'Skin conductance' };
  const integers = new Intl.NumberFormat('en');
  let channel = 'ecg';
  let selectedTrial = 1;
  let evidence;

  function element(tag, text = '', className = '') {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  const recorded = (trial) => evidence.trials[`${participant.value}/${trial}`];
  const fixed = (value, digits) => Number.isFinite(value) ? value.toFixed(digits) : '—';

  function showTrial() {
    const record = recorded(selectedTrial);
    const sensor = evidence.sensors[channel];
    const measured = record?.channels[channel];
    find('studioSelection').textContent = `Participant ${participant.value} · Trial ${String(selectedTrial).padStart(2, '0')}`;
    find('studioTask').textContent = record?.task ?? 'Unavailable';
    find('studioNasa').textContent = fixed(record?.nasa, 1);
    find('studioSource').textContent = sensor.source;
    find('studioActual').textContent = record?.group ?? '—';
    find('studioPrediction').textContent = record?.prediction ?? '—';

    const stats = [
      ['Trial coverage', fixed(measured?.coverage, 1), '%'],
      ['Recorded samples', Number.isFinite(measured?.samples) ? integers.format(measured.samples) : '—', ''],
      ...sensor.metrics.map(({ label, unit, digits }, index) => [label, fixed(measured?.metrics[index], digits), unit]),
    ];
    find('studioMetrics').replaceChildren(...stats.map(([label, value, unit]) => {
      const card = element('div', '', 'studio-stat');
      const measure = element('strong', value);
      if (unit && value !== '—') measure.append(element('small', unit));
      card.append(element('span', label), measure);
      return card;
    }));
    for (const button of trials.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.trial) === selectedTrial));
    }
  }

  function drawTrials() {
    const index = Number(metric.value);
    const measure = evidence.sensors[channel].metrics[index];
    const series = Array.from({ length: 6 }, (_, offset) => {
      const trial = offset + 1;
      const record = recorded(trial);
      return { trial, task: record?.task ?? 'Unavailable', value: record?.channels[channel]?.metrics[index] };
    });
    const observed = series.map(({ value }) => value).filter(Number.isFinite);
    const min = Math.min(0, ...observed);
    const max = Math.max(0, ...observed);
    const span = max - min || 1;
    const zero = -min / span;
    trials.setAttribute('aria-label', `${measure.label} by MAUS trial`);
    trials.replaceChildren(...series.map(({ trial, task, value }) => {
      const button = element('button', '', 'studio-trial-button');
      const number = String(trial).padStart(2, '0');
      const valueLabel = Number.isFinite(value) ? `${fixed(value, measure.digits)} ${measure.unit}` : 'Unavailable';
      button.type = 'button';
      button.dataset.trial = trial;
      button.setAttribute('aria-label', `Trial ${number}, ${task}, ${valueLabel}`);
      const track = element('span', '', 'studio-trial-track');
      track.setAttribute('aria-hidden', 'true');
      if (Number.isFinite(value)) {
        const bar = element('span', '', 'studio-trial-fill');
        bar.style.setProperty('--bar-base', `${100 * Math.min(zero, (value - min) / span)}%`);
        bar.style.setProperty('--bar-size', `${100 * Math.abs(value) / span}%`);
        track.append(bar);
      }
      button.append(element('span', `Trial ${number}`, 'studio-trial-label'),
        element('small', task), track, element('strong', fixed(value, measure.digits)));
      return button;
    }));
    find('studioMetricUnit').textContent = measure.unit ? `Units: ${measure.unit}` : '';
    showTrial();
  }

  function chooseChannel(id) {
    channel = id;
    const metrics = evidence.sensors[id].metrics;
    find('studioTrendName').textContent = `${names[id]} across trials`;
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.studioChannel === id));
    const previous = metric.value;
    metric.replaceChildren(...metrics.map(({ label }, index) => new Option(label, index)));
    if (previous && metrics[Number(previous)]) metric.value = previous;
    drawTrials();
  }

  for (const button of buttons) button.addEventListener('click', () => chooseChannel(button.dataset.studioChannel));
  participant.addEventListener('change', () => {
    selectedTrial = 1;
    drawTrials();
  });
  metric.addEventListener('change', drawTrials);
  trials.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-trial]');
    if (!button) return;
    selectedTrial = Number(button.dataset.trial);
    showTrial();
  });

  return {
    open(payload, subjects) {
      evidence = payload;
      if (!participant.options.length) {
        participant.replaceChildren(...subjects.map((subject) => new Option(subject, subject)));
      }
      root.hidden = false;
      chooseChannel(channel);
    },
  };
})();
