'use strict';

const datasetExplorer = (() => {
  const id = (name) => document.getElementById(name);
  const chooser = id('studySelect');
  const metric = id('studyMetric');
  const chart = id('studyPlot');
  const formatter = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
  const format = (value) => formatter.format(value);
  let studies = [];
  let study;

  function make(tag, text = '', className = '') {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function drawChart() {
    const measure = study.metrics.find((entry) => entry.id === metric.value);
    const groups = study.conditions.map(({ label, values }) => ({ label, ...values[measure.id] }));
    const low = Math.min(...groups.map(({ q1 }) => q1));
    const high = Math.max(...groups.map(({ q3 }) => q3));
    const span = high - low || 1;
    const x = (value) => 6 + 88 * (value - low) / span;
    const unit = measure.unit ? ` ${measure.unit}` : '';
    chart.setAttribute('aria-label', `${study.name} · ${measure.label} by condition`);
    chart.replaceChildren(...groups.map((group) => {
      const row = make('li', '', 'study-row');
      const label = make('div', '', 'study-row-label');
      label.append(make('strong', group.label), make('small', `${group.participants} participants · ${format(group.windows)} windows`));
      const plot = make('div', '', 'study-track');
      plot.setAttribute('aria-hidden', 'true');
      const range = make('span', '', 'study-range');
      range.style.left = `${x(group.q1)}%`;
      range.style.width = `${x(group.q3) - x(group.q1)}%`;
      const point = make('span', '', 'study-point');
      point.style.left = `${x(group.median)}%`;
      plot.append(range, point);
      const figures = make('div', '', 'study-figures');
      figures.append(make('strong', format(group.median) + unit),
        make('small', `IQR ${format(group.q1)}–${format(group.q3)}`));
      row.append(label, plot, figures);
      return row;
    }));
  }

  function selectStudy(value) {
    study = studies.find(({ id: key }) => key === value);
    if (!study) return;
    const metricId = metric.value;
    metric.replaceChildren(...study.metrics.map(({ id: name, label }) => new Option(label, name)));
    metric.value = study.metrics.some(({ id: name }) => name === metricId) ? metricId : study.metrics[0].id;
    id('studyName').textContent = study.name;
    id('studyDescription').textContent = study.description;
    id('studyPeople').textContent = format(study.participants);
    id('studyWindows').textContent = format(study.windows);
    id('studySource').href = study.source;
    id('studySource').textContent = `Open ${study.name} source ↗`;
    drawChart();
  }

  chooser.addEventListener('change', (event) => {
    if (event.target.name === 'study') {
      selectStudy(event.target.value);
      id('studyStatus').textContent = `${study.name} selected`;
    }
  });
  metric.addEventListener('change', () => {
    drawChart();
    id('studyStatus').textContent = `${study.name}: showing ${metric.selectedOptions[0].textContent}`;
  });

  return {
    open(payload) {
      if (studies.length) return;
      if (!Array.isArray(payload) || !payload.length) throw new Error('Dataset summaries are missing.');
      studies = payload;
      chooser.append(...studies.map((entry, index) => {
        const option = make('label', '', 'study-option');
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'study';
        radio.value = entry.id;
        radio.checked = index === 0;
        const label = make('span', '', 'study-option-text');
        label.append(make('strong', entry.name), make('small', entry.protocol));
        option.append(radio, label);
        return option;
      }));
      selectStudy(studies[0].id);
      id('studyContent').hidden = false;
      id('studyLoading').hidden = true;
    },
  };
})();
