'use strict';

const signalStudio = (() => {
  const duration = 12;
  const resolution = 100;
  const find = (id) => document.getElementById(id);
  const root = find('signalHosted');
  const canvas = find('studioCanvas');
  const context = canvas.getContext('2d');
  const slider = find('studioTime');
  const play = find('studioPlay');
  const participant = find('studioParticipant');
  const trial = find('studioTrial');
  const buttons = [...root.querySelectorAll('[data-studio-channel]')];
  const gaussian = (x, center, spread) => Math.exp(-0.5 * ((x - center) / spread) ** 2);

  const examples = {
    ecg: {
      label: 'ECG',
      color: '#d28b69',
      caption: 'Spot the QRS complexes marking each heartbeat.',
      point(time) {
        const cycle = (time * 1.2 + 0.017 * Math.sin(time * 2.1)) % 1;
        return -0.26 + 0.15 * gaussian(cycle, 0.24, 0.042) -
          0.18 * gaussian(cycle, 0.386, 0.013) + 1.12 * gaussian(cycle, 0.421, 0.014) -
          0.32 * gaussian(cycle, 0.455, 0.016) + 0.29 * gaussian(cycle, 0.69, 0.075) +
          0.021 * Math.sin(time * 3.7);
      },
    },
    fppg: {
      label: 'Fingertip PPG',
      color: '#c7e37a',
      caption: 'Track the sharp rise and secondary bump of each optical pulse.',
      point(time) {
        const cycle = (time * 1.2 + 0.014 * Math.sin(time * 1.7)) % 1;
        return -0.65 + 1.34 * gaussian(cycle, 0.28, 0.095) +
          0.52 * gaussian(cycle, 0.49, 0.10) + 0.20 * gaussian(cycle, 0.66, 0.075) +
          0.05 * Math.sin(time * 1.8);
      },
    },
    wppg: {
      label: 'Wrist PPG',
      color: '#9ab9c5',
      caption: 'Follow each wrist pulse through a small simulated motion artifact.',
      point(time) {
        const cycle = (time * 1.2 + 0.016 * Math.sin(time * 2.2)) % 1;
        const artifact = gaussian(time, 7.0, 0.63) * Math.sin(time * 19);
        return -0.57 + 1.13 * gaussian(cycle, 0.32, 0.12) +
          0.49 * gaussian(cycle, 0.54, 0.12) + 0.11 * Math.sin(time * 2.4) + 0.20 * artifact;
      },
    },
    gsr: {
      label: 'GSR / EDA',
      color: '#c5a5d8',
      caption: 'Observe the slower skin-conductance responses rise and decay.',
      point(time) {
        return [1.6, 4.4, 8.1].reduce((level, onset, index) => {
          const elapsed = Math.max(0, time - onset);
          return level + [0.76, 0.93, 0.67][index] *
            (Math.exp(-elapsed / 2.0) - Math.exp(-elapsed / 0.28));
        }, -0.51 + 0.042 * time + 0.012 * Math.sin(time * 7));
      },
    },
  };

  const samples = Object.fromEntries(Object.entries(examples).map(([id, example]) => [
    id, Array.from({ length: duration * resolution + 1 }, (_, index) => example.point(index / resolution)),
  ]));

  let channel = 'ecg';
  let evidence;
  let position = 0;
  let frame = null;
  let previousFrame = null;
  let width = 0;
  let height = 0;

  function plotBounds() {
    return { left: 37, right: width - 14, top: 12, bottom: height - 32 };
  }

  function draw() {
    if (!context || !width || root.hidden) return;
    const { left, right, top, bottom } = plotBounds();
    const x = (time) => left + (right - left) * time / duration;
    const y = (value) => top + (bottom - top) * (1 - value) / 2;
    context.clearRect(0, 0, width, height);
    context.font = '11px system-ui, sans-serif';
    context.lineWidth = 1;
    context.fillStyle = '#9a9e92';

    for (const value of [-1, -0.5, 0, 0.5, 1]) {
      context.strokeStyle = value === 0 ? '#465244' : '#303b33';
      context.beginPath();
      context.moveTo(left, y(value));
      context.lineTo(right, y(value));
      context.stroke();
      context.textAlign = 'right';
      context.textBaseline = 'middle';
      context.fillText(String(value), left - 8, y(value));
    }

    const tickStep = width < 395 ? 3 : 2;
    for (let tick = 0; tick <= duration; tick += tickStep) {
      context.strokeStyle = '#303b33';
      context.beginPath();
      context.moveTo(x(tick), top);
      context.lineTo(x(tick), bottom);
      context.stroke();
      context.textAlign = tick === duration ? 'right' : 'center';
      context.textBaseline = 'top';
      context.fillText(tick === duration ? `${tick} s` : String(tick), x(tick), bottom + 9);
    }

    const trace = samples[channel];
    const color = examples[channel].color;
    const cursor = x(position);
    const sample = trace[Math.round(position * resolution)];

    context.fillStyle = '#c7e37a09';
    context.fillRect(left, top, cursor - left, bottom - top);
    context.strokeStyle = color;
    context.lineWidth = 1.8;
    context.lineJoin = 'round';
    context.beginPath();
    context.moveTo(left, y(trace[0]));
    for (let i = 1; i < trace.length; i++) context.lineTo(x(i / resolution), y(trace[i]));
    context.stroke();

    context.strokeStyle = '#e7e0cd';
    context.lineWidth = 1;
    context.setLineDash([3, 4]);
    context.beginPath();
    context.moveTo(cursor, top);
    context.lineTo(cursor, bottom);
    context.stroke();
    context.setLineDash([]);
    context.beginPath();
    context.arc(cursor, y(sample), 4, 0, Math.PI * 2);
    context.fillStyle = color;
    context.fill();
    context.stroke();
  }

  function resizeCanvas() {
    if (!context || root.hidden || !canvas.clientWidth) return;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    context.setTransform(density, 0, 0, density, 0, 0);
    draw();
  }

  function seek(seconds) {
    position = Math.min(duration, Math.max(0, seconds));
    slider.value = position;
    find('studioClock').value = `${position.toFixed(1)} / ${duration.toFixed(1)} s`;
    draw();
  }

  function pause() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = previousFrame = null;
    play.textContent = 'Play';
  }

  function animate(timestamp) {
    if (previousFrame !== null) seek(position + (timestamp - previousFrame) / 1000);
    if (position === duration) {
      pause();
      return;
    }
    previousFrame = timestamp;
    frame = requestAnimationFrame(animate);
  }

  function showTrial() {
    if (!evidence) return;
    const record = evidence.trials[`${participant.value}/${trial.value}`];
    const sensor = evidence.sensors[channel];
    const measured = record?.channels[channel];
    const saved = (value, digits) => value == null ? '—' : Number(value).toFixed(digits);
    find('studioTask').textContent = record?.task ?? 'Unavailable';
    find('studioNasa').textContent = saved(record?.nasa, 1);
    find('studioSource').textContent = sensor.source;
    find('studioActual').textContent = record?.group ?? '—';
    find('studioPrediction').textContent = record?.prediction ?? '—';

    const stats = [
      ['Trial coverage', saved(measured?.coverage, 1), '%'],
      ['Recorded samples', measured?.samples?.toLocaleString() ?? '—', ''],
      ...sensor.metrics.map(({ label, unit, digits }, index) => [
        label, saved(measured?.metrics[index], digits), unit,
      ]),
    ];
    find('studioMetrics').replaceChildren(...stats.map(([label, value, unit]) => {
      const card = document.createElement('div');
      card.className = 'studio-stat';
      const name = document.createElement('span');
      name.textContent = label;
      const measure = document.createElement('strong');
      measure.textContent = value;
      if (unit && value !== '—') {
        const suffix = document.createElement('small');
        suffix.textContent = unit;
        measure.append(suffix);
      }
      card.append(name, measure);
      return card;
    }));
  }

  function chooseChannel(id) {
    channel = id;
    const { label, color, caption } = examples[id];
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.studioChannel === id));
    find('studioWaveform').style.setProperty('--trace', color);
    find('studioWaveTitle').textContent = `${label} waveform`;
    find('studioScopeLabel').textContent = label;
    find('studioWaveCaption').textContent = caption;
    canvas.setAttribute('aria-label', `Simulated ${duration}-second ${label} waveform`);
    showTrial();
    draw();
  }

  play.addEventListener('click', () => {
    if (frame !== null) {
      pause();
      return;
    }
    if (position === duration) seek(0);
    play.textContent = 'Pause';
    frame = requestAnimationFrame(animate);
  });
  find('studioReset').addEventListener('click', () => { pause(); seek(0); });
  slider.addEventListener('input', () => seek(Number(slider.value)));
  canvas.addEventListener('pointerdown', (event) => {
    const { left, right } = plotBounds();
    seek((event.clientX - canvas.getBoundingClientRect().left - left) * duration / (right - left));
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

  for (const button of buttons) button.addEventListener('click', () => chooseChannel(button.dataset.studioChannel));
  participant.addEventListener('change', showTrial);
  trial.addEventListener('change', showTrial);
  new ResizeObserver(resizeCanvas).observe(canvas);

  return {
    open(payload, subjects) {
      evidence = payload;
      if (!participant.options.length) {
        participant.replaceChildren(...subjects.map((subject) => new Option(subject, subject)));
        trial.replaceChildren(...Array.from({ length: 6 }, (_, index) => {
          const number = index + 1;
          return new Option(`Trial ${String(number).padStart(2, '0')}`, number);
        }));
      }
      root.hidden = false;
      chooseChannel(channel);
      resizeCanvas();
    },
    pause,
  };
})();
