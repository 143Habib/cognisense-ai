# Data directory

This directory contains derived research evidence and precomputed tables used by the dashboard.

- CSV/JSON files — precomputed features, out-of-fold predictions, cohort projections, modality metrics, quality summaries, and research evidence.
- `MAUS.zip` — optional local copy of the full original MAUS archive. It is intentionally excluded from Git by `.gitignore`; obtain it through the official dataset record if you have authorized access. Place it directly in this directory to enable raw waveform inspection.
- `maus_research_subset.zip` — optional local curated subset used by the legacy fingertip-PPG utility. It is intentionally excluded from the public repository.

The dashboard can display the saved evidence without either archive. Signal Studio needs an authorized original `MAUS.zip` archive for raw ECG, fingertip PPG, wrist PPG, and GSR/EDA waveform inspection.

## CLAS and WESAD

`study_summaries.json` contains cohort statistics from the project's event-marked research feature exports. The CLAS export contains 4,154 windows from 59 participants. The WESAD export contains 1,473 windows from 15 participants. The view uses 1,355 CLAS windows and 1,087 WESAD windows for the conditions shown, prior to per-measurement quality filtering. The upstream CLAS release covers 62 volunteers.

CLAS uses PPG-derived pulse rate and pulse interval RMSSD for baseline, math, IQ/logic, and Stroop. WESAD uses ECG-derived heart rate and RMSSD for baseline, induced stress, and amusement. Tonic skin conductance follows each feature export's units. The aggregation selects windows from 29 to 31 seconds in the named conditions, filters to quality-valid, finite, nonnegative measurements, and calculates a median for each person and condition. The public summary contains the median and interquartile range across those participant medians, with counts of participants and valid windows for each measurement.

These summaries are descriptive. The site's task-demand model and trial-level chat use MAUS.

Regenerate the summary from authorized local copies of the feature exports:

```sh
npm ci --ignore-scripts
node scripts/summarize-studies.mjs /path/to/windows_30s_clas.csv /path/to/windows_30s_wesad.csv
```

The summary contains aggregated values and counts. Keep source exports and per-participant data outside version control. See [dataset attribution](../DATASET_ATTRIBUTION.txt) for the original sources and licences.
