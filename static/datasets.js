'use strict';

const datasetExplorer = (() => {
  const id = (name) => document.getElementById(name);
  const chooser = id('studySelect');
  const metric = id('studyMetric');
  const chart = id('studyPlot');
  const formatter = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
  const format = (value) => formatter.format(value);
  let studies;
  let study;

  function make(tag, text = '', className = '') {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function meanAndSpread(values) {
    const count = values.length;
    const mean = count ? values.reduce((total, value) => total + value, 0) / count : null;
    const deviation = count > 1 ? Math.sqrt(values.reduce((total, value) => total + (value - mean) ** 2, 0) / (count - 1)) : null;
    return spread(mean, deviation, count);
  }

  function spread(mean, std, count) {
    return { value: mean, low: mean - (std ?? 0), high: mean + (std ?? 0), std, observations: count };
  }

  function catalogue(summary, payload, evidence) {
    if (studies) return studies;
    if (!Array.isArray(payload) || !payload.length || !summary.nasa_by_task.length) {
      throw new Error('Study summaries are missing.');
    }

    const conditions = summary.nasa_by_task;
    const trials = Object.values(evidence.trials);
    const participants = summary.subjects.length;
    studies = [{
      id: 'maus',
      name: 'MAUS',
      protocol: 'Memory tasks',
      description: 'Self-reported workload during three N-back task conditions.',
      source: 'https://doi.org/10.21227/q4td-yd35',
      participants,
      observations: conditions.reduce((sum, row) => sum + row.count, 0),
      observationLabel: 'trials',
      isMean: true,
      metrics: [
        { id: 'nasa', label: 'Adjusted NASA-TLX', unit: 'points' },
        { id: 'ecg', label: 'ECG heart rate', unit: 'bpm' },
        { id: 'fppg', label: 'Fingertip PPG pulse rate', unit: 'bpm' },
      ],
      conditions: conditions.map(({ task, mean, std, count }) => ({
        label: task,
        values: {
          nasa: spread(mean, std, count),
          ...Object.fromEntries(['ecg', 'fppg'].map((sensor) => [sensor, meanAndSpread(
            trials.filter((trial) => trial.task === task).map((trial) => trial.channels[sensor]?.metrics[0]).filter(Number.isFinite),
          )])),
        },
      })),
    }, ...payload.map((entry) => ({
      ...entry,
      observations: entry.windows,
      observationLabel: 'windows',
    }))];
    return studies;
  }

  function valuesFor(entry, measure) {
    return entry.conditions.map(({ label, values }) => {
      const stats = values[measure.id];
      if (entry.isMean) return { label, ...stats };
      const { median, q1, q3, participants, windows } = stats;
      return { label, value: median, low: q1, high: q3, participants, observations: windows };
    });
  }

  function measureValue(measure, value) {
    if (!Number.isFinite(value)) return 'Unavailable';
    return format(value) + (measure.unit ? ` ${measure.unit}` : '');
  }

  function drawChart() {
    const measure = study.metrics.find((entry) => entry.id === metric.value);
    const groups = valuesFor(study, measure);
    const observed = groups.filter(({ value }) => Number.isFinite(value));
    const low = observed.length ? Math.min(...observed.map((group) => group.low)) : 0;
    const high = observed.length ? Math.max(...observed.map((group) => group.high)) : 0;
    const span = high - low || 1;
    const x = (value) => 6 + 88 * (value - low) / span;
    chart.setAttribute('aria-label', `${study.name} · ${measure.label} by condition`);
    chart.replaceChildren(...groups.map((group) => {
      const row = make('li', '', 'study-row');
      const label = make('div', '', 'study-row-label');
      const coverage = group.participants ? `${group.participants} participants · ` : '';
      label.append(make('strong', group.label),
        make('small', `${coverage}${format(group.observations)} ${study.observationLabel}`));
      const plot = make('div', '', 'study-track');
      plot.setAttribute('aria-hidden', 'true');
      const range = make('span', '', 'study-range');
      range.style.left = `${x(group.low)}%`;
      range.style.width = `${x(group.high) - x(group.low)}%`;
      const point = make('span', '', 'study-point');
      point.style.left = `${x(group.value)}%`;
      if (Number.isFinite(group.value)) plot.append(range, point);
      const figures = make('div', '', 'study-figures');
      const spread = study.isMean ? (group.std == null ? '' : `SD ${format(group.std)}`)
        : `IQR ${format(group.low)}–${format(group.high)}`;
      figures.append(make('strong', measureValue(measure, group.value)), make('small', spread));
      row.append(label, plot, figures);
      return row;
    }));
  }

  function selectStudy(value) {
    study = studies.find(({ id: key }) => key === value) ?? studies[0];
    chooser.querySelector(`[value="${study.id}"]`).checked = true;
    const previousMetric = metric.value;
    metric.replaceChildren(...study.metrics.map(({ id: key, label }) => new Option(label, key)));
    metric.value = study.metrics.some(({ id: key }) => key === previousMetric) ? previousMetric : study.metrics[0].id;
    id('studyName').textContent = study.name;
    id('studyDescription').textContent = study.description;
    id('studyPeople').textContent = format(study.participants);
    id('studyWindows').textContent = format(study.observations);
    id('studyObservationLabel').textContent = study.isMean ? 'Trials' : 'Windows (about 30 s)';
    id('studySource').href = study.source;
    id('studySource').textContent = `${study.name} source ↗`;
    id('studyCenter').textContent = study.isMean ? 'Mean' : 'Median';
    id('studySpread').textContent = study.isMean ? 'Mean ± standard deviation' : 'Middle 50% (IQR)';
    id('studyMethod').textContent = study.isMean ? 'Points show the mean for each N-back condition.'
      : 'Each participant contributes one median per condition.';
    id('studyScope').textContent = study.isMean ? 'N-back identifies the memory task condition.'
      : 'Counts reflect available measurements after quality filtering. Skin conductance uses the feature export’s units.';
    drawChart();
  }

  function overviewCard(entry) {
    const card = make('article', '', `overview-study study-${entry.id}`);
    const head = make('div', '', 'overview-study-head');
    const name = make('div');
    name.append(make('h3', entry.name), make('p', entry.protocol, 'sub'));
    const link = make('a', 'Explore ↗', 'study-source');
    link.href = `#datasets/${entry.id}`;
    link.setAttribute('aria-label', `Explore ${entry.name}`);
    head.append(name, link);

    const count = make('p', `${entry.participants} participants · ${format(entry.observations)} ${entry.observationLabel}`, 'overview-study-count');
    const label = make('label', `${entry.name} measurement`, 'studio-sr');
    label.htmlFor = `overview-${entry.id}-metric`;
    const picker = make('select', '', 'overview-study-select');
    picker.id = label.htmlFor;
    picker.replaceChildren(...entry.metrics.map(({ id: key, label: text }) => new Option(text, key)));
    const rows = make('ul', '', 'overview-study-plot');
    const method = make('small', entry.isMean ? 'Mean per task condition' : 'Median across participants', 'overview-study-method');
    const update = () => {
      const measure = entry.metrics.find(({ id: key }) => key === picker.value);
      const groups = valuesFor(entry, measure);
      const max = Math.max(...groups.map(({ value }) => value), 1);
      rows.setAttribute('aria-label', `${entry.name} · ${measure.label}`);
      rows.replaceChildren(...groups.map(({ label: condition, value }) => {
        const row = make('li');
        const track = make('div', '', 'overview-study-track');
        track.setAttribute('aria-hidden', 'true');
        track.style.setProperty('--bar-fill', `${Math.max(0, value / max) * 100}%`);
        row.append(make('span', condition), make('strong', measureValue(measure, value)), track);
        return row;
      }));
    };
    picker.addEventListener('change', update);
    update();
    card.append(head, count, label, picker, rows, method);
    return card;
  }

  chooser.addEventListener('change', (event) => {
    if (event.target.name !== 'study') return;
    selectStudy(event.target.value);
    history.replaceState(null, '', `#datasets/${study.id}`);
    id('studyStatus').textContent = `${study.name} selected`;
  });
  metric.addEventListener('change', () => {
    drawChart();
    id('studyStatus').textContent = `${study.name}: showing ${metric.selectedOptions[0].textContent}`;
  });

  return {
    overview(summary, payload, evidence) {
      const container = id('overviewStudies');
      if (container.children.length) return;
      container.append(...catalogue(summary, payload, evidence).map(overviewCard));
      id('overviewLoading').hidden = true;
    },
    open(summary, payload, evidence, selected) {
      const entries = catalogue(summary, payload, evidence);
      if (!chooser.querySelector('input')) {
        chooser.append(...entries.map((entry) => {
          const option = make('label', '', 'study-option');
          const radio = document.createElement('input');
          radio.type = 'radio';
          radio.name = 'study';
          radio.value = entry.id;
          const label = make('span', '', 'study-option-text');
          label.append(make('strong', entry.name), make('small', entry.protocol));
          option.append(radio, label);
          return option;
        }));
      }
      selectStudy(selected || study?.id);
      id('studyContent').hidden = false;
      id('studyLoading').hidden = true;
    },
  };
})();
