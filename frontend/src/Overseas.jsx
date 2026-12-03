import { useEffect, useMemo, useRef, useState } from 'react';
import { ChartFrame, Metric, useChart, useResource } from './charts.js';
import './overseas.css';

const API = '/api/futures/v1/observation/macro/';
const BLUE = '#1f3f68', GRID = '#eef0f3', GRAY = '#9aa6b5';
const TACO_FIELDS = [
  ['标普回撤', '#d2a256'], ['10Y', '#5c85b2'], ['CPI Nowcast', '#4e9888'],
  ['净支持率', '#8e7bb4'], ['VIX', '#bcc5d0'],
];
const currentView = () => new URLSearchParams(location.search).get('view') === 'fed' ? 'fed' : 'taco';
const number = (value, signed = false) => value == null ? '—' : (signed && value > 0 ? '+' : '') + value.toFixed(2);
const direction = value => value > 0 ? 'up' : value < 0 ? 'down' : '';
const markerLine = (axis, value, color, type = 'solid', label) => ({
  [axis]: value, lineStyle: { color, type, width: 1 },
  label: label ? { show: true, formatter: label, position: 'end', distance: 3, fontSize: 10, color: '#a56864',
    padding: [2, 4], borderRadius: 3, backgroundColor: '#ffffffe6' } : { show: false },
});

function tacoBarStyle(width, start, end) {
  const dense = (width - 110) / (end - start + 1) < 8;
  const compact = dense && width < 520;
  return { bar: { barWidth: dense ? '100%' : '62%', barCategoryGap: dense ? '0%' : '38%',
    itemStyle: { opacity: dense ? .55 : .8, borderWidth: dense ? 0 : .6, borderColor: '#fff' } },
    haloWidth: compact ? 3 : 3.6, lineWidth: compact ? 1.8 : 2.15 };
}

function chartAxes(rows, taco, showRate, start, end, width) {
  let low = 0, high = 0, latest = null;
  for (let i = start; i <= end; i++) {
    const [, score, ...contributions] = rows[i];
    if (score != null) {
      latest = taco ? score - 50 : score;
      low = Math.min(low, latest);
      high = Math.max(high, latest);
    }
    if (taco) {
      low = Math.min(low, contributions.reduce((sum, v) => sum + Math.min(0, v ?? 0), 0));
      high = Math.max(high, contributions.reduce((sum, v) => sum + Math.max(0, v ?? 0), 0));
    }
  }
  const extent = Math.max(-low, high) * 1.08;
  const interval = taco ? (width < 520 || -low + high > 55 ? 10 : 5) : extent > 60 ? 20 : 10;
  const limit = Math.min(100, Math.max(40, Math.ceil(extent / interval) * interval));
  const min = taco ? Math.max(-50, Math.floor(Math.min(-15, low * 1.08) / interval) * interval) : -limit;
  const max = taco ? Math.min(50, Math.ceil(Math.max(20, high * 1.08) / interval) * interval) : limit;
  const axis = { type: 'value', axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: '#697582', fontSize: 11 } };
  const label = (value, offset = 0) => value === 0 ? '{base|' + offset + '}' : String(value + offset);
  const axisLabel = { ...axis.axisLabel, rich: { base: { color: '#293744', fontWeight: 600 } } };
  const heading = name => ({ name, nameGap: 11, nameTextStyle: { fontSize: 10, color: '#697582' } });
  const main = { ...axis, min, max, interval, ...heading(taco ? '分项贡献' : '鹰鸽指数'), axisLabel: { ...axisLabel,
    formatter: value => value > 0 ? '+' + value : label(value) },
    splitLine: { lineStyle: { color: GRID, type: 'dashed' } } };
  const right = taco ? { ...axis, ...heading('压力总分'), min, max, interval, position: 'right', splitLine: { show: false },
    axisLabel: { ...axisLabel, formatter: value => value === 15 ||
      (latest != null && Math.abs(value - latest) < (max - min) * (width < 520 ? .065 : .045)) ? '' : label(value, 50) },
  } : { ...axis, ...heading('2年期美债'), show: showRate, position: 'right', scale: true, splitLine: { show: false },
    axisLabel: { ...axis.axisLabel, color: '#9d743e', formatter: value => value + '%' } };
  return [main, right, { ...axis, gridIndex: 1, show: false, min: 0, max: 1 }];
}

