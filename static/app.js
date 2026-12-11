'use strict';

const byId = (id) => document.getElementById(id);
const navButtons = [...document.querySelectorAll('.nav button')];
const sections = [...document.querySelectorAll('.page')];
const sensorButtons = [...document.querySelectorAll('#modtabs button')];
const taskNames = ['0-back', '2-back', '3-back'];
const taskColors = ['#c7e37a', '#9ab9c5', '#d28b69'];
const sensorColors = { ecg: '#d28b69', fppg: '#c7e37a', wppg: '#9ab9c5', gsr: '#c5a5d8' };

const axis = { gridcolor: '#303b33', zerolinecolor: '#303b33', automargin: true };
const chartLayout = {
  paper_bgcolor: 'rgba(0,0,0,0)',
  plot_bgcolor: 'rgba(0,0,0,0)',
  font: { color: '#aeb5a8', family: 'Inter,system-ui,sans-serif', size: 12 },
  margin: { l: 48, r: 18, t: 24, b: 42 },
  legend: { orientation: 'h', x: 0, y: 1.02, yanchor: 'bottom' },
};
const plotConfig = {
  responsive: true,
  displaylogo: false,
  modeBarButtonsToRemove: ['lasso2d', 'select2d'],
};

const requests = new Map();
let chartLibrary;
let currentPage;
let pageVersion = 0;
let signal;
let signalRequest;
let signalChartVersion = 0;
let cohortChartVersion = 0;
let sensor = 'ecg';
let hasWebGL;

async function readJson(path, options) {
  const response = await fetch(path, options);
  if (!response.ok) {
    const details = await response.json().catch(() => ({}));
    throw new Error(details.error || `Request failed (${response.status})`);
  }
  return response.json();
}

function readEvidence(name) {
  if (!requests.has(name)) {
    const request = readJson(`/api/${name}.json`).catch((error) => {
      requests.delete(name);
      throw error;
    });
    requests.set(name, request);
  }
  return requests.get(name);
}

function loadPlotly() {
  if (!chartLibrary) {
    chartLibrary = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/static/plotly.min.js';
      script.onload = () => resolve(window.Plotly);
      script.onerror = () => {
        script.remove();
        reject(new Error('Could not load the chart library.'));
      };
      document.head.append(script);
    }).catch((error) => {
      chartLibrary = undefined;
      throw error;
    });
  }
  return chartLibrary;
}

function format(value, digits = 1) {
  return value == null ? '—' : Number(value).toFixed(digits);
}

function percent(value) {
  return value == null ? '—' : `${format(value * 100)}%`;
}

function renderRows(id, rows, columns, emptyMessage) {
  const body = byId(id);
  if (rows.length === 0) {
    const row = document.createElement('tr');
    const cell = row.insertCell();
    cell.colSpan = columns;
    cell.textContent = emptyMessage;
    body.replaceChildren(row);
    return;
  }
  body.replaceChildren(...rows.map((values) => {
    const row = document.createElement('tr');
    values.forEach((value) => { row.insertCell().textContent = value; });
    return row;
  }));
}

function chartMessage(id, message) {
  const chart = byId(id);
  if (chart._fullLayout) window.Plotly.purge(chart);
  chart.classList.add('chart-message', 'sub');
  chart.textContent = message;
}

async function drawPlot(id, traces, layout, stillActive) {
  const chart = byId(id);
  try {
    const plotly = await loadPlotly();
    if (!stillActive()) return;
    if (chart.classList.contains('chart-message')) chart.replaceChildren();
    chart.classList.remove('chart-message', 'sub');
    await plotly.react(chart, traces, layout, plotConfig);
    if (stillActive()) await plotly.Plots.resize(chart);
  } catch (error) {
    if (!stillActive()) return;
    throw error;
  }
}

async function showPlot(id, traces, layout, stillActive) {
  try {
    await drawPlot(id, traces, layout, stillActive);
  } catch {
    chartMessage(id, 'The chart could not be displayed. The saved values are available on this page.');
  }
}

