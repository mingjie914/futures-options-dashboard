import { useEffect, useRef, useState } from 'react';
import { useChart, useResource } from './charts.js';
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
  label: label ? { show: true, formatter: label, position: 'insideStartTop', color: '#a56864', padding: [2, 3], backgroundColor: '#fffe' } : { show: false },
});

function options(rows, events, taco, visibility, locked, width, range) {
  const dates = rows.map(row => row[0]), latest = rows.at(-1)[1];
  const plotted = rows.map(row => row[1] == null ? null : row[1] - (taco ? 50 : 0));
  const bars = taco ? TACO_FIELDS.map(([name, color], i) => ({
    id: name, name, type: 'bar', stack: 'components', barWidth: '58%', data: rows.map(r => visibility[name] === false ? null : r[i + 2]),
    itemStyle: { color, opacity: .9, borderWidth: (width - 90) / Math.min(range, rows.length) * .58 >= 9 ? .7 : 0, borderColor: '#fff' },
  })) : [];
  const stack = sign => rows.map(row => row.slice(2).reduce((sum, v) => sum + (v * sign > 0 ? v : 0), 0));
  const fedLimit = Math.max(30, Math.ceil(Math.max(...plotted.map(Math.abs)) / 10) * 10 + 10);
  const min = taco ? Math.min(-5, Math.floor(Math.min(...stack(-1)) / 5) * 5) : -fedLimit;
  const max = taco ? Math.max(20, Math.ceil(Math.max(...stack(1)) / 5) * 5 + 5) : fedLimit;
  const showRate = !taco && visibility.rate === true;
  const lastPosition = latest == null ? null : latest - (taco ? 50 : 0);
  const nearLatest = v => lastPosition != null && Math.abs(v - lastPosition) < (max - min) * .045;
  const axis = { type: 'value', axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: '#697582', fontSize: 11 } };
  const mainAxis = { ...axis, min, max, interval: taco ? width < 480 && max - min > 55 ? 10 : 5 : 10,
    splitLine: { lineStyle: { color: GRID, type: 'dashed' } },
    axisLabel: { ...axis.axisLabel, formatter: v => v === 0 ? '{base|0}' : String(v),
      rich: { base: { color: '#293744', fontWeight: 600 } } },
  };
  const lines = [markerLine('yAxis', 0, '#c5cdd8')];
  if (taco) lines.push(markerLine('yAxis', 15, '#b64d4960', 'dashed', '高压参考 65'));
  if (!taco) lines.push(...events.map(e => markerLine('xAxis', e.axisDate, '#eceff4')));
  if (locked) lines.push(markerLine('xAxis', locked, BLUE, 'dashed'));
  const point = dates.indexOf(locked);
  const showYear = range === Infinity && dates[0].slice(0,4) !== dates.at(-1).slice(0,4);
  const monthStarts = new Set(dates.filter((date, i) => date.slice(0,7) !== dates[i - 1]?.slice(0,7)));
  const muted = !taco && plotted.some(v => v == null);
  const lowBands = [];
  if (muted) {
    for (let i = 0; i < plotted.length; i++) {
      if (plotted[i] != null) continue;
      const start = i;
      while (i + 1 < plotted.length && plotted[i + 1] == null) i++;
      lowBands.push([{ xAxis: dates[start], name: width > 550 && i - start >= 15 ? '覆盖不足' : '' }, { xAxis: dates[i] }]);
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
  const right = taco ? { ...axis, min, max, interval: mainAxis.interval, position: 'right', splitLine: { show: false },
    axisLabel: { ...axis.axisLabel, formatter: v => nearLatest(v) ? '' : v === 0 ? '{base|50}' : String(v + 50),
      rich: { base: { color: '#293744', fontWeight: 600 } } } } : {
    ...axis, show: showRate, position: 'right', scale: true, splitLine: { show: false },
    axisLabel: { ...axis.axisLabel, color: '#9d743e', formatter: v => v + '%' },
  };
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
    const label = taco ? e.stage : [directional ? (e.bp > 0 ? '+' : '') + e.bp : '', e.dissents ? '异议 ' + e.dissents : ''].filter(Boolean).join(' · ');
    return { value: [e.axisDate, .58], symbol: taco && relief ? 'diamond' : directional ? 'triangle' : 'circle',
      symbolRotate: e.bp < 0 ? 180 : 0, symbolSize: taco && relief || directional ? 8 : 5, itemStyle: { color },
      label: { show: Boolean(label), position: 'bottom', formatter: label, color, fontSize: 10, distance: 3 } };
  });
  const xAxis = { type: 'category', data: dates, boundaryGap: true, axisTick: { show: false }, axisLine: { show: false } };
  return {
    animation: false, grid: [{ left: 34, right: showRate || taco ? 58 : 50, top: 24, bottom: 66 },
      { left: 34, right: showRate || taco ? 58 : 50, bottom: 29, height: 37 }],
    tooltip: { trigger: 'axis', showContent: false, axisPointer: { type: 'line', lineStyle: { color: GRAY, type: 'dashed' } } },
    axisPointer: { link: [{ xAxisIndex: 'all' }], label: { backgroundColor: '#394657' } },
    dataZoom: [{ type: 'inside', xAxisIndex: [0, 1], startValue: Math.max(0, dates.length - range),
      endValue: dates.length - 1, zoomOnMouseWheel: false, moveOnMouseWheel: false }],
    xAxis: [
      { ...xAxis, axisLabel: { show: false }, axisPointer: { label: { show: false } } },
      { ...xAxis, gridIndex: 1, axisLabel: { color: '#697582', hideOverlap: true, margin: 7, interval: showYear ? 0 : 'auto',
        formatter: date => showYear ? monthStarts.has(date) ? date.slice(2,7).replace('-', '/') : '' : date.slice(5).replace('-', '/') } },
    ],
    yAxis: [mainAxis, right, { ...axis, gridIndex: 1, show: false, min: 0, max: 1 }],
    series: [...bars,
      ...(taco ? [line('halo', plotted, '#ffffffe0', 3.6, { z: 8 })] : [area(1), area(-1)]),
      ...rates.map((data, i) => line('rate'+i, data, '#c49a52', 1.35, { step: false, yAxisIndex: 1, lineStyle: { color: '#c49a52', width: 1.35, type: 'dashed' } })),
      line('index', plotted, BLUE, taco ? 2.25 : 2.1, { z: 10,
        markArea: lowBands.length ? { silent: true, itemStyle: { color: '#f4f6f9' }, label: { color: '#697582', position: 'insideTop', fontSize: 11 }, data: lowBands } : undefined,
        markLine: { symbol: 'none', silent: true, data: lines },
        markPoint: { silent: true, symbol: 'circle', symbolSize: 7, label: { show: false },
          itemStyle: { color: '#fff', borderColor: BLUE, borderWidth: 2 },
          data: point >= 0 && plotted[point] != null ? [{ coord: [locked, plotted[point]] }] : [] },
        endLabel: { show: latest != null, formatter: p => number(p.value + (taco ? 50 : 0), !taco), color: '#fff', backgroundColor: BLUE,
          padding: [3, 5], borderRadius: 4, distance: showRate ? -56 : 4, fontSize: 11, fontWeight: 600 },
      }),
      { type: 'scatter', id: 'events', xAxisIndex: 1, yAxisIndex: 2, data: eventPoints, labelLayout: { hideOverlap: true },
        markLine: { symbol: 'none', silent: true, data: [...(!taco ? events.map(e => markerLine('xAxis', e.axisDate, '#eceff4')) : []),
          ...(locked ? [markerLine('xAxis', locked, BLUE, 'dashed')] : [])] } },
    ],
  };
}

