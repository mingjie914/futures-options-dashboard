"""Read source responses without filling unquoted months with simulated values."""
from pathlib import Path
from datetime import datetime, timedelta, timezone
from statistics import median
import hashlib
import json
import math
from .pricing import RATE, implied, greeks

ROOT=Path(__file__).resolve().parents[1]
TZ=timezone(timedelta(hours=8))


def load(folder,name,default=None):
    p=folder/(name+'.json')
    return json.loads(p.read_text(encoding='utf-8')) if p.exists() else default


def clean(v):
    if isinstance(v,float) and not math.isfinite(v):return None
    if isinstance(v,dict):return {k:clean(x) for k,x in v.items()}
    if isinstance(v,list):return [clean(x) for x in v]
    return v


def cross(obj):
    if not obj or obj.get('ErrorCode')!=0:return {}
    return {code:dict(zip(obj['Fields'],values)) for code,values in zip(obj['Codes'],zip(*obj['Data']))}


def number(v):
    try:
        x=float(v)
        return x if math.isfinite(x) and x>=0 else None
    except (TypeError,ValueError):return None


def close_forward(pairs, spot, t):
    if not spot or t <= 0:
        return None
    nearest = sorted(((k, p) for k, p in pairs.items() if 'C' in p and 'P' in p),
                     key=lambda item: abs(item[0] - spot))[:5]
    return median(k + (p['C'] - p['P']) * math.exp(RATE * t) for k, p in nearest) if len(nearest) >= 3 else None


def eod_snapshot(raw, day):
    catalog = raw['catalog']['metadata']
    active = {code: meta for code, meta in catalog.items() if meta['first_trade_date'] <= day <= meta['last_trade_date']}
    previous_day = max((date for date in raw['calendar'] if date < day), default=None)
    prices = {(date, symbol): (close, volume, position) for date, symbol, close, volume, position in raw['rows']
              if date in (day, previous_day)}
    if {symbol for date, symbol in prices if date == day} - {code.split('.')[0] for code in active}:
        raise ValueError('期权日线含未匹配目录的合约')
    futures = raw.get('futures')
    is_future = futures is not None
    spot = None if is_future else raw['spot'][day]
    futures_close = futures.get(day, {}) if is_future else {}
    settlement = raw.get('settlement', {}).get(day, {}) if is_future else {}
    settlement_futures, settlement_iv = settlement.get('futures', {}), settlement.get('iv', {})
    months, rows = [], []
    groups = {}
    for code, meta in sorted(active.items()):
        groups.setdefault(meta['series'], []).append((code, meta))
    for series, contracts in sorted(groups.items()):
        group = []
        expiry = raw['catalog']['series'][series]['last_trade_date']
        month_id = '20' + series[2:]
        days = (datetime.fromisoformat(expiry) - datetime.fromisoformat(day)).days
        t = days / 365
        pairs = {}
        future_settle = number(settlement_futures.get(series))
        for code, meta in contracts:
            symbol = code.split('.')[0]
            close, volume, oi = map(number, prices.get((day, symbol), (None, None, None)))
            oi_prev = number(prices.get((previous_day, symbol), (None, None, None))[2])
            strike, cp = meta['strike'], meta['cp']
            if not is_future and close and volume:
                pairs.setdefault(strike, {})[cp] = close
            group.append(dict(code=code, month=month_id, strike=strike, cp=cp, expiry=expiry,
                              t=t, multiplier=meta['multiplier'], close=close, volume=volume, oi=oi,
                              oi_prev=oi_prev, oi_change=oi-oi_prev if oi is not None and oi_prev is not None else None))
            if future_settle and t > 0 and (iv := number(settlement_iv.get(symbol))):
                group[-1]['iv'] = iv
        forward = None if is_future else close_forward(pairs, spot, t)
        if not is_future:
            for row in group:
                iv = implied(row['close'], forward, row['strike'], t, row['cp']) if forward and row['close'] and row['volume'] else None
                row.update(iv=iv, forward=forward, quality='close_iv' if iv else 'close_only')
                if iv:
                    row.update(greeks(forward, row['strike'], t, iv, row['cp'], row['multiplier']))
        rows.extend(group)
        month = dict(id=month_id, code=series, expiry=expiry, calendar_days=days, forward=forward,
                           trading_days=sum(day < date <= expiry for date in raw['calendar']),
                           contracts=len(group), quoted=0, priced=sum(row['close'] is not None for row in group))
        if is_future:
            month['future_close'] = futures_close.get(series)
            if future_settle:
                month['future_settle'] = future_settle
        months.append(month)
    snapshot = dict(mode='eod', asof=day+'T15:00:00+08:00', trade_date=day,
                    spot=spot, source='RDS 日线', test_only=False, months=months, rows=rows,
                    coverage={'contracts':len(rows), 'quoted':0})
    if is_future:
        snapshot['underlying_kind'] = 'future'
        if settlement:
            snapshot['iv_basis'] = 'settlement'
    else:
        snapshot.update(rates={'risk_free': RATE}, warnings=['仅使用有成交的收盘价反解 IV，无买卖盘口'])
    return signed_snapshot(snapshot)