function drawModelInspection(models, reference) {
  const select = byId('matrixModel');
  if (!select.options.length) {
    select.replaceChildren(...models.map(({ label }, index) => new Option(label, index)));
    const fusion = models.findIndex(({ label }) => label === 'All-sensor fusion');
    if (fusion >= 0) select.selectedIndex = fusion;
  }

  function renderMatrix() {
    const { confusion_matrix: matrix } = models[select.selectedIndex].binary;
    const labels = ['Low', 'Elevated'];
    byId('matrixRows').replaceChildren(...matrix.map((counts, actual) => {
      const row = document.createElement('tr');
      const label = document.createElement('th');
      label.scope = 'row';
      label.textContent = labels[actual];
      row.append(label);
      counts.forEach((count, predicted) => {
        const cell = row.insertCell();
        cell.textContent = count;
        cell.dataset.match = String(actual === predicted);
      });
      return row;
    }));
    const total = matrix.flat().reduce((sum, count) => sum + count, 0);
    byId('matrixSummary').textContent = `${matrix[0][0] + matrix[1][1]} of ${total} trials correctly classified.`;
  }

  select.onchange = renderMatrix;
  renderMatrix();
  byId('baselineBa').textContent = percent(reference.balanced_accuracy);
  byId('baselineAuc').textContent = format(reference.roc_auc, 3);
}

function drawModels(summary, stillActive) {
  const models = summary.model_comparison;
  drawModelInspection(models, summary.ppg_reference);
  renderRows('modelRows', models.map(({ label, n_features, binary }) => [
    label, n_features, percent(binary.accuracy), percent(binary.balanced_accuracy),
    percent(binary.macro_f1), format(binary.roc_auc, 3),
  ]));

  const names = models.map(({ label }) => label);
  const compact = byId('compareChart').clientWidth < 460;
  const shortNames = { 'Fingertip PPG': 'Finger<br>PPG', 'Wrist PPG': 'Wrist<br>PPG', 'GSR / EDA': 'GSR', 'IBI / HRV': 'IBI', 'All-sensor fusion': 'Fusion' };
  const chartNames = compact ? names.map((name) => shortNames[name] || name) : names;
  return showPlot('compareChart', [
    {
      x: names, y: models.map(({ binary }) => binary.balanced_accuracy * 100),
      type: 'bar', name: 'Balanced accuracy', marker: { color: '#c7e37a' },
      hovertemplate: '%{x}<br>Balanced accuracy %{y:.1f}%<extra></extra>',
    },
    {
      x: names, y: models.map(({ binary }) => binary.roc_auc == null ? null : binary.roc_auc * 100),
      type: 'scatter', mode: 'lines+markers', name: 'ROC-AUC × 100',
      line: { color: '#9ab9c5', width: 2 }, marker: { size: 8 },
      hovertemplate: '%{x}<br>ROC-AUC × 100 %{y:.1f}<extra></extra>',
    },
  ], {
    ...chartLayout,
    margin: { ...chartLayout.margin, l: compact ? 38 : 56, t: 52 },
    xaxis: {
      ...axis, type: 'category', tickvals: names, ticktext: chartNames,
      tickangle: 0, tickfont: { size: compact ? 10 : 12 },
    },
    yaxis: {
      ...axis, type: 'linear', range: [0, 100], dtick: 25, tickformat: 'd',
      title: { text: compact ? '' : 'Score on a 0–100 scale' },
    },
  }, stillActive);
}