function Research({ data, taco }) {
  const ranges = taco ? [['近60日', 60], ['近半年', 126], ['全区间', Infinity]] : [['近半年', 183], ['近一年', 365], ['全区间', Infinity]];
  const [range, setRange] = useState(taco ? Infinity : 365), [visibility, setVisibility] = useState({});
  const [locked, setLocked] = useState(null), [hover, setHover] = useState(null), [doc, setDoc] = useState(null);
  const evidence = useResource(doc ? API + 'fed/doc/' + doc : '', 0, doc);
  const chart = useRef(null), zoom = useRef(null), chartInstance = useRef(null);
  const all = data.points;
  const firstValid = all.find(row => row[1] != null)?.[0];
  const events = (taco ? data.events : data.meetings).filter(event => event.date <= data.date)
    .map(event => ({ ...event, axisDate: event.date >= all[0][0] ? all.find(row => row[0] >= event.date)?.[0] : null }));
  const selected = all.find(row => row[0] === (locked || hover)) || all.at(-1);
  const change = data.comparison ? data.score - data.comparison[1] : null;
  const maximum = taco ? all.at(-1).slice(2).indexOf(Math.max(...all.at(-1).slice(2))) : -1;
  const toggleLock = day => { if (day) setLocked(value => value === day ? null : day); };
  useChart(chart, instance => {
    chartInstance.current = instance;
    const config = options(all, events.filter(event=>event.axisDate), taco, visibility, locked, instance.getWidth(), range);
    if (zoom.current) Object.assign(config.dataZoom[0], zoom.current);
    instance.setOption(config, { notMerge: true });
    instance.off('updateAxisPointer');
    instance.off('click');
    instance.off('datazoom');
    instance.on('datazoom', () => {
      const [{ start, end }] = instance.getOption().dataZoom;
      zoom.current = { start, end, startValue: undefined, endValue: undefined };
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
  }, [data, taco, range, visibility, locked]);
  const lockEvent = event => {
    const i = all.findIndex(row => row[0] === event.axisDate) / (all.length - 1) * 100;
    const current = zoom.current || { start: (1 - range / all.length) * 100, end: 100 };
    if (i < current.start || i > current.end) { zoom.current = null; setRange(Infinity); }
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
    <header className="overseas-heading">
      <div><h1>{taco ? '特朗普压力指数' : '美联储鹰鸽指数'}</h1><p>{taco ? '0–100 分 · 50 为中性' : '试行 · FOMC 官方声明及当年票委公开发言'}</p></div>
      <div><time dateTime={data.date}>{data.date} 美东</time>{!taco && data.next_meeting && <p>下次 FOMC {data.next_meeting.slice(5)}</p>}</div>
    </header>
    <div className="overseas-metrics">
      <div className="overseas-main-value"><strong>{number(data.score, !taco)}</strong><span className={direction(taco ? data.score - 50 : data.score)}>
        {taco ? data.score >= 65 ? '偏高压力' : data.score <= 35 ? '偏低压力' : '中性' : data.score > 0 ? '偏鹰' : data.score < 0 ? '偏鸽' : '中性'}
      </span></div>
      <div><span>{taco ? '较20个交易日前' : '较上次决议前'}</span><strong className={direction(change)}>{number(change, true)}</strong></div>
      <div><span>{taco ? '最大贡献项' : '票委覆盖'}</span><strong>{taco ? <>{TACO_FIELDS[maximum][0]} {number(all.at(-1)[maximum + 2], true)}</> : <>{data.coverage.voters_with_scores}/{data.coverage.voters}</>}</strong></div>
    </div>
    <div className="overseas-controls">
      <div className="overseas-legend" aria-label="图例">
        <span><i style={{ '--mark': BLUE }} className="overseas-line" />{taco ? '总分' : '综合'}</span>
        {legend.map(([key, text, color]) => {
          const on = taco ? visibility[key] !== false : visibility[key] === true;
          return <button key={key} aria-pressed={on} onClick={() => setVisibility(value => ({ ...value, [key]: !on }))}><i style={{ '--mark': color }} className={taco ? '' : 'overseas-line'} />{text}</button>;
        })}
      </div>
      <div className="overseas-ranges" aria-label="时间范围">{ranges.map(([text, days]) => <button key={text} aria-pressed={range === days}
        onClick={() => {
          if (range === days) chartInstance.current?.dispatchAction({type:'dataZoom',startValue:Math.max(0,all.length-days),endValue:all.length-1});
          zoom.current = null; setRange(days); setLocked(null); setHover(null);
        }}>{text}</button>)}</div>
    </div>
    <div ref={chart} className="overseas-chart" tabIndex={0} onKeyDown={keyboard} role="img"
      aria-label={taco ? '压力总分与分项贡献，方向键查看日期，Esc 解除锁定' : '鹰鸽综合指数与利率决议，方向键查看日期，Esc 解除锁定'} />
    <div className={'overseas-readout' + (locked ? ' locked' : '')}>
      <time dateTime={selected[0]}>{selected[0]}</time><strong>{number(selected[1], !taco)}</strong>
      {taco ? TACO_FIELDS.map(([name, color], i) => <span key={name}><i style={{ '--mark': color }} />{name} {number(selected[i + 2], true)}</span>)
        : visibility.rate && <span>2Y {selected[2] == null ? '—' : number(selected[2]) + '%'}</span>}
      {locked && <button onClick={() => { setLocked(null); setHover(null); }}>解除锁定</button>}
    </div>
    {!taco && firstValid && <p className="overseas-coverage">有效序列始于 <time dateTime={firstValid}>{firstValid}</time></p>}
    <section className="overseas-details">
      <h2>{taco ? '政策事件' : '利率决议'}</h2>
      <div className="overseas-events">{events.slice().reverse().map(event => <article key={event.date + (event.id || '')}>
        <button disabled={!event.axisDate} aria-pressed={Boolean(event.axisDate && locked === event.axisDate)} onClick={() => lockEvent(event)}>
          <time dateTime={event.date}>{event.date}</time><span className="event-stage">{taco ? event.stage : event.bp == null ? '决议' : event.bp === 0 ? '维持' : (event.bp > 0 ? '+' : '') + event.bp + ' bp'}</span>
          <strong>{taco ? event.title : event.range ? '联邦基金利率 ' + event.range.map(x => x.toFixed(2) + '%').join('–') : event.title}</strong>
          <small>{taco ? '事件前总分 ' + number(event.pre_event_score) + (event.pre_event_date ? '（' + event.pre_event_date.slice(5) + (event.rebuilt ? ' 回算' : '') + '）' : '') : event.dissents ? '异议 ' + event.dissents : ''}</small>
        </button>
        <a href={event.url} target="_blank" rel="noreferrer" aria-label={event.date + ' 官方出处'}>出处 ↗</a>
      </article>)}</div>
    </section>
    {!taco && <section className="overseas-details">
      <h2>官员立场</h2>
      <div className="overseas-members">{data.members.toSorted((a, b) => b[1] - a[1]).map(([name, score, id]) => <button key={name}
        disabled={!id} aria-expanded={doc != null && doc === id} onClick={() => setDoc(doc === id ? null : id)}>{name} <strong className={direction(score)}>{number(score, true)}</strong></button>)}</div>
      {doc && <aside className="overseas-doc">{evidence.data ? <><a href={evidence.data.url} target="_blank" rel="noreferrer">{evidence.data.date} · {evidence.data.title} ↗</a>
        {evidence.data.evidence.map(line => <blockquote key={line}>{line}</blockquote>)}</> : <p role="status">{evidence.error || '读取原文证据…'}</p>}</aside>}
    </section>}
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
  return <main className="board-content overseas">
    <nav className="board-tabs" aria-label="境外指数">{[['taco','TACO指数'],['fed','鹰鸽指数']].map(([id,label]) =>
      <a key={id} href={'?view=' + id} aria-current={view === id ? 'page' : undefined} onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (id !== view) { history.pushState({}, '', event.currentTarget.href); setView(id); }
      }}>{label}</a>)}</nav>
    {resource.data ? <Research key={view} data={resource.data} taco={taco} />
      : <p role="status" className="overseas-status">{resource.error || '读取指数…'}</p>}
  </main>;
}