function options(rows, events, taco, visibility, locked, width, range, visibleRange) {
  const dates = rows.map(row => row[0]), latest = rows.findLast(row => row[1] != null)?.[1];
  const plotted = rows.map(row => row[1] == null ? null : row[1] - (taco ? 50 : 0));
  const { bar, haloWidth, lineWidth } = tacoBarStyle(width, visibleRange.startValue, visibleRange.endValue);
  const bars = taco ? TACO_FIELDS.map(([name, color], i) => ({
    id: name, name, type: 'bar', stack: 'components', ...bar, data: rows.map(r => visibility[name] === false ? null : r[i + 2]),
    itemStyle: { ...bar.itemStyle, color },
  })) : [];
  const showRate = !taco && visibility.rate === true;
  const lines = [markerLine('yAxis', 0, '#c5cdd8')];
  const longFedRange = !taco && range > 365;
  const compactFed = longFedRange && width <= 500;
  if (taco) {
    const guide = markerLine('yAxis', 15, '#b64d4960', 'dashed', '高压参考 65');
    const visibleLatest = plotted[visibleRange.endValue];
    if (visibleLatest != null && Math.abs(visibleLatest - 15) < 4) guide.label.position = 'insideEndTop';
    lines.push(guide);
    plotted.forEach((value, i) => {
      if (value == null && plotted[i - 1] != null && plotted[i + 1] != null) lines.push([
        { coord: [dates[i - 1], plotted[i - 1]], lineStyle: { color: BLUE, type: 'dashed', width: 1.25, opacity: .7 } },
        { coord: [dates[i + 1], plotted[i + 1]] },
      ]);
    });
  }
  if (locked) lines.push(markerLine('xAxis', locked, BLUE, 'dashed'));
  const point = dates.indexOf(locked);
  const rotationDay = !taco && events.findLast(event => event.rotation_date)?.rotation_date;
  const rotationIndex = dates.indexOf(rotationDay);
  const rotationPoint = rotationIndex >= 0 && plotted[rotationIndex] != null ? [{
    coord: [rotationDay, plotted[rotationIndex]], symbolSize: 5,
    itemStyle: { color: GRAY, borderWidth: 0 },
    label: { show: true, formatter: '票委轮值', position: 'left', color: '#7b8795', fontSize: 10 },
  }] : [];
  const showYear = range === Infinity && dates[0].slice(0,4) !== dates.at(-1).slice(0,4);
  const monthStarts = new Set(dates.filter((date, i) => date.slice(0,7) !== dates[i - 1]?.slice(0,7)));
  const fedTickMonths = longFedRange ? compactFed ? 6 : 3 : 1;
  const firstTickMonth = range === Infinity ? Number(dates[0].slice(5,7)) : 1;
  const dateLabel = day => {
    if (range === Infinity && day === dates[0]) return day.slice(2).replaceAll('-', '/');
    if (!taco) {
      const month = Number(day.slice(5,7));
      return monthStarts.has(day) && (month - firstTickMonth) % fedTickMonths === 0 ? day.slice(2,7).replace('-', '/') : '';
    }
    if (showYear) return monthStarts.has(day) ? day.slice(2,7).replace('-', '/') : '';
    return day.slice(5).replace('-', '/');
  };
  const muted = !taco && plotted.some(v => v == null);
  const lowBands = [];
  if (muted) {
    const lastObserved = plotted.findLastIndex(value => value != null);
    for (let i = 0; i <= lastObserved; i++) {
      if (plotted[i] != null) continue;
      const start = i;
      while (i + 1 < plotted.length && plotted[i + 1] == null) i++;
      lowBands.push([{ xAxis: dates[start], name: width > 550 && i - start >= 15 ? '本站覆盖不足' : '' }, { xAxis: dates[i] }]);
    }
  }
  const line = (id, data, color, width, extras = {}) => ({
    id, type: 'line', step: taco ? false : 'end', data, symbol: 'none', connectNulls: false, silent: true,
    lineStyle: { color, width }, itemStyle: { color }, ...extras,
  });
  const area = sign => line('area' + sign, plotted.map(v => v == null ? null : Math[sign > 0 ? 'max' : 'min'](v, 0)), 'transparent', 0, {
    areaStyle: { opacity: 1, color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [
      { offset: 0, color: sign > 0 ? '#b64d492e' : '#2b816705' },
      { offset: 1, color: sign > 0 ? '#b64d4905' : '#2b81672e' },
    ] } },
  });
  const rates = [];
  if (showRate) {
    let observations = [];
    for (const [day, score, rate] of rows) {
      if (score == null && observations.length) { rates.push(observations); observations = []; }
      if (score != null && rate != null) observations.push([day, rate]);
    }
    if (observations.length) rates.push(observations);
  }
  const eventPoints = events.map(e => {
    const relief = ['暂缓', '缩减', '撤回'].includes(e.stage);
    const directional = e.bp != null && e.bp !== 0;
    const color = taco ? relief ? BLUE : GRAY : e.bp > 0 ? '#b64d49' : e.bp < 0 ? '#2b8167' : GRAY;
    const bp = directional && (!compactFed || Math.abs(e.bp) >= 50) ? (e.bp > 0 ? '+' : '') + e.bp : '';
    const dissent = !longFedRange && e.dissents ? '异议 ' + e.dissents : '';
    const label = taco ? (width >= 520 && e.short ? e.short : e.stage === '决议' ? '议息' : e.stage) : [bp, dissent].filter(Boolean).join(' · ');
    return { value: [e.axisDate, .58], symbol: taco && relief ? 'diamond' : directional ? 'triangle' : 'circle',
      symbolRotate: e.bp < 0 ? 180 : 0, symbolSize: taco && relief || directional ? 8 : 5, itemStyle: { color },
      label: { show: Boolean(label), position: 'bottom', formatter: label, color, fontSize: 10, distance: 3 } };
  });
  const xAxis = { type: 'category', data: dates, boundaryGap: taco, axisTick: { show: false }, axisLine: { show: false } };
  const right = showRate ? 100 : taco ? 76 : 50;
  return {
    animation: false, grid: [{ left: 34, right, top: 32, bottom: 66 },
      { left: 34, right, bottom: 29, height: 37 }],
    tooltip: { trigger: 'axis', showContent: false, axisPointer: { type: 'line', lineStyle: { color: GRAY, type: 'dashed' } } },
    axisPointer: { link: [{ xAxisIndex: 'all' }], label: { backgroundColor: '#394657' } },
    dataZoom: [{ type: 'inside', xAxisIndex: [0, 1], ...visibleRange, zoomOnMouseWheel: false, moveOnMouseWheel: false }],
    xAxis: [
      { ...xAxis, axisLabel: { show: false }, axisPointer: { label: { show: false } } },
      { ...xAxis, gridIndex: 1, axisLabel: { color: '#697582', hideOverlap: true, margin: 7,
        interval: !taco || showYear ? 0 : 'auto', showMinLabel: range === Infinity, formatter: dateLabel } },
    ],
    yAxis: chartAxes(rows, taco, showRate, visibleRange.startValue, visibleRange.endValue, width),
    series: [...bars,
      ...(taco ? [line('halo', plotted, '#ffffffe0', haloWidth, { z: 8 })] : [area(1), area(-1)]),
      ...rates.map((data, i) => line('rate'+i, data, '#c49a52', 1.35, { step: false, yAxisIndex: 1, lineStyle: { color: '#c49a52', width: 1.35, type: 'dashed' } })),
      line('index', plotted, BLUE, taco ? lineWidth : 2.1, { z: 10,
        markArea: lowBands.length ? { silent: true, itemStyle: { color: '#f4f6f9' }, label: { color: '#697582', position: 'insideTop', fontSize: 11 }, data: lowBands } : undefined,
        markLine: { symbol: 'none', silent: true, data: lines },
        markPoint: { silent: true, symbol: 'circle', symbolSize: 7, label: { show: false },
          itemStyle: { color: '#fff', borderColor: BLUE, borderWidth: 2 },
          data: point >= 0 && plotted[point] != null ? [...rotationPoint, { coord: [locked, plotted[point]] }] : rotationPoint },
        endLabel: { show: latest != null, formatter: p => number(p.value + (taco ? 50 : 0), !taco), color: '#fff', backgroundColor: BLUE,
          padding: [3, 5], borderRadius: 4, distance: showRate ? 47 : 4, fontSize: 11, fontWeight: 600 },
      }),
      { type: 'scatter', id: 'events', xAxisIndex: 1, yAxisIndex: 2, data: eventPoints, labelLayout: { hideOverlap: true },
        markLine: { symbol: 'none', silent: true, data: [
          ...(taco ? [markerLine('yAxis', .98, GRID)] : []),
          ...(locked ? [markerLine('xAxis', locked, BLUE, 'dashed')] : []),
        ] } },
    ],
  };
}