def historical_volatility(raw, code, end, window):
    """Fixed-contract close IV; calendar gaps remain null, never splice contracts."""
    from statistics import stdev
    provider_code=code.split('.')[0].replace('-','')
    contract=next((c for c in raw['contracts'] if c['order_book_id']==provider_code),None)
    if contract is None:raise ValueError('该合约未保存日线历史')
    expiry=str(contract['maturity_date'])[:10]
    group=[c for c in raw['contracts'] if str(c['maturity_date'])[:10]==expiry]
    prices={(p['order_book_id'],str(p['date'])[:10]):number(p['close']) for p in raw['prices']}
    dates=[d for d in raw['calendar'] if d<=end]
    points=[]
    for index,day in enumerate(dates):
        spot=prices.get(('000852.XSHG',day))
        t=(datetime.fromisoformat(expiry)-datetime.fromisoformat(day)).days/365
        pairs={}
        for c in group:
            value=prices.get((c['order_book_id'],day))
            if value is not None and value>0:pairs.setdefault(c['strike_price'],{})[c['option_type']]=value
        forward=close_forward(pairs,spot,t)
        close=prices.get((provider_code,day))
        iv=implied(close,forward,contract['strike_price'],t,contract['option_type']) if forward and close else None
        closes=[prices.get(('000852.XSHG',d)) for d in dates[max(0,index-20):index+1]]
        hv=stdev([math.log(b/a) for a,b in zip(closes,closes[1:])])*math.sqrt(252) if len(closes)==21 and all(closes) else None
        points.append(dict(date=day,iv=iv,hv20=hv))
    points=points[-window:]
    values=[p['iv'] for p in points if p['iv'] is not None]
    latest=next((p for p in reversed(points) if p['iv'] is not None),None)
    percentile=100*sum((v<latest['iv'])+.5*(v==latest['iv']) for v in values)/len(values) if latest and len(values)>1 else None
    return dict(code=code,source=raw['source'],test_only=raw.get('test_only',False),price_basis='close',
                end=end,window=window,points=points,latest=latest,n=len(values),percentile=percentile,
                range_min=min(values) if values else None,range_max=max(values) if values else None)


def normalize_eod(eod):
    current = eod_snapshot(eod, eod['trade_date'])
    previous_day = max((day for day in eod['calendar'] if day < current['trade_date']), default=None)
    if previous_day in eod.get('futures', eod.get('spot', {})) and any(row[0] == previous_day for row in eod['rows']):
        previous = eod_snapshot(eod, previous_day)
        fields = ('month', 'strike', 'cp')
        if 'futures' not in eod:
            fields += ('iv', 'delta', 'quality', 't', 'close', 'volume')
        current['previous_eod'] = dict(
            trade_date=previous_day, spot=previous['spot'], months=previous['months'],
            rows=[{field: row.get(field) for field in fields + (('iv',) if previous.get('iv_basis') and 'iv' in row else ())}
                  for row in previous['rows']],
        )
        del current['snapshot_id']
        return signed_snapshot(current)
    return current


