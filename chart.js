/**
 * AI Master Dashboard — Inline SVG Usage Chart (chart.js)
 * Hand-written classic script rendering a calm Daily / Weekly bar chart
 * from the existing usageLog in localStorage. No chart library, no canvas,
 * zero innerHTML. Strictly separates tokens and requests.
 */

(() => {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const API = () => window.AIDashboard;
  const t = (key, fallback) => (window.I18nModule ? window.I18nModule.t(key, fallback) : fallback);

  let selectedRange = 'daily'; // 'daily' (7d) | 'weekly' (4w)
  let selectedUnit = 'tokens'; // 'tokens' | 'requests'
  let unitInitialized = false;

  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs).forEach((key) => {
      el.setAttribute(key, String(attrs[key]));
    });
    return el;
  }

  function getLocale() {
    const lang = window.I18nModule && typeof window.I18nModule.getLang === 'function'
      ? window.I18nModule.getLang()
      : 'en';
    return lang === 'hinglish' ? 'en-IN' : undefined;
  }

  function formatInt(num) {
    const api = API();
    if (api && typeof api.formatNumber === 'function') return api.formatNumber(num);
    try {
      return new Intl.NumberFormat(getLocale()).format(Math.round(Number(num) || 0));
    } catch (_) {
      return String(Math.round(Number(num) || 0));
    }
  }

  function formatAxisNumber(num) {
    const n = Math.round(Number(num) || 0);
    if (n >= 1000000) return `${(n / 1000000).toFixed(n % 1000000 === 0 ? 0 : 1)}M`;
    if (n >= 10000) return `${Math.round(n / 1000)}K`;
    if (n >= 1000) return `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}K`;
    return formatInt(n);
  }

  function getEntryUnit(entry, api) {
    const pool = api && typeof api.findPool === 'function' ? api.findPool(entry.poolId) : null;
    return pool && pool.quotaUnit === 'requests' ? 'requests' : 'tokens';
  }

  function getEntryAmount(entry) {
    if (typeof entry.units === 'number' && Number.isFinite(entry.units)) {
      return Math.max(0, entry.units);
    }
    return Math.max(0, Number(entry.tokensEstimated) || 0);
  }

  function startOfLocalDay(epochMs) {
    const d = new Date(epochMs);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  function buildBuckets(usageLog, range, unit, nowMs) {
    const api = API();
    const locale = getLocale();
    const todayStart = startOfLocalDay(nowMs);
    const dayMs = 24 * 60 * 60 * 1000;

    const buckets = [];
    if (range === 'weekly') {
      const dateFmt = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' });
      for (let i = 3; i >= 0; i -= 1) {
        const endExclusive = todayStart + dayMs - i * 7 * dayMs;
        const start = endExclusive - 7 * dayMs;
        buckets.push({
          start,
          end: endExclusive,
          label: dateFmt.format(new Date(start)),
          fullLabel: `${dateFmt.format(new Date(start))} – ${dateFmt.format(new Date(endExclusive - dayMs))}`,
          value: 0,
          count: 0,
        });
      }
    } else {
      const dayFmt = new Intl.DateTimeFormat(locale, { weekday: 'short' });
      const fullFmt = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', weekday: 'short' });
      for (let i = 6; i >= 0; i -= 1) {
        const start = todayStart - i * dayMs;
        const end = start + dayMs;
        buckets.push({
          start,
          end,
          label: dayFmt.format(new Date(start)),
          fullLabel: fullFmt.format(new Date(start)),
          value: 0,
          count: 0,
        });
      }
    }

    const list = Array.isArray(usageLog) ? usageLog : [];
    let totalValue = 0;
    let totalEntries = 0;

    for (let i = 0; i < list.length; i += 1) {
      const entry = list[i];
      if (!entry || typeof entry.ts !== 'number') continue;
      if (getEntryUnit(entry, api) !== unit) continue;

      for (let b = 0; b < buckets.length; b += 1) {
        const bucket = buckets[b];
        if (entry.ts >= bucket.start && entry.ts < bucket.end) {
          const amt = getEntryAmount(entry);
          bucket.value += amt;
          bucket.count += 1;
          totalValue += amt;
          totalEntries += 1;
          break;
        }
      }
    }

    return { buckets, totalValue, totalEntries };
  }

  function makeSegmentGroup(options, activeValue, ariaLabel, onSelect) {
    const group = document.createElement('div');
    group.className = 'ds-seg';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', ariaLabel);

    options.forEach(([val, label]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ds-seg-btn';
      btn.textContent = label;
      btn.setAttribute('aria-pressed', val === activeValue ? 'true' : 'false');
      if (val === activeValue) btn.classList.add('is-active');
      btn.addEventListener('click', () => {
        if (val === activeValue) return;
        onSelect(val);
      });
      group.appendChild(btn);
    });

    return group;
  }

  function buildChartSvg(buckets, unitWord, summaryText) {
    const width = 360;
    const height = 148;
    const padLeft = 40;
    const padRight = 10;
    const padTop = 12;
    const padBottom = 26;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const maxRaw = buckets.reduce((acc, b) => (b.value > acc ? b.value : acc), 0);
    const maxVal = maxRaw <= 0 ? 1 : maxRaw;

    const svg = svgEl('svg', {
      viewBox: `0 0 ${width} ${height}`,
      class: 'ds-chart-svg',
      role: 'img',
      'aria-label': summaryText,
    });

    const defs = svgEl('defs');
    const barGrad = svgEl('linearGradient', {
      id: 'ds-chart-bar-grad',
      x1: '0',
      y1: '1',
      x2: '0',
      y2: '0',
    });
    barGrad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': '#9dd6ad' }));
    barGrad.appendChild(svgEl('stop', { offset: '55%', 'stop-color': '#8ab4f8' }));
    barGrad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': '#d7aefb' }));
    defs.appendChild(barGrad);
    svg.appendChild(defs);

    // 3 light horizontal gridlines: top (max), mid (50%), base (0)
    const ticks = [
      { ratio: 1, val: maxRaw > 0 ? maxRaw : 0 },
      { ratio: 0.5, val: maxRaw > 0 ? Math.round(maxRaw / 2) : 0 },
      { ratio: 0, val: 0 },
    ];

    ticks.forEach((tick) => {
      const y = Math.round((padTop + plotH * (1 - tick.ratio)) * 10) / 10;
      svg.appendChild(
        svgEl('line', {
          x1: padLeft,
          y1: y,
          x2: width - padRight,
          y2: y,
          class: tick.ratio === 0 ? 'ds-chart-baseline' : 'ds-chart-gridline',
        })
      );

      if (tick.ratio === 0 || maxRaw > 0) {
        const label = svgEl('text', {
          x: padLeft - 6,
          y: y + 3.5,
          'text-anchor': 'end',
          class: 'ds-chart-axis-text',
        });
        label.textContent = tick.ratio === 0 ? '0' : formatAxisNumber(tick.val);
        svg.appendChild(label);
      }
    });

    // Bars
    const slotW = plotW / buckets.length;
    const barW = Math.min(36, Math.max(14, Math.floor(slotW * 0.56)));

    buckets.forEach((bucket, idx) => {
      const cx = padLeft + slotW * idx + slotW / 2;
      const x = Math.round((cx - barW / 2) * 10) / 10;

      if (bucket.value > 0) {
        const rawH = (bucket.value / maxVal) * plotH;
        const barH = Math.max(4, Math.round(rawH * 10) / 10);
        const y = Math.round((padTop + plotH - barH) * 10) / 10;
        const rect = svgEl('rect', {
          x,
          y,
          width: barW,
          height: barH,
          rx: 4,
          ry: 4,
          class: 'ds-chart-bar',
        });
        const tip = svgEl('title');
        tip.textContent = `${bucket.fullLabel}: ${formatInt(bucket.value)} ${unitWord} (${bucket.count} ${bucket.count === 1 ? 'entry' : 'entries'})`;
        rect.appendChild(tip);
        svg.appendChild(rect);
      } else {
        const zeroRect = svgEl('rect', {
          x,
          y: padTop + plotH - 2,
          width: barW,
          height: 2,
          rx: 1,
          ry: 1,
          class: 'ds-chart-bar-empty',
        });
        svg.appendChild(zeroRect);
      }

      const xLbl = svgEl('text', {
        x: Math.round(cx * 10) / 10,
        y: height - 8,
        'text-anchor': 'middle',
        class: 'ds-chart-axis-text',
      });
      xLbl.textContent = bucket.label;
      svg.appendChild(xLbl);
    });

    return svg;
  }

  function render(host, usageLog, options = {}) {
    if (!host) return;
    const api = API();
    const list = Array.isArray(usageLog) ? usageLog : [];

    // Default unit to 'requests' only on first render if all entries are request entries
    if (!unitInitialized && list.length > 0) {
      let tokCount = 0;
      let reqCount = 0;
      list.forEach((entry) => {
        if (getEntryUnit(entry, api) === 'requests') reqCount += 1;
        else tokCount += 1;
      });
      if (tokCount === 0 && reqCount > 0) {
        selectedUnit = 'requests';
      }
      unitInitialized = true;
    }

    host.textContent = '';

    const card = document.createElement('section');
    card.className = 'ds-chart-card';
    card.setAttribute('aria-label', t('chartTitle', 'Usage summary'));

    // Header row: title + segmented controls
    const head = document.createElement('div');
    head.className = 'ds-chart-head';

    const controls = document.createElement('div');
    controls.className = 'ds-chart-controls';

    const rangeSeg = makeSegmentGroup(
      [
        ['daily', t('chartDaily', 'Daily')],
        ['weekly', t('chartWeekly', 'Weekly')],
      ],
      selectedRange,
      'Chart timeframe',
      (nextRange) => {
        selectedRange = nextRange;
        render(host, usageLog, options);
      }
    );

    const unitSeg = makeSegmentGroup(
      [
        ['tokens', t('chartTokens', 'Tokens')],
        ['requests', t('chartRequests', 'Requests')],
      ],
      selectedUnit,
      'Chart unit',
      (nextUnit) => {
        selectedUnit = nextUnit;
        unitInitialized = true;
        render(host, usageLog, options);
      }
    );

    controls.appendChild(rangeSeg);
    controls.appendChild(unitSeg);
    head.appendChild(controls);
    card.appendChild(head);

    const nowMs = typeof options.nowMs === 'number' ? options.nowMs : Date.now();
    const { buckets, totalValue, totalEntries } = buildBuckets(list, selectedRange, selectedUnit, nowMs);

    const periodLabel = selectedRange === 'weekly'
      ? t('chartLast4Weeks', 'Last 4 weeks')
      : t('chartLast7Days', 'Last 7 days');
    const unitWord = selectedUnit === 'requests' ? 'requests' : 'tokens';
    const unitSingular = selectedUnit === 'requests' ? 'request' : 'token';
    const entryWord = totalEntries === 1 ? 'entry' : 'entries';

    const summaryText = totalEntries === 0
      ? `${periodLabel}: no ${unitSingular} entries logged yet.`
      : `${periodLabel}: ${formatInt(totalValue)} ${totalValue === 1 ? unitSingular : unitWord} across ${formatInt(totalEntries)} ${entryWord}.`;

    const summary = document.createElement('p');
    summary.className = 'ds-chart-summary';
    summary.textContent = summaryText;
    card.appendChild(summary);

    const chartWrap = document.createElement('div');
    chartWrap.className = 'ds-chart-wrap';
    chartWrap.appendChild(buildChartSvg(buckets, unitWord, summaryText));
    card.appendChild(chartWrap);

    host.appendChild(card);
  }

  window.UsageChartModule = {
    render,
  };
})();