function Research({ data, taco }) {
  const all = useMemo(() => data.points.slice(Math.max(0, data.points.findIndex(row => row[1] != null))), [data.points]);
  const ranges = taco ? [['近60交易日', 60], ['近半年', 126], ['全区间', Infinity]]
    : [['近半年', 183], ['近1年', 365], ['近2年', 730], ['全区间', Infinity]];
  const [range, setRange] = useState(Infinity), [visibility, setVisibility] = useState({});
  const [locked, setLocked] = useState(null), [hover, setHover] = useState(null), [doc, setDoc] = useState(null);
  const evidence = useResource(doc ? API + 'fed/doc/' + doc : '', 0, doc);
  const chart = useRef(null), zoom = useRef(null), chartInstance = useRef(null);
  const events = (taco ? data.events : data.meetings).filter(event => event.date <= data.date)
    .map(event => ({ ...event, axisDate: event.date >= all[0][0] ? all.find(row => row[0] >= event.date)?.[0] : null }));
  const selected = all.find(row => row[0] === (locked || hover || data.date)) || all.at(-1);
  const rotation = !taco && events.find(event => event.rotation_date &&
    (event.rotation_date === selected[0] || event.date === selected[0]));
  const change = data.comparison ? data.score - data.comparison[1] : null;
  const maximum = taco ? all.at(-1).slice(2).indexOf(Math.max(...all.at(-1).slice(2))) : -1;
  const toggleLock = day => { if (day) setLocked(value => value === day ? null : day); };
  const visibleRange = { startValue: Math.max(0, all.length - range), endValue: all.length - 1 };
  useChart(chart, instance => {
    chartInstance.current = instance;
    const width = instance.getWidth();
    instance.setOption(options(all, events.filter(event=>event.axisDate), taco, visibility, locked,
      width, range, zoom.current || visibleRange), { notMerge: true });
    instance.off('updateAxisPointer');
    instance.off('click');
    instance.off('datazoom');
    instance.on('datazoom', () => {
      const [{ startValue, endValue }] = instance.getOption().dataZoom;
      zoom.current = { startValue, endValue };
      const adjustment = { yAxis: chartAxes(all, taco, visibility.rate === true, startValue, endValue, width) };
      if (taco) {
        const { bar, haloWidth, lineWidth } = tacoBarStyle(width, startValue, endValue);
        adjustment.series = [...TACO_FIELDS.map(([id]) => ({ id, ...bar })),
          { id: 'halo', lineStyle: { width: haloWidth } },
          { id: 'index', lineStyle: { width: lineWidth } }];
      }
      instance.setOption(adjustment);
    });
    instance.on('updateAxisPointer', event => {
      const value = event.axesInfo?.find(axis => axis.axisDim === 'x')?.value;
      if (!locked) setHover(typeof value === 'number' ? all[value]?.[0] : value || null);
    });
    instance.on('click', event => { if (event.seriesId === 'events') toggleLock(event.value[0]); });
    const zr = instance.getZr();
    zr.off('click');
    zr.on('click', event => {
      const pixels = [event.offsetX, event.offsetY];
      if (instance.containPixel({ gridIndex: 0 }, pixels)) {
        const value = instance.convertFromPixel({ xAxisIndex: 0 }, pixels[0]);
        toggleLock(all[Math.round(value)]?.[0]);
      }
    });
    zr.off('globalout');
    zr.on('globalout', () => { if (!locked) setHover(null); });
  }, [data, taco, range, visibility, locked], undefined, false, true);
  const lockEvent = event => {
    const i = all.findIndex(row => row[0] === event.axisDate);
    const { startValue, endValue } = zoom.current || visibleRange;
    if (i < startValue || i > endValue) { zoom.current = null; setRange(Infinity); }
    setHover(event.axisDate);
    toggleLock(event.axisDate);
    chart.current?.focus({ preventScroll: true });
  };
  const keyboard = event => {
    if (event.key === 'Escape') { setLocked(null); setHover(null); }
    else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggleLock(selected[0]); }
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const position = Math.max(0, Math.min(all.length - 1, all.indexOf(selected) + (event.key === 'ArrowRight' ? 1 : -1)));
      const day = all[position][0];
      if (day < all[Math.max(0, all.length - range)][0]) { zoom.current = null; setRange(Infinity); }
      setLocked(day);
    }
  };
  const legend = taco ? TACO_FIELDS.map(([name, color]) => [name, name, color]) : [['rate', '2年期美债', '#c49a52']];
  return <>
    <ChartFrame heading={<div>
    <header className="board-heading overseas-heading">
      <div><h1>{taco ? '特朗普压力指数' : '美联储鹰鸽指数'}</h1>{data.preview && <p className="sub">复核候选</p>}</div>
      <div className="sub"><time dateTime={data.date}>{data.date} 美东</time>{!taco && data.next_meeting && <p>下次 FOMC {data.next_meeting.slice(5)}</p>}</div>
    </header>
    <div className="board-section-heading overseas-metrics">
      <div className="overseas-main-value"><strong>{number(data.score, !taco)}</strong><span className={direction(taco ? data.score - 50 : data.score)}>
        {taco ? data.score >= 65 ? '偏高压力' : data.score <= 35 ? '偏低压力' : '中性' : data.score > 0 ? '偏鹰' : data.score < 0 ? '偏鸽' : '中性'}
      </span></div>
      <Metric label={taco ? '较20个交易日前' : '较上次决议前'} value={number(change, true)} valueClassName={direction(change)} />
      <Metric label={taco ? '最大贡献项' : '票委覆盖'} value={taco
        ? `${TACO_FIELDS[maximum][0]} ${number(all.at(-1)[maximum + 2], true)}`
        : `${data.coverage.voters_with_scores}/${data.coverage.voters}`} />
    </div></div>} controls={
    <div className="overseas-controls">
      <div className="overseas-legend" aria-label="图例">
        <span><i style={{ '--mark': BLUE }} className="overseas-line" />{taco ? '总分' : '综合'}</span>
        {legend.map(([key, text, color]) => {
          const on = key === 'rate' ? visibility[key] === true : visibility[key] !== false;
          return <button key={key} aria-pressed={on} onClick={() => setVisibility(value => ({ ...value, [key]: !on }))}><i style={{ '--mark': color }} className={taco ? '' : 'overseas-line'} />{text}</button>;
        })}
      </div>
      <div className="overseas-ranges" aria-label="时间范围">{ranges.map(([text, days]) => <button key={text} aria-pressed={range === days}
        onClick={() => {
          if (range === days) chartInstance.current?.dispatchAction({type:'dataZoom',startValue:Math.max(0,all.length-days),endValue:all.length-1});
          zoom.current = null; setRange(days); setLocked(null); setHover(null);
        }}>{text}</button>)}</div>
    </div>}>
    <div ref={chart} className="overseas-chart" tabIndex={0} onKeyDown={keyboard} role="img"
      aria-label={taco ? '压力总分与分项贡献，方向键查看日期，Esc 解除锁定' : '鹰鸽综合指数与利率决议，方向键查看日期，Esc 解除锁定'} />
    <div className={'research-chart-reading overseas-readout' + (locked ? ' locked' : '')}>
      <time dateTime={selected[0]}>{selected[0]}</time><strong>{number(selected[1], !taco)}</strong>
      {taco ? selected[1] == null ? <span>当日缺值</span>
        : TACO_FIELDS.map(([name, color], i) => <span key={name}><i style={{ '--mark': color }} />{name} {number(selected[i + 2], true)}</span>)
        : visibility.rate && <span>2Y {selected[2] == null ? '—' : number(selected[2]) + '%'}</span>}
      {rotation && <span>票委轮值切换 · {rotation.rotation_date.slice(5)}</span>}
      {locked && <button onClick={() => { setLocked(null); setHover(null); }}>解除锁定</button>}
    </div>
    </ChartFrame>
    {!taco && <section className="overseas-details">
      <h2 className="section-title">官员立场</h2>
      <div className="overseas-members">{data.members.toSorted((a, b) => b[1] - a[1]).map(([name, score, id]) => <button key={name}
        disabled={!id} aria-expanded={doc != null && doc === id} onClick={() => setDoc(doc === id ? null : id)}>{name} <strong className={direction(score)}>{number(score, true)}</strong></button>)}</div>
      {doc && <aside className="overseas-doc">{evidence.data ? <><a href={evidence.data.url} target="_blank" rel="noreferrer">{evidence.data.date} · {evidence.data.title} ↗</a>
        {evidence.data.evidence.map(line => <blockquote key={line}>{line}</blockquote>)}</> : <p role="status">{evidence.error || '读取原文证据…'}</p>}</aside>}
    </section>}
    <details className="overseas-details">
      <summary className="section-title">{taco ? '政策事件' : '利率决议'}</summary>
      <div className="overseas-events">{events.slice().reverse().map(event => <article key={event.date + (event.id || '')}>
        <button disabled={!event.axisDate} aria-pressed={Boolean(event.axisDate && locked === event.axisDate)} onClick={() => lockEvent(event)}>
          <time dateTime={event.date}>{event.date}</time><span className="event-stage">{taco ? event.stage : event.bp == null ? '决议' : event.bp === 0 ? '维持' : (event.bp > 0 ? '+' : '') + event.bp + ' bp'}</span>
          <strong>{taco ? event.title : event.range ? '联邦基金利率 ' + event.range.map(x => x.toFixed(2) + '%').join('–') : event.title}</strong>
          <small>{taco ? '事件前总分 ' + number(event.pre_event_score) + (event.pre_event_date ? '（' + event.pre_event_date.slice(5) + (event.rebuilt ? ' 回算' : '') + '）' : '') : event.dissents ? '异议 ' + event.dissents : ''}</small>
        </button>
        <a href={event.url} target="_blank" rel="noreferrer" aria-label={event.date + ' 官方出处'}>出处 ↗</a>
      </article>)}</div>
    </details>
  </>;
}

export default function Overseas() {
  const [view, setView] = useState(currentView);
  const taco = view === 'taco';
  const resource = useResource(API + (taco ? 'trump' : 'fed'), 0, view);
  useEffect(() => {
    const pop = () => setView(currentView());
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, []);
  return <main className="board-content observation-page overseas" aria-busy={resource.busy}>
    <nav className="board-tabs" aria-label="海外指数">{[['taco','TACO指数'],['fed','鹰鸽指数']].map(([id,label]) =>
      <a key={id} href={'?view=' + id} aria-current={view === id ? 'page' : undefined} onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (id !== view) { history.pushState({}, '', event.currentTarget.href); setView(id); }
      }}>{label}</a>)}</nav>
    {resource.data ? <Research key={view} data={resource.data} taco={taco} />
      : <p role={resource.error ? 'alert' : 'status'} className="sub">{resource.error || '读取指数…'}</p>}
  </main>;
}