def normalize(folder):
    eod = load(folder, 'eod')
    if eod is not None:
        return normalize_eod(eod)
    meta=load(folder,'collection',{})
    trade_date=meta.get('trade_date','2026-09-09')
    asof=meta.get('asof',trade_date+'T15:00:00+08:00')
    now=datetime.fromisoformat(asof)
    chain=load(folder,'chain')
    if not chain or chain.get('ErrorCode')!=0:raise ValueError('合约目录不可用')
    contracts=[dict(zip(chain['Fields'],r)) for r in zip(*chain['Data'])]
    q=cross(load(folder,'quotes'))
    daily=cross(load(folder,'daily') or load(folder,'options_'+trade_date.replace('-','')))
    prev=cross(load(folder,'previous') or load(folder,'options_20260908'))
    spot=number(meta.get('spot'))
    if spot is None:
        history=load(folder,'hist_000852.SH')
        if history:spot=number(history['Data'][history['Fields'].index('CLOSE')][-1])
    rows=[];months={};rt_volume_count=0;rt_oi_count=0
    is_live=meta.get('mode','replay')=='live'
    for c in contracts:
        code=c['option_code'];month=str(c['month']);b=q.get(code,{});d=daily.get(code,{});p=prev.get(code,{})
        expiry=str(c['last_tradedate'])[:10]
        t=max(0,(datetime.fromisoformat(expiry+'T15:00:00+08:00')-now).total_seconds()/(365*86400))
        bid=number(b.get('RT_BID1'));ask=number(b.get('RT_ASK1'))
        quote_day=number(b.get('RT_DATE'))
        same_day=quote_day is not None and int(quote_day)==int(trade_date.replace('-',''))
        valid=bid is not None and ask is not None and 0<bid<=ask and same_day
        # Prefer the same-day WSQ cumulative fields for a live snapshot.  The
        # WSS daily row can be unavailable or remain on the last close while
        # the market is open.  Legacy/replay archives without these fields
        # continue to use their daily values.
        oi_rt=number(b.get('RT_OI')) if same_day else None
        volume_rt=number(b.get('RT_VOL')) if same_day else None
        rt_volume_count+=volume_rt is not None
        rt_oi_count+=oi_rt is not None
        oi=oi_rt if oi_rt is not None else (None if is_live else number(d.get('OI')))
        oi_prev=number(p.get('OI'))
        volume=volume_rt if volume_rt is not None else (None if is_live else number(d.get('VOLUME')))
        r=dict(code=code,month=month,strike=float(c['strike_price']),cp='C' if '-C-' in code else 'P',
               expiry=expiry,t=t,multiplier=float(c['multiplier']),bid=bid,ask=ask,
               bid_size=number(b.get('RT_BSIZE1')),ask_size=number(b.get('RT_ASIZE1')),last=number(b.get('RT_LAST')),
               close=number(d.get('CLOSE')),volume=volume,oi=oi,oi_prev=oi_prev,
               oi_change=oi-oi_prev if oi is not None and oi_prev is not None else None,
               iv=None,iv_bid=None,iv_ask=None,delta=None,gamma=None,vega=None,theta=None,forward=None,
               quote_date=b.get('RT_DATE'),quote_time=b.get('RT_TIME'),quality='valid' if valid else 'missing_or_invalid_quote')
        rows.append(r)
        if month not in months:
            td=load(folder,'tdays_'+month[-4:])
            months[month]=dict(id=month,code='MO'+month[2:],expiry=expiry,
                calendar_days=(datetime.fromisoformat(expiry).date()-now.date()).days,
                trading_days=len(td['Times']) if td and td.get('ErrorCode')==0 else None,contracts=0,quoted=0)
        months[month]['contracts']+=1;months[month]['quoted']+=valid
    for month,m in months.items():
        group=[r for r in rows if r['month']==month];pairs={}
        for r in group:
            if r['quality']=='valid':pairs.setdefault(r['strike'],{})[r['cp']]=r
        valid=[(k,x) for k,x in pairs.items() if len(x)==2 and max(x['C']['ask']-x['C']['bid'],x['P']['ask']-x['P']['bid'])<=max(10,spot*.005) ] if spot else []
        nearest=sorted(valid,key=lambda x:abs(x[0]-spot))[:5]
        f=median([k+((x['C']['bid']+x['C']['ask']-x['P']['bid']-x['P']['ask'])/2)*math.exp(RATE*x['C']['t']) for k,x in nearest]) if len(nearest)>=3 else None
        m['forward']=f
        for r in group:
            r['forward']=f
            if r['quality']!='valid' or f is None:continue
            mid=(r['bid']+r['ask'])/2
            vol=implied(mid,f,r['strike'],r['t'],r['cp']);r['iv']=vol
            r['iv_bid']=implied(r['bid'],f,r['strike'],r['t'],r['cp'])
            r['iv_ask']=implied(r['ask'],f,r['strike'],r['t'],r['cp'])
            if vol:r.update(greeks(f,r['strike'],r['t'],vol,r['cp'],r['multiplier']))
            else:r['quality']='iv_unavailable'
    field_warnings=[]
    if rt_volume_count:
        field_warnings.append('成交量使用同日源盘口累计值；无该字段时保留为空')
    else:
        field_warnings.append('当前截面未取得盘中累计成交量，保留为空，不以0代替')
    if rt_oi_count:
        field_warnings.append('持仓使用同日源盘口值，增减相对前一交易日；缺少前值时不计算增减')
    else:
        field_warnings.append('当前截面未取得盘中WSQ持仓，' + ('持仓及增减保留为空' if is_live else '持仓增减使用日线值'))
    data=dict(mode=meta.get('mode','replay'),asof=asof,trade_date=trade_date,spot=spot,
        source=meta.get('source','Wind已保存响应'),test_only=meta.get('test_only',False),months=sorted(months.values(),key=lambda m:m['id']),rows=rows,
        rates={'risk_free':RATE},coverage={'contracts':len(rows),'quoted':sum(m['quoted'] for m in months.values())},
        warnings=[*meta.get('warnings',[]),'手动截面，不是持续实时订阅；逐合约源日期与时间保留',
                  *field_warnings,
                  'IV按有效买卖中价、临近平值配对隐含远期计算；利率假设1.5%',
                  '当前支持MO；IO/HO/AU尚未开放分析，缺失月份不补示例数据'])
    return signed_snapshot(data)


def signed_snapshot(data):
    data=clean(data);data['snapshot_id']=hashlib.sha256(json.dumps(data,sort_keys=True,ensure_ascii=False).encode()).hexdigest()[:24]
    return data