function webGLAvailable() {
  if (hasWebGL === undefined) {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2') || canvas.getContext('webgl');
    hasWebGL = Boolean(context);
    context?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return hasWebGL;
}

async function drawCohort(stillActive) {
  const chartVersion = ++cohortChartVersion;
  const current = () => stillActive() && chartVersion === cohortChartVersion;
  const [projection, trials] = await Promise.all([readEvidence('pca'), readEvidence('trials')]);
  if (!current()) return;
  const participant = byId('subfilter').value;
  const task = byId('taskfilter').value;
  const rows = projection.filter((row) => (participant === 'all' || participant === row.subject) &&
    (task === 'all' || Number(task) === row.task_n));
  const predictions = new Map(trials.map((row) => [`${row.subject}/${row.trial}`, row]));
  renderRows('trialRows', rows.map((row) => {
    const prediction = predictions.get(`${row.subject}/${row.trial}`);
    return [
      row.subject, row.trial, row.task_condition, format(row.nasa_tlx),
      prediction?.predicted_group || '—', percent(prediction?.oof_score),
    ];
  }), 6, 'No trials match these filters.');
  byId('cohortCount').textContent = `${rows.length} of ${projection.length} trials`;
  byId('taskfilter').disabled = byId('subfilter').disabled = false;

  async function plotProjection(threeDimensions) {
    byId('projectionMode').textContent = threeDimensions ?
      'Drag to rotate the PC1, PC2 and PC3 projection.' : 'PC1 and PC2 projection (2D).';
    const traces = taskNames.map((name, index) => {
      const group = rows.filter((row) => row.task_condition === name);
      return {
        type: threeDimensions ? 'scatter3d' : 'scatter',
        mode: 'markers',
        name,
        x: group.map((row) => row.PC1),
        y: group.map((row) => row.PC2),
        ...(threeDimensions && { z: group.map((row) => row.PC3) }),
        text: group.map((row) => `Participant ${row.subject}<br>Trial ${row.trial}<br>NASA-TLX ${format(row.nasa_tlx)}`),
        hovertemplate: '%{text}<extra></extra>',
        marker: { size: threeDimensions ? 4 : 7, color: taskColors[index], opacity: 0.85 },
      };
    });
    const componentAxis = (text) => ({ title: { text }, type: 'linear', gridcolor: '#39443b', color: '#9a9e92' });
    const projectionLayout = threeDimensions ? {
      scene: { bgcolor: '#1a211d', xaxis: componentAxis('PC1'), yaxis: componentAxis('PC2'), zaxis: componentAxis('PC3') },
    } : {
      xaxis: { ...axis, type: 'linear', title: { text: 'PC1' } }, yaxis: { ...axis, type: 'linear', title: { text: 'PC2' } },
    };
    await drawPlot('pcaChart', traces, {
      ...chartLayout, ...projectionLayout, uirevision: threeDimensions ? '3d' : '2d',
      margin: { ...chartLayout.margin, t: 38 },
    }, current);
  }

  try {
    await plotProjection(webGLAvailable());
  } catch {
    if (!current()) return;
    hasWebGL = false;
    try {
      await plotProjection(false);
    } catch {
      if (current()) chartMessage('pcaChart', 'The projection could not be displayed. The filtered trial register is available below.');
    }
  }
}

function fillParticipants(summary) {
  if (byId('subject').options.length) return;
  for (const id of ['subject', 'subfilter']) {
    const select = byId(id);
    summary.subjects.forEach((subject) => select.add(new Option(subject, subject)));
  }
}

async function showSignalStudio(summary, stillActive) {
  const raw = summary.raw_dataset_available;
  byId('signalMode').textContent = raw ? 'Inspect 20-second recordings by participant, trial, and sensor.' :
    'Compare recorded MAUS trial measurements by participant and sensor.';
  byId('signalHosted').hidden = true;
  byId('signalLive').hidden = !raw;
  if (raw) {
    await loadSignal();
    return;
  }
  const evidence = await readEvidence('signal-evidence');
  if (stillActive()) signalStudio.open(evidence, summary.subjects);
}

async function drawSignal(record) {
  const channel = record.signals[sensor];
  const title = sensorButtons.find((button) => button.dataset.mod === sensor).textContent;
  const chartVersion = ++signalChartVersion;
  const stillActive = () => signal === record && chartVersion === signalChartVersion && currentPage === 'signals';
  byId('signalTitle').textContent = `${title} · Recorded waveform`;
  byId('signalSub').textContent = `Participant ${record.subject} · Trial ${record.trial} · ${record.context.task_condition} · Segment ${record.window} of 6`;
  byId('rate').textContent = `${channel.fs} Hz`;
  byId('samples').textContent = channel.samples.toLocaleString();
  byId('nasa').textContent = format(record.context.nasa_tlx_adjusted);
  byId('pred').textContent = record.context.fusion_prediction || '—';
  if (!channel.value.length) {
    chartMessage('signalChart', 'No samples are available for this channel and segment.');
    return;
  }
  try {
    await drawPlot('signalChart', [{
      x: channel.time.map((time) => time + record.start_seconds),
      y: channel.value,
      type: 'scatter',
      mode: 'lines',
      line: { color: sensorColors[sensor], width: 1.3 },
      hovertemplate: '%{x:.2f} s<br>%{y:.4f}<extra></extra>',
    }], {
      ...chartLayout, xaxis: { ...axis, type: 'linear', title: { text: 'Trial time (seconds)' } },
      yaxis: { ...axis, type: 'linear', title: { text: 'Native signal units' } }, showlegend: false,
    }, stillActive);
  } catch {
    if (stillActive()) chartMessage('signalChart', 'The waveform could not be displayed.');
  }
}

async function loadSignal() {
  signalRequest?.abort();
  signal = undefined;
  const request = new AbortController();
  signalRequest = request;
  const query = new URLSearchParams(['subject', 'trial', 'window'].map((id) => [id, byId(id).value]));
  byId('signalTitle').textContent = 'Recorded waveform';
  byId('signalSub').textContent = 'Loading the selected segment…';
  for (const id of ['rate', 'samples', 'nasa', 'pred']) byId(id).textContent = '—';
  chartMessage('signalChart', '');
  try {
    const record = await readJson(`/api/signal?${query}`, { signal: request.signal });
    if (request.signal.aborted || currentPage !== 'signals') return;
    signal = record;
    await drawSignal(record);
  } catch (error) {
    if (!request.signal.aborted) {
      byId('signalSub').textContent = `Unable to load this segment. ${error.message}`;
    }
  }
}

function routeFromHash() {
  const [page] = location.hash.slice(1).split('/');
  return navButtons.some((button) => button.dataset.page === page) ? page : 'overview';
}

function showError(message) {
  const error = byId('workspaceError');
  error.querySelector('[role="alert"]').textContent = message;
  error.hidden = false;
}

async function openPage(page, { focus = false, scroll = false } = {}) {
  currentPage = page;
  const version = ++pageVersion;
  const stillActive = () => pageVersion === version;
  if (page !== 'signals') {
    signalRequest?.abort();
  }
  byId('workspaceError').hidden = true;
  for (const section of sections) {
    const active = section.id === `p-${page}`;
    section.classList.toggle('active', active);
    section.hidden = !active;
  }
  if (page !== 'insights') insightWorkspace.pauseReplay();
  const button = navButtons.find((item) => item.dataset.page === page);
  document.title = page === 'overview' ? 'CogniSense AI — Workload and Physiology' :
    `${byId(`p-${page}`).querySelector('h1').textContent} | CogniSense AI`;
  for (const item of navButtons) {
    item.classList.toggle('active', item === button);
    if (item === button) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  if (scroll) window.scrollTo({ top: 0, behavior: 'instant' });
  if (focus) byId(`p-${page}`).focus({ preventScroll: true });

  try {
    const needsStudies = page === 'overview' || page === 'datasets';
    if (needsStudies) {
      const status = byId(page === 'overview' ? 'overviewLoading' : 'studyLoading');
      const populated = page === 'overview' ? byId('overviewStudies').children.length : !byId('studyContent').hidden;
      status.hidden = Boolean(populated);
    }
    const [summary, studies, signalEvidence] = await Promise.all([
      readEvidence('summary'), needsStudies ? readEvidence('study-summaries') : undefined,
      needsStudies ? readEvidence('signal-evidence') : undefined,
    ]);
    if (!stillActive()) return;
    byId('sessionLabel').textContent = summary.hosted ? 'Research demo' : 'Local workspace';
    fillParticipants(summary);
    if (page === 'overview') datasetExplorer.overview(summary, studies, signalEvidence);
    if (page === 'datasets') datasetExplorer.open(summary, studies, signalEvidence, location.hash.split('/')[1]);
    if (page === 'signals') await showSignalStudio(summary, stillActive);
    if (page === 'cohort') await drawCohort(stillActive);
    if (page === 'models') await drawModels(summary, stillActive);
    if (page === 'insights') {
      const evidence = await readEvidence('signal-evidence');
      if (stillActive()) insightWorkspace.open(evidence, summary.subjects);
    }
  } catch {
    if (stillActive()) {
      byId('overviewLoading').hidden = true;
      byId('studyLoading').hidden = true;
      showError('Could not load the data.');
    }
  }
}

navButtons.forEach((button) => button.addEventListener('click', (event) => {
  const page = button.dataset.page;
  if (currentPage === page) {
    window.scrollTo({ top: 0, behavior: 'instant' });
    return;
  }
  history.pushState(null, '', `#${page}`);
  openPage(page, { scroll: true, focus: event.detail === 0 });
}));
window.addEventListener('hashchange', () => {
  const page = routeFromHash();
  if (currentPage !== page || page === 'datasets') openPage(page, { scroll: true });
});
byId('retry').addEventListener('click', () => openPage(currentPage));
document.querySelector('.skip-link').addEventListener('click', (event) => {
  event.preventDefault();
  byId('main-content').focus();
});

for (const id of ['subject', 'trial', 'window']) byId(id).addEventListener('change', loadSignal);
for (const id of ['taskfilter', 'subfilter']) byId(id).addEventListener('change', () => {
  const version = pageVersion;
  drawCohort(() => version === pageVersion).catch(() => {
    if (version === pageVersion) showError('The cohort data could not be loaded.');
  });
});
sensorButtons.forEach((button) => button.addEventListener('click', () => {
  sensor = button.dataset.mod;
  for (const item of sensorButtons) {
    item.classList.toggle('active', item === button);
    item.setAttribute('aria-pressed', String(item === button));
  }
  if (signal) drawSignal(signal);
}));

openPage(routeFromHash());
